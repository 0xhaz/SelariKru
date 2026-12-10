import { AGENT_LIMITS, allowedPathProblem, canonicalPath, diffSummary, insideAllowedPaths, parseUnifiedDiff, reservedPath, secretFileReason, strongerLabel, type BrainOmissionReason } from '@selarikru/domain';
import type { AgentFile, AgentOmission, AgentPathLabel, PmTurn } from './inputs.ts';

/**
 * What a prompt may carry. Only public and internal content reaches a prompt: a restricted or secret file, history turn or path is left out and counted, never named.
 * Missing information never counts as allowed: an input with no label is restricted.
 */

export const labelOf = (l: unknown): unknown => (l === undefined || l === null ? 'restricted' : l);

/** A label a prompt may carry. Anything else (restricted, secret, missing, or not a label at all) is withheld. */
export const shareable = (l: unknown): boolean => {
  const s = strongerLabel('public', labelOf(l));
  return s === 'public' || s === 'internal';
};

/** A path the task's change may name: plain, not reserved, not a credentials file, inside the allowed paths. */
export function safePath(path: string, allowed: readonly string[]): boolean {
  const p = canonicalPath(path);
  return p !== null && allowedPathProblem(p) === null && !reservedPath(p) && secretFileReason(p) === null && insideAllowedPaths(p, allowed);
}

/** The label given for a path; none given: restricted. */
export const labelFor = (path: string, given: readonly AgentPathLabel[]): unknown => {
  const p = canonicalPath(path);
  const hit = p === null ? undefined : given.find((g) => canonicalPath(g.path) === p);
  return labelOf(hit?.classification);
};

/**
 * Files the agent may read. Labels are decided before scope: a secret or restricted file (by label or by name) is withheld first, then a path that is invalid, reserved
 * or outside the allowed paths, then anything past the size caps. Withheld and out-of-scope files are counted in the prompt, never named; only a too-large file in scope
 * is named. Nothing is cut.
 */
export function selectFiles(all: readonly AgentFile[], allowed: readonly string[]): { included: AgentFile[]; omitted: AgentOmission[] } {
  const included: AgentFile[] = [];
  const omitted: AgentOmission[] = [];
  let total = 0;
  for (const f of [...all].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    const omit = (reason: BrainOmissionReason): void => void omitted.push({ kind: 'file', id: f.path, reason });
    if (secretFileReason(f.path) !== null || !shareable(f.classification)) { omit('restricted_for_destination'); continue; }
    if (!safePath(f.path, allowed)) { omit('out_of_scope'); continue; }
    if (f.content.length > AGENT_LIMITS.fileChars || total + f.content.length > AGENT_LIMITS.filesTotalChars) { omit('too_large'); continue; }
    total += f.content.length;
    included.push({ ...f, path: canonicalPath(f.path)! });
  }
  return { included, omitted };
}

/** At most this many changed paths are named in a PR description prompt; the rest are counted. */
export const PR_SUMMARY_MAX_PATHS = 20;

/** The changed paths a PR description may name (allowed and labelled public or internal), and how many it may not. Null: the diff is unreadable. */
export function prPaths(diff: string, allowed: readonly string[], given: readonly AgentPathLabel[]): { listed: string[]; hidden: number } | null {
  const parsed = parseUnifiedDiff(diff);
  if (!parsed.ok) return null;
  const listed: string[] = [];
  let hidden = 0;
  for (const f of diffSummary(parsed.files)) {
    const hit = given.find((g) => canonicalPath(g.path) === f.path);
    if (!safePath(f.path, allowed) || hit === undefined || !shareable(hit.classification)) { hidden++; continue; }
    listed.push(`- ${f.change} ${f.path} (+${f.added} -${f.removed})`);
  }
  return { listed, hidden };
}

/** How much history a Project Manager call carries: the newest turns, each clipped, within this many characters in all. */
export const PM_HISTORY = { maxTurns: 6, turnChars: 400, totalChars: 1600 } as const;

/**
 * The history a call may carry. A turn whose label is not public or internal (restricted, secret, or missing) is left out and counted. Then the newest turns, clipped,
 * within the size budget; older ones are counted as left out.
 */
export function pmHistory(turns: readonly PmTurn[]): { readonly lines: readonly string[]; readonly leftOut: number } {
  let leftOut = 0;
  const usable = turns.filter((t) => {
    const ok = typeof t.classification === 'string' && shareable(t.classification);
    if (!ok) leftOut += 1;
    return ok;
  });
  const picked: string[] = [];
  let used = 0;
  for (const t of [...usable].reverse()) {
    if (picked.length >= PM_HISTORY.maxTurns) { leftOut += 1; continue; }
    const text = t.text.replace(/\s+/g, ' ').trim();
    const clipped = text.length > PM_HISTORY.turnChars ? `${text.slice(0, PM_HISTORY.turnChars - 1)}…` : text;
    const line = `- ${t.who === 'owner' ? 'Owner' : t.source === 'web' ? 'Project Manager (from web research, unverified)' : 'Project Manager'}: ${clipped}`;
    if (used + line.length > PM_HISTORY.totalChars) { leftOut += 1; continue; }
    picked.unshift(line);
    used += line.length;
  }
  return { lines: picked, leftOut };
}
