import type { BrainBundle, BrainOmissionReason, PLAN_BRIEF_CONFIDENCE, PLAN_BRIEF_ITEM_KINDS, PLAN_BRIEF_NO_WEB_VERDICTS, PLAN_BRIEF_VERDICTS } from '@selarikru/domain';

/** What each agent kind reads. Labels are data-rule labels (public, internal, restricted, secret); a missing label counts as restricted. */

export interface AgentTask {
  readonly taskId: string;
  readonly title: string;
  readonly description?: string | null;
  /** The criteria this task is judged on. Their IDs are the only ones an output may cite. */
  readonly criteria: readonly { readonly id: string; readonly text: string }[];
  /** The paths the task may change. None: it may change nothing. */
  readonly allowedPaths: readonly string[];
}

/** A path and its label. A path with no label, or a missing label, counts as restricted. */
export interface AgentPathLabel {
  readonly path: string;
  readonly classification: unknown;
}

/** One file's current contents, read-only, with its label. */
export interface AgentFile extends AgentPathLabel {
  readonly content: string;
}

export interface AgentBaseInput {
  readonly task: AgentTask;
  /** The task context bundle served for this call. Null: none was served. */
  readonly bundle: BrainBundle | null;
}

/** One turn of the conversation with the Project Manager. Only a public or internal turn reaches a prompt. */
export interface PmTurn {
  readonly who: 'owner' | 'pm';
  readonly text: string;
  readonly classification: unknown;
  /** A Project Manager reply from web research: when it comes back in a later prompt it is fenced and marked as web-derived, unverified. */
  readonly source?: 'web';
}

export interface PmInput extends AgentBaseInput {
  /** The owner's question. */
  readonly question: string;
  /** Earlier turns, newest last. The prompt carries a bounded, filtered summary of them (`pmHistory`). */
  readonly history?: readonly PmTurn[];
}

/** What the accepted plan lets the Project Manager delegate: its revision, tasks and the project's workers. Names are owner text, quoted as data. */
export interface PmPlanScope {
  readonly planRevision: number;
  /** `restricted`: the task holds restricted data. It is listed by id, role and status only: its title never reaches a prompt, and no output may name it. */
  readonly tasks: readonly { readonly taskId: string; readonly title: string; readonly role: string; readonly status: string; readonly restricted?: boolean }[];
  readonly workers: readonly { readonly workerId: string; readonly name: string | null; readonly role: string | null; readonly enabled: boolean }[];
}

type ItemKind = (typeof PLAN_BRIEF_ITEM_KINDS)[number];
/** The approved plan brief as the plan reads it: each item with its verdict, each question with its answer. `checked`: with web search, or not. */
export interface PlanBriefForPlan {
  readonly goal: string;
  readonly checked: 'web' | 'no_web';
  readonly items: readonly { readonly id: string; readonly kind: ItemKind; readonly text: string; readonly verdict?: (typeof PLAN_BRIEF_VERDICTS)[number] | (typeof PLAN_BRIEF_NO_WEB_VERDICTS)[number]; readonly explanation?: string }[];
  readonly uncertainties: readonly { readonly id: string; readonly question: string; readonly answer?: string; readonly confidence?: (typeof PLAN_BRIEF_CONFIDENCE)[number] }[];
}

export interface AgentInputs {
  readonly brief: AgentBaseInput;
  readonly criteria: AgentBaseInput;
  readonly plan: AgentBaseInput;
  readonly breakdown: AgentBaseInput;
  readonly patch: AgentBaseInput & {
    readonly files: readonly AgentFile[];
    /** What the person asked for, if anything beyond the task. */
    readonly request?: string | undefined;
    /** A re-ask: the check's refusals of the last answer, as `<json path> <code>`. Only known patch check codes are used; the last answer's own text is never sent back. */
    readonly priorIssues?: readonly string[];
  };
  /** `files`: the changed files before the change, with their labels. Every path the diff touches takes its label from here; a path not here counts as restricted. */
  readonly review: AgentBaseInput & { readonly diff: string; readonly files: readonly AgentFile[] };
  readonly triage: AgentBaseInput & { readonly check: { readonly checkId: string; readonly output: string } };
  /** `files`: labels of the changed paths. Only allowed, labelled paths are listed. */
  readonly prDescription: AgentBaseInput & { readonly diff: string; readonly files?: readonly AgentPathLabel[] };
  readonly pmAnswer: PmInput;
  /** `plan`: the run's current tasks, so a plan task may revise one by id (`revises`). `brief`: the approved plan brief, when the plan is made from it. */
  readonly pmPlan: PmInput & { readonly plan?: PmPlanScope; readonly brief?: PlanBriefForPlan };
  readonly pmDelegate: PmInput & { readonly plan: PmPlanScope };
}

/** Something the call did not give the agent, and why. Ids and codes only. */
export interface AgentOmission {
  readonly kind: 'claim' | 'source' | 'section' | 'file';
  readonly id: string;
  readonly reason: BrainOmissionReason;
}
