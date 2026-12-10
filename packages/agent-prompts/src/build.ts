import {
  AGENT_CITES_CRITERIA, AGENT_ISSUE_CODES, AGENT_LIMITS, BrainBundleSchema, agentOutputJsonSchema, err, ok, parseUnifiedDiff, quoteName, roleLabel,
  type AgentCheckContext, type BrainBundle, type Result,
} from '@selarikru/domain';
import { AGENT_PROMPTS, FILE_PICK_PROMPT, type PromptKind } from './catalog.ts';
import { PR_SUMMARY_MAX_PATHS, labelFor, pmHistory, prPaths, safePath, selectFiles, shareable } from './filters.ts';
import { inputLabels, labelRefusal, type LabelOptions } from './labels.ts';
import type { AgentBaseInput, AgentFile, AgentInputs, AgentOmission, PlanBriefForPlan, PmInput, PmPlanScope } from './inputs.ts';
import { narrowSchema, type JsonSchema } from './onboarding.ts';

/**
 * The prompt builder. Pure: it calls no model and reads nothing but its input. Every call is single-turn and names its task. Untrusted content (files, diffs, check
 * output, the owner's question, history, plan task titles, the approved brief) sits between markers that carry a per-call nonce, so it cannot end its own block.
 */

export interface AgentPrompt {
  readonly kind: PromptKind;
  /** The role prompt. */
  readonly systemInstruction: string;
  /** The task, its context and its inputs, in fixed order and headings, ending with what to do. */
  readonly prompt: string;
  /** The JSON Schema the output must match, with the ids it may name narrowed to the ones this prompt lists. No `$schema` key. */
  readonly jsonSchema: JsonSchema;
  /** What the call did not give the agent, and why. */
  readonly omissions: readonly AgentOmission[];
  /** What the output is checked against (`checkAgentOutput` in domain): the same ids, paths and files the prompt gave. */
  readonly check: AgentCheckContext;
}

export interface BuildOptions extends LabelOptions {
  /** The per-call delimiter nonce. Default: 96 random bits. Tests pass a fixed sequence. */
  readonly newNonce?: () => string;
}

type Built = { readonly prompt: string; readonly check: AgentCheckContext } | { readonly refused: string };

const randomNonce = (): string => {
  const b = new Uint8Array(12);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
};

/** A nonce that appears in none of the fenced content, drawn at most five times. Null: every draw collided. */
function pickNonce(fenced: readonly string[], opts: BuildOptions): string | null {
  const draw = opts.newNonce ?? randomNonce;
  let nonce = draw();
  for (let tries = 0; fenced.some((c) => c.includes(nonce)); tries++) {
    if (tries >= 4) return null;
    nonce = draw();
  }
  return nonce;
}

/** Fenced content between markers that carry a per-call nonce, so the content cannot end its own block. */
const block = (kind: string, name: string, content: string, nonce: string): string =>
  `----- BEGIN ${kind}${name ? ` ${name}` : ''} ${nonce} -----\n${content}${content.endsWith('\n') || content === '' ? '' : '\n'}----- END ${kind}${name ? ` ${name}` : ''} ${nonce} -----`;

/** The task, its criteria, its allowed paths, then the served context and what it left out. Fixed order and headings. */
function header(input: AgentBaseInput, omissions: AgentOmission[]): { lines: string[] } | { refused: string } {
  const t = input.task;
  const lines = [
    '# Task', `Task ID: ${t.taskId}`, `Title: ${t.title}`, `Description: ${t.description?.trim() || '(none)'}`, '',
    '# Acceptance criteria', ...(t.criteria.length > 0 ? t.criteria.map((c) => `- ${c.id}: ${c.text}`) : ['(none)']), '',
    '# Allowed paths', ...(t.allowedPaths.length > 0 ? t.allowedPaths.map((p) => `- ${p}`) : ['(none: this task may not change any file)']), '',
    '# Project context',
  ];
  if (input.bundle === null) {
    lines.push('No project context was served for this task.');
    return { lines };
  }
  const parsed = BrainBundleSchema.safeParse(input.bundle);
  if (!parsed.success) return { refused: 'context_bundle_unreadable' };
  const b = parsed.data;
  if (b.taskId !== t.taskId) return { refused: 'context_bundle_task_mismatch' };
  if (b.claims.length === 0) lines.push('(no claims)');
  for (const c of b.claims) lines.push(`- [${c.standing}${c.status === 'disputed' ? ', disputed' : ''}] ${c.heading} (${c.key}): ${c.text}`);
  if (b.indexLag > 0) lines.push(`Note: the context may be out of date (${b.indexLag} newer changes not yet read).`);
  for (const o of b.omissions) omissions.push({ kind: o.kind, id: o.id, reason: o.reason });
  return { lines };
}

/** Context entries by id and reason; files by name only when they were in scope and only too large. Every other withheld file is a count. */
function leftOut(omissions: readonly AgentOmission[]): string[] {
  if (omissions.length === 0) return [];
  const named = omissions.filter((o) => o.kind !== 'file' || o.reason === 'too_large');
  const withheld = omissions.length - named.length;
  return [
    '', '# Left out of this context',
    ...named.map((o) => `- ${o.kind} ${o.id}: ${o.reason}`),
    ...(withheld > 0 ? [`- ${withheld} file${withheld === 1 ? ' was' : 's were'} withheld under the data rules or the task's scope.`] : []),
  ];
}

/** The codes of a re-ask's refusals, known ones only, in order and once each. Never the answer's own words. */
const PATCH_CODES = new Set<string>(AGENT_ISSUE_CODES);
const priorCodes = (issues: readonly string[] | undefined): string[] => [...new Set((issues ?? []).map((x) => x.trim().split(/\s+/).at(-1) ?? '').filter((c) => PATCH_CODES.has(c)))];

const idsLine = (ids: readonly string[]): string => `Allowed criterion IDs: ${ids.join(', ')}. Use only these IDs.`;

/** The keys of the context's claims: the only sources a Project Manager answer may cite. */
function contextKeys(bundle: BrainBundle | null): string[] {
  const b = bundle ? BrainBundleSchema.safeParse(bundle) : null;
  return b?.success ? b.data.claims.map((c) => c.key) : [];
}

/** The task ids a Project Manager call may name: the plan scope's unrestricted tasks. */
const nameable = (scope: PmPlanScope): string[] => scope.tasks.filter((t) => t.restricted !== true).map((t) => t.taskId);

/** The roles a Project Manager plan may use: the plan's own, and the coding roles. */
const planRoles = (scope: PmPlanScope): string[] => [...new Set([...scope.tasks.map((t) => t.role), 'backend', 'frontend'])].sort();

/** A plan task as a prompt lists it. A restricted task is listed by id, role and status only. */
const taskLine = (x: PmPlanScope['tasks'][number]): string => x.restricted === true
  ? `- ${x.taskId} · restricted task (details withheld) (role ${x.role}, ${x.status})`
  : `- ${x.taskId}: ${x.title.replace(/\s+/g, ' ').trim()} (role ${x.role}, ${x.status})`;

/** The approved brief as the plan reads it. A contradicted (or, without the web, inconsistent) item is flagged so it is not built on; an unclear one is a risk. */
function briefForPlanLines(b: PlanBriefForPlan): string[] {
  const one = (t: string): string => t.replace(/\s+/g, ' ').trim();
  const mark = (v: PlanBriefForPlan['items'][number]['verdict']): string =>
    v === 'contradicted' || v === 'inconsistent' ? ' [CONTRADICTED: do not build on this]' : v === 'unclear' ? ' [UNCLEAR: list it as a risk]' : v ? ` [${v.replace('_', ' ')}]` : ' [not checked]';
  return [
    `Goal: ${one(b.goal) || '(none given)'}`,
    'Items:', ...b.items.map((x) => `- ${x.id} (${x.kind}): ${one(x.text)}${mark(x.verdict)}${x.explanation ? ` ${one(x.explanation)}` : ''}`),
    'Open questions:', ...(b.uncertainties.length > 0 ? b.uncertainties.map((x) => `- ${x.id}: ${one(x.question)}${x.answer ? ` Answer (${x.confidence ?? 'unknown'} confidence): ${one(x.answer)}` : ' (not answered)'}`) : ['- (none)']),
  ];
}

/** Everything the prompt fences, so a nonce found in any of it is drawn again. */
function fencedContent(kind: PromptKind, input: AgentInputs[PromptKind]): string[] {
  if (kind === 'patch' || kind === 'review') {
    const files = (input as { files: readonly AgentFile[] }).files.map((f) => f.content);
    return kind === 'review' ? [...files, (input as AgentInputs['review']).diff] : files;
  }
  if (kind === 'triage') return [(input as AgentInputs['triage']).check.output];
  if (kind === 'pmAnswer' || kind === 'pmPlan' || kind === 'pmDelegate') {
    const i = input as PmInput;
    const d = kind === 'pmAnswer' ? null : (input as AgentInputs['pmPlan']).plan ?? null;
    const b = kind === 'pmPlan' ? (input as AgentInputs['pmPlan']).brief : undefined;
    return [i.question, ...(i.history ?? []).map((t) => t.text), ...(d ? [...d.workers.map((w) => w.name ?? ''), ...d.tasks.map((t) => t.title)] : []), ...(b ? briefForPlanLines(b) : [])];
  }
  return [];
}

function build(kind: PromptKind, input: AgentInputs[PromptKind], omissions: AgentOmission[], nonce: string): Built {
  const head = header(input, omissions);
  if ('refused' in head) return head;
  const t = input.task;
  const ids = t.criteria.map((c) => c.id);
  const base: AgentCheckContext = { criteriaIds: ids, allowedPaths: t.allowedPaths };
  const out = [...head.lines];
  const finish = (ask: string[], check: AgentCheckContext = base): Built => ({ prompt: [...out, ...leftOut(omissions), '', '# What to do', ...ask].join('\n'), check });
  switch (kind) {
    case 'brief':
      return finish(['Draft the problem and goal wording for this task as a short summary, and its acceptance criteria.', idsLine(ids)]);
    case 'criteria':
      return finish(['Suggest bounded, testable acceptance criteria for this task.', idsLine(ids)]);
    case 'plan':
      return finish(['Draft a task plan for this work.', idsLine(ids)]);
    case 'breakdown':
      return finish(['Split this task into ordered steps.', idsLine(ids)]);
    case 'patch': {
      const i = input as AgentInputs['patch'];
      const sel = selectFiles(i.files, t.allowedPaths);
      omissions.push(...sel.omitted);
      out.push('', '# Files you may change', ...(sel.included.length > 0 ? sel.included.map((f) => block('FILE', f.path, f.content, nonce)) : ['(none)']));
      const prior = priorCodes(i.priorIssues);
      if (prior.length > 0) {
        out.push('', '# Your last diff was refused', `The checks refused it with: ${prior.join(', ')}.`,
          'Start again from the file contents above. Copy every context and removed line exactly, and give each hunk header the line numbers where those lines are in the file now.');
      }
      return finish(['Propose the change for this task as a unified diff.', ...(i.request?.trim() ? [`The person asked: ${i.request.trim()}`] : [])], { ...base, files: new Map(sel.included.map((f) => [f.path, f.content])) });
    }
    case 'review': {
      const i = input as AgentInputs['review'];
      if (i.diff.length > AGENT_LIMITS.patchDiffChars) return { refused: 'diff_too_large' };
      const parsed = parseUnifiedDiff(i.diff);
      if (!parsed.ok) return { refused: 'diff_unreadable' };
      // A code only: the refusal never names the path. The diff carries each touched file's content, so each path takes its file's label: none given is restricted.
      if (parsed.files.some((f) => !safePath(f.path, t.allowedPaths) || !shareable(labelFor(f.path, i.files)))) return { refused: 'review_unsafe_path' };
      const sel = selectFiles(i.files, t.allowedPaths);
      omissions.push(...sel.omitted);
      out.push('', '# The change', block('DIFF', '', i.diff, nonce), '', '# Changed files before the change', ...(sel.included.length > 0 ? sel.included.map((f) => block('FILE', f.path, f.content, nonce)) : ['(none)']));
      return finish(['Review this change against the task and its criteria.', idsLine(ids)], { ...base, reviewedDiff: i.diff, files: new Map(sel.included.map((f) => [f.path, f.content])) });
    }
    case 'triage': {
      const i = input as AgentInputs['triage'];
      if (i.check.output.length > AGENT_LIMITS.checkOutputChars) return { refused: 'check_output_too_large' };
      out.push('', `# Failed check: ${i.check.checkId}`, block('OUTPUT', '', i.check.output, nonce));
      return finish(['Explain why this check failed and suggest one next step.']);
    }
    case 'prDescription': {
      const i = input as AgentInputs['prDescription'];
      const paths = prPaths(i.diff, t.allowedPaths, i.files ?? []);
      if (paths === null) return { refused: 'diff_unreadable' };
      const shown = paths.listed.slice(0, PR_SUMMARY_MAX_PATHS);
      const more = paths.listed.length - shown.length;
      out.push('', '# Files changed', ...(shown.length > 0 ? shown : ['(none listed)']), ...(more > 0 ? [`- and ${more} more`] : []),
        ...(paths.hidden > 0 ? [`- ${paths.hidden} other file${paths.hidden === 1 ? '' : 's'} changed (not listed)`] : []));
      return finish(['Write the pull request description.', idsLine(ids)]);
    }
    case 'pmAnswer':
    case 'pmPlan':
    case 'pmDelegate': {
      const i = input as PmInput;
      const hist = pmHistory(i.history ?? []);
      const sourceIds = contextKeys(input.bundle);
      // History is owner and model text: fenced as data, like the question.
      out.push('', '# Conversation so far', hist.lines.length > 0 ? block('HISTORY', '', hist.lines.join('\n'), nonce) : '(none)', ...(hist.leftOut > 0 ? [`(${hist.leftOut} earlier turn${hist.leftOut === 1 ? '' : 's'} left out)`] : []));
      out.push('', '# The owner asks', block('QUESTION', '', i.question.trim(), nonce));
      const pm = { sourceIds };
      if (kind === 'pmAnswer') return finish(['Answer the owner.', sourceIds.length > 0 ? `Context keys you may cite: ${sourceIds.join(', ')}.` : 'There is no context to cite: say so if the answer needs it.'], { ...base, pm });
      if (kind === 'pmPlan') {
        const p = input as AgentInputs['pmPlan'];
        const scope = p.plan;
        if (scope && scope.tasks.length > 0) out.push('', `# Current plan, revision ${scope.planRevision}`, block('PLAN', '', scope.tasks.map(taskLine).join('\n'), nonce));
        // The owner's approved brief, with its verdicts and answers, fenced as data.
        if (p.brief) out.push('', `# Approved plan brief (${p.brief.checked === 'web' ? 'checked with web research' : 'not checked against the web'})`, block('BRIEF', '', briefForPlanLines(p.brief).join('\n'), nonce));
        return finish(['Draft a plan revision for this work.', ...(p.brief ? ['Make the plan from the approved brief. Do not build on an item marked contradicted; list unclear items as risks. Write the architecture section.'] : []), idsLine(ids), ...(scope && scope.tasks.length > 0 ? ['To change a task listed above, give its id as "revises" and keep its role; a task without "revises" is new. Tasks you do not mention stay as they are.'] : [])],
          // A plan spans the run's roles, so its paths are not bound to the subject task's: the server holds each task to its role's paths at accept.
          { ...base, allowedPaths: [], pm: { ...pm, ...(scope ? { taskIds: nameable(scope), roles: planRoles(scope) } : {}) } });
      }
      const d = input as AgentInputs['pmDelegate'];
      const enabled = d.plan.workers.filter((w) => w.enabled);
      out.push('', `# Accepted plan, revision ${d.plan.planRevision}`, block('PLAN', '', d.plan.tasks.map(taskLine).join('\n'), nonce),
        '', '# Workers', ...enabled.map((w) => `- ${w.workerId}: ${w.name ? quoteName(w.name) : '(no name)'}, role ${roleLabel(w.role)}`));
      return finish(['Propose who takes each task.'], { ...base, pm: { ...pm, taskIds: nameable(d.plan), workerIds: enabled.map((w) => w.workerId) } });
    }
  }
}

/** The output schema for a kind. Brief and criteria keep the onboarding schemas; the others are the domain schemas. */
function schemaFor(kind: PromptKind, check: AgentCheckContext): JsonSchema {
  if (kind === 'brief') return narrowSchema('draftBrief', check.criteriaIds);
  if (kind === 'criteria') return narrowSchema('suggestCriteria', check.criteriaIds);
  return agentOutputJsonSchema(kind, check.criteriaIds, check.pm ?? {});
}

/**
 * The system instruction, prompt and output schema for one agent call. Refused (a code, never content) when the call cannot be built: a whole input labelled secret,
 * unlabelled, or restricted without `allowRestricted` (see labels.ts); no criterion IDs for an output
 * that cites them, an unreadable or other task's context bundle, an input over its cap, an unreadable or unsafe diff, or a nonce that collides five times.
 */
export function buildAgentPrompt<K extends PromptKind>(kind: K, input: AgentInputs[K], opts: BuildOptions = {}): Result<AgentPrompt, string> {
  const label = labelRefusal(inputLabels(kind, input), opts);
  if (label !== null) return err(label);
  if (AGENT_CITES_CRITERIA[kind] && input.task.criteria.length === 0) return err('no_allowed_requirement_ids');
  const nonce = pickNonce(fencedContent(kind, input), opts);
  if (nonce === null) return err('delimiter_collision');
  const omissions: AgentOmission[] = [];
  const b = build(kind, input, omissions, nonce);
  if ('refused' in b) return err(b.refused);
  return ok({ kind, systemInstruction: AGENT_PROMPTS[kind].rolePrompt, prompt: b.prompt, jsonSchema: schemaFor(kind, b.check), omissions, check: b.check });
}

/** At most this many listed files are shown to the file choice; the rest are counted. */
export const PICK_LISTED_MAX = 200;

export interface FilePickPrompt {
  readonly systemInstruction: string;
  readonly prompt: string;
  readonly jsonSchema: JsonSchema;
  readonly omissions: readonly AgentOmission[];
  /** The paths the prompt listed: the only ones an answer may choose. */
  readonly listed: readonly string[];
}

/**
 * The patch agent's file choice, when matching names found nothing: the task and a listing (paths and sizes only, never contents). The task and bundle labels are
 * checked as for `buildAgentPrompt`. The answer is usable only if every
 * path it names is in `listed`.
 */
export function buildFilePickPrompt(input: AgentBaseInput & { readonly listing: readonly { readonly path: string; readonly size: number }[]; readonly priorIssues?: readonly string[] }, opts: LabelOptions = {}): Result<FilePickPrompt, string> {
  const label = labelRefusal(inputLabels('patch', input), opts);
  if (label !== null) return err(label);
  const listed = input.listing.slice(0, PICK_LISTED_MAX);
  const omissions: AgentOmission[] = [];
  const head = header(input, omissions);
  if ('refused' in head) return err(head.refused);
  const prior = priorCodes(input.priorIssues);
  const prompt = [...head.lines, '', '# Files under the allowed paths', ...(listed.length > 0 ? listed.map((e) => `- ${e.path} (${e.size} bytes)`) : ['(none)']),
    ...(input.listing.length > listed.length ? [`- and ${input.listing.length - listed.length} more not listed`] : []),
    ...(prior.length > 0 ? ['', '# The last diff was refused', `The checks refused it with: ${prior.join(', ')}. Choose the files it needed.`] : []),
    '', '# What to do', 'Choose the files whose current contents are needed to make this change.'].join('\n');
  const jsonSchema = { type: 'object', properties: { paths: { type: 'array', items: { type: 'string' }, maxItems: AGENT_LIMITS.patchFiles } }, required: ['paths'] };
  return ok({ systemInstruction: FILE_PICK_PROMPT, prompt, jsonSchema, omissions, listed: listed.map((e) => e.path) });
}
