import { outOfDateCopy } from '../out-of-date.ts';
import { WORKER_APPROVAL_OPERATIONS } from '@selarikru/domain';
import { approvalStateAt, effectiveWorkerHealth, isBudgetStopped, isReverifiableReason, type ApprovalView, type CheckView, type ProjectViewSnapshot, type RunView, type TaskView } from '@selarikru/view-protocol';
import { formatAge } from '@selarikru/ui';

/**
 * Design section 4, highest first, with `blocked` added just above information for block reasons outside the design's list. The view never
 * reorders this; reordering changes the meaning of the queue.
 */
export const ATTENTION_ORDER = ['policy_incident', 'failed_gate', 'stale_record', 'decision', 'worker_lost', 'budget_resource', 'blocked', 'information'] as const;
export type AttentionKind = (typeof ATTENTION_ORDER)[number];

export interface AttentionItem {
  readonly id: string;
  readonly kind: AttentionKind;
  /** Refines `decision`: a live request, an expired one, or a run waiting on a human review. */
  readonly status: 'open' | 'expired' | 'review' | null;
  readonly title: string;
  readonly detail: string;
  /** The stable reason code, shown in details. Null when the source gave none. */
  readonly code: string | null;
  /** When this began. */
  readonly since: string;
  readonly affectedTaskIds: readonly string[];
  readonly owner: string;
  /** What happens if nobody acts. */
  readonly consequence: string;
  readonly nextAction: string;
  /** True only when a person has to act. Scheduler-owned waits, closed tasks and updates stay visible but are not counted. */
  readonly needsOperator: boolean;
  /** True when this was evaluated at the last confirmed time because liveness is stale now. */
  readonly asOfLastConfirmed: boolean;
  /** A record about work that has already stopped. It may still need a decision, but it is not blocking anything now. */
  readonly closedRecord: boolean;
  /** The Decisions card a person can act on this from, or null when there is no such card. */
  readonly decisionId: string | null;
}

const CLOSED: readonly TaskView['status'][] = ['superseded', 'cancelled', 'merged', 'verified'];
/** Work that has stopped. A placement block or a stored reason on it says nothing about what is holding anything now. */
export const isClosedTask = (t: Pick<TaskView, 'status'>): boolean => CLOSED.includes(t.status);
export const latestCheckOf = (snapshot: ProjectViewSnapshot, taskId: string): CheckView | undefined => Object.values(snapshot.checks).filter((c) => c.taskId === taskId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
/** A failed verdict is released back to `ready` for a repair, so a queued task whose latest check failed is still a failed gate. */
export const isClosedRun = (run: Pick<RunView, 'lifecycle'>): boolean => run.lifecycle === 'merged' || run.lifecycle === 'failed' || run.lifecycle === 'cancelled';
/** The run's latest record is known not to stand. No evidence at all is not this: then the record is simply not reported, and the server decides. */
export const recordNoLongerValid = (run: Pick<RunView, 'evidence'>): boolean => run.evidence?.candidate?.recordValid === false;
/**
 * Whether a run may be shown as ready for review: the lifecycle says so, its record stands, and none of its live tasks is unfinished. The server takes a run out of review when
 * its plan gains work; until the next snapshot says so, a planned task is enough to stop it being presented as ready.
 */
export const presentableAsReady = (snapshot: Pick<ProjectViewSnapshot, 'tasks'>, run: RunView): boolean =>
  run.lifecycle === 'ready_for_review' && !recordNoLongerValid(run) &&
  Object.values(snapshot.tasks).every((t) => t.runId !== run.runId || t.status === 'verified' || t.status === 'merged' || t.status === 'cancelled' || t.status === 'superseded');
/** Finished work on an open run whose record no longer stands: what a re-verify is for. Once a re-verify starts its check runs are gone and no row reads passed, so this clears itself. */
export const hasStaleRecord = (run: RunView): boolean => !isClosedRun(run) && run.evidence?.candidate?.live === true && recordNoLongerValid(run) && run.evidence.criteria.some((c) => c.state === 'passed');
export const atFailedGate = (t: Pick<TaskView, 'status'>, latest: CheckView | undefined): boolean => t.status === 'failed' || (t.status === 'ready' && latest?.state === 'failed');
const titleOf = (t: TaskView): string => t.title ?? t.taskId;
export const sentence = (code: string): string => {
  // A free-text reason (a runner's own words, punctuation included) is already a sentence; only a code gets spelled out.
  const words = /\s/.test(code.trim()) ? code.trim() : code.replace(/[_:]+/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};
const stripPrefix = (code: string): string => code.replace(/^(policy_denied|approval_required):/, '');

const INFRA_LIMIT = 'infra_retry_limit_exhausted';
const INFRA_HEAD = 'infrastructure';
const PROVISIONING = /^provisioning_failed(?::\s*|$)/;
/** Never reads as the worker's fault: the attempt did not get as far as a worker. */
const infrastructureExplanation = (arg: string): string => {
  const what = arg.replace(PROVISIONING, '').trim();
  return `The sandbox could not be set up: ${what || 'no reason was reported'}. This is an infrastructure failure, not the worker's, and it does not use a repair attempt.`;
};

/** Plain words for the codes the scheduler and policy engine emit. An unlisted code is spelled out, and the raw code is always in details. */
const EXPLAIN: Readonly<Record<string, string>> = {
  restricted_data_cloud_destination: 'Restricted data may not reach a cloud destination.',
  classification_not_cloud_eligible: 'This task\'s data classification does not allow cloud processing.',
  source_not_cloud_eligible: 'A source for this task is not eligible for cloud processing.',
  source_not_selected: 'A source for this task was not selected for this run.',
  unclassified_source: 'A source for this task has no data classification.',
  missing_policy: 'No policy is set for this project, and missing policy blocks the action.',
  'missing_destination:execution': 'No execution destination is allowed for this task.',
  missing_budget_limit: 'No budget limit is set, and a missing limit blocks the action.',
  'missing_limit:maxConcurrentTotal': 'No concurrency limit is set, and a missing limit blocks the action.',
  concurrency_limit_reached: 'Every coding slot is in use.',
  no_free_slot: 'No eligible slot is free.',
  cloud_start: 'Starting a cloud worker needs your approval.',
  'configured_require_approval:start_cloud_worker': 'Starting a cloud worker needs your approval.',
  infra_retry_limit_exhausted: 'The retries for infrastructure failures ran out, so no further attempt will start.',
  execution_conflicts_with_role_pin: 'The task\'s execution setting conflicts with where its role is pinned.',
  handover_held_for_cloud: 'Held for a cloud runner: you handed this task to cloud, so a local runner does not take it. Keep it local from its handover to release it.',
  handover_held_for_local: 'Held for a local runner: its restart was placed on a local runner.',
  handover_awaiting_review: 'Its checkpoint is ready for your review. No runner takes it until you release it or keep it local.',
  handover_decision_pending: 'Resuming it safely was not possible. A restart from the persisted input waits for your decision.',
  // Coding workers off: no coding worker is assigned, so the task waits (claim-reasons `no_ai_provider`). The same words as the No-provider notice.
  no_ai_provider: 'No AI provider connected. Settings › Providers.',
};

/** The derived wait for a runner that can deliver knowledge packs, as a code the rest of this file reads. Null: not waiting for that. */
export const skillWaitCode = (t: TaskView): string | null => (t.skillRunnerWait && t.skillRunnerWait.length > 0 ? `${SKILL_WAIT}:${t.skillRunnerWait.join(',')}` : null);
const SKILL_WAIT = 'skill_runner_update_required';

export function explain(code: string): string {
  const bare = stripPrefix(code);
  const known = EXPLAIN[bare];
  if (known) return known;
  const [head, ...rest] = bare.split(':');
  const arg = rest.join(':');
  if (head === INFRA_HEAD) return infrastructureExplanation(arg);
  if (head === SKILL_WAIT) {
    const ids = arg.split(',').filter(Boolean);
    return `Waiting for a runner that can deliver knowledge packs (${ids.length > 0 ? ids.join(', ') : 'a runner'} ${ids.length > 1 ? 'need' : 'needs'} an update).`;
  }
  if (head === 'skill_revoked') return `A knowledge pack this task needs (${arg || 'a pack'}) was revoked, so it cannot start until the pack is unbound or replaced.`;
  if (head === 'skill_not_reviewed' || head === 'skill_blocked' || head === 'skill_unavailable') return `A knowledge pack bound for this task (${arg || 'a pack'}) cannot be delivered, so it cannot start until the binding is fixed.`;
  if (head === 'toolchain_unresolved') return `The repository's Node toolchain could not be resolved: ${arg.trim()}.`;
  if (head === 'resource_conflict') return arg ? `Another task holds a resource this one needs (${arg}).` : 'Another task holds a resource this one needs.';
  if (head === 'no_provider_detected') return 'No runner has reported an installed harness, so no model can run.';
  if (head === 'model_not_on_runner') return `The runner that tried this task cannot launch ${arg || 'its model'}. A runner that has it can still take the task.`;
  if (head === 'restricted_requires_device_model') return `Restricted work may only use a model on the device, and ${arg || 'the assigned model'} runs in the cloud. Only cloud models are available now, so this task cannot run.`;
  if (head === 'model_route_unknown') return `Where ${arg || 'the assigned model'} runs is not known, so it cannot be used.`;
  if (head === 'unsupported_provider') return `The provider for ${arg || 'this assignment'} is not installed here, or cannot run a chosen model.`;
  if (head === 'unsupported_model') return `The model ${arg || 'assigned here'} is not one the installed harness offers.`;
  if (head === 'model_not_allowed') return `Policy does not allow the model ${arg || 'assigned here'}.`;
  if (head === 'model_not_assigned') return `No model is assigned to the ${arg || 'task\'s'} role, and this project has no default.`;
  if (head === 'trial_model_not_pinned') return 'This benchmark trial has no pinned model, so it cannot start.';
  if (head === 'model_mismatch') return 'The worker reported a different model from the one recorded, so the attempt was stopped and not trusted.';
  if (head === 'model_unverified') return 'Nothing confirmed which model the worker ran, so the attempt was stopped and not trusted.';
  if (head === 'no_model_recorded') return 'This attempt has no recorded model, so it could not run.';
  if (head === 'role_not_mapped') return `The ${arg || 'task\'s'} role is not mapped to a worker location.`;
  if (head === 'location_disabled') return `The ${arg || 'chosen'} location is disabled for this run.`;
  if (head === 'policy_revoked') return arg === 'cloud_eligible' ? 'You took cloud away from this run, so this task cannot run in the cloud.' : 'You removed a path this task needs from the run\'s approved scope, so it cannot run until the path is given back.';
  if (head === 'budget') {
    if (arg === 'exceeds_limit') return 'This would exceed the run\'s budget limit.';
    if (arg === 'unknown_cost') return 'The cost of this work cannot be established, so it cannot be checked against the budget.';
    return `The run budget does not allow this: ${sentence(arg).toLowerCase()}.`;
  }
  return `${sentence(bare)}.`;
}

const MODEL_BLOCKS = ['no_provider_detected', 'unsupported_provider', 'unsupported_model', 'model_not_allowed', 'model_not_assigned', 'trial_model_not_pinned', 'model_not_on_runner', 'model_route_unknown'];
const RESTRICTED_MODEL = 'restricted_requires_device_model';
const RESTRICTED_NEXT = 'No device model is available yet, so this cannot run. Replan it without the restricted data, or cancel it.';
const MODEL_NEXT = 'Choose a supported model in Team, then let it retry.';
/** Choosing another model cannot fix these. The first two are what a runner found while the attempt ran; the last needs a runner, not a choice. */
const NO_PROVIDER_NEXT = 'Connect a runner on a machine with a supported harness installed.';
const RUN_FAULT_NEXT = 'Replan or cancel this task.';
const RUNNER_REFUSED = ['unsupported_provider', 'unsupported_model'];
const modelNextAction = (code: string, status: TaskView['status']): string | null => {
  const bare = stripPrefix(code);
  if (bare.startsWith('no_provider_detected')) return NO_PROVIDER_NEXT;
  if (bare.startsWith('model_mismatch') || bare.startsWith('model_unverified')) return RUN_FAULT_NEXT;
  // A runner's refusal blocks the attempt it was on. Unlike a claim-time block, nothing tries a blocked task again: changing the model alone would not restart it.
  if (status === 'blocked' && RUNNER_REFUSED.some((m) => bare.startsWith(m))) return RUN_FAULT_NEXT;
  return MODEL_BLOCKS.some((m) => bare.startsWith(m)) ? MODEL_NEXT : null;
};

export type BlockClass = 'decision' | 'repair' | 'budget' | 'wait' | 'policy' | 'blocked';

/** `policy` is an allowlist: only a real policy denial or classification denial is called a policy incident. Anything unrecognized is plainly `blocked`. */
export function classifyBlock(code: string): BlockClass {
  if (code.startsWith('approval_required:') || code === 'approval_denied') return 'decision';
  const bare = stripPrefix(code);
  if (bare === 'repair_budget_exhausted' || bare === 'repair_limit_exhausted') return 'repair';
  if (bare === 'concurrency_limit_reached' || bare === 'no_free_slot' || bare === 'handover_held_for_cloud' || bare === 'handover_held_for_local') return 'wait';
  if (bare === 'handover_awaiting_review' || bare === 'handover_decision_pending') return 'decision';
  if (bare.startsWith('budget:') || bare.startsWith('missing_budget') || bare.startsWith('missing_limit:')) return 'budget';
  if (bare.startsWith('policy_revoked:')) return 'policy';
  if (code.startsWith('policy_denied:') || code === 'classification_not_cloud_eligible' || bare.startsWith('model_not_allowed') || bare.startsWith(RESTRICTED_MODEL)) return 'policy';
  return 'blocked';
}

/** Coding workers off: the claim assigns no coding worker and the task waits for a provider (claim-reasons `no_ai_provider`). */
const NO_AI_PROVIDER = 'no_ai_provider';

const isRestrictedDenial = (code: string): boolean => /restricted|classification_not_cloud|source_not_cloud_eligible/.test(code);

export function dependentsOf(snapshot: ProjectViewSnapshot, rootId: string): string[] {
  const out = [rootId];
  for (let i = 0; i < out.length; i += 1) {
    for (const t of Object.values(snapshot.tasks)) {
      if (!out.includes(t.taskId) && t.dependsOn?.includes(out[i]!)) out.push(t.taskId);
    }
  }
  return out;
}

const whoWaits = (affected: readonly string[]): string =>
  affected.length > 1 ? `This task and ${affected.length - 1} that depend on it cannot proceed.` : 'This task cannot proceed.';

type Defaulted = 'status' | 'needsOperator' | 'asOfLastConfirmed' | 'closedRecord' | 'decisionId';
type ItemInput = Omit<AttentionItem, Defaulted> & Partial<Pick<AttentionItem, Defaulted>>;
const make = (i: ItemInput): AttentionItem => ({ status: null, needsOperator: true, asOfLastConfirmed: false, closedRecord: false, decisionId: null, ...i });

/** The Decisions card that handles a task's block, or null when the fix is elsewhere (a limit, a slot, an approval row that does not exist yet). */
export function decisionIdForBlock(task: Pick<TaskView, 'taskId' | 'runId'>, code: string): string | null {
  if (isReverifiableReason(code)) return `reverify:${task.runId}`;
  const klass = classifyBlock(code);
  if (klass === 'policy' || klass === 'repair' || klass === 'blocked' || code === 'approval_denied' || stripPrefix(code).startsWith('budget:')) return `placement:${task.taskId}`;
  return null;
}

/** True when a recorded acceptance names this budget-stopped task at this revision. */
/** A request's words as a person should read them: a worker's free text is labelled as such, and is never reworded. */
export function requestText(a: Pick<ApprovalView, 'operation' | 'reason'>): string {
  if (a.reason === null) return 'Unspecified request';
  return a.operation !== null && (WORKER_APPROVAL_OPERATIONS as readonly string[]).includes(a.operation) ? `Worker-supplied reason: ${a.reason}` : sentence(a.reason);
}

export const reducedScopeCovers = (run: RunView | undefined, task: Pick<TaskView, 'taskId' | 'revision'>): boolean =>
  run?.reducedScope?.notDelivered.tasks.some((t) => t.taskId === task.taskId && t.revision === task.revision) ?? false;

export function blockItem(task: TaskView, code: string, hit: readonly string[], lastFailure: string | null = null): AttentionItem {
  const base = { id: `placement:${task.taskId}`, code, since: task.enteredStatusAt, affectedTaskIds: hit, owner: 'You', decisionId: decisionIdForBlock(task, code) };
  const name = titleOf(task);
  if (code.startsWith(`${SKILL_WAIT}:`)) {
    return make({
      ...base, kind: 'blocked', title: `${name}: waiting for a runner update`, detail: explain(code),
      consequence: `${whoWaits(hit)} It starts once a runner that can deliver its knowledge packs polls.`, nextAction: 'Restart the runner on the current build, or unbind the pack from this task.',
    });
  }
  switch (classifyBlock(code)) {
    case 'decision': {
      const denied = code === 'approval_denied';
      return make({
        ...base, kind: 'decision', status: 'open', title: `${name}: ${denied ? 'approval was denied' : 'needs your approval to start'}`, detail: denied ? 'A person denied the request, so the task is blocked.' : explain(code),
        consequence: `${whoWaits(hit)} It waits rather than starting without approval.`, nextAction: denied ? 'Change the plan or cancel the task.' : 'Approve or deny the start.',
      });
    }
    case 'repair':
      return make({
        ...base, kind: 'failed_gate', title: `${name}: out of repair attempts`, detail: `Its repair attempts are used up, so no further attempt will start.${lastFailure ? ` The last attempt ended with: ${explain(lastFailure)}` : ''}`,
        consequence: `${whoWaits(hit)} Repairs have run out for this run, so it stays blocked.`, nextAction: "Inspect the failing check. Repairs have run out for this run, and what it already held stays held, so cancelling frees nothing. Start a new run to try again; the work so far stays on record.",
      });
    case 'budget': {
      const exceeds = code.endsWith('budget:exceeds_limit');
      const unknownCost = code.endsWith('budget:unknown_cost');
      return make({
        ...base, kind: 'budget_resource', title: `${name}: cannot start`, detail: explain(code),
        consequence: `${whoWaits(hit)} ${exceeds ? 'It will not start over budget.' : unknownCost ? 'An unknown cost is never treated as zero.' : 'A missing limit is never treated as unlimited.'}`,
        nextAction: exceeds ? "Holds stay at their worst case and do not come back, so this run's budget is spent and will not clear by itself. Start a new run, which gets a fresh budget at or under the project's ceiling." : unknownCost ? 'Resolve the missing usage figures, then retry.' : 'Set the limit in the run policy.',
      });
    }
    case 'wait':
      return make({
        ...base, kind: 'budget_resource', owner: 'Scheduler', needsOperator: false, title: `${name}: waiting for a slot`, detail: explain(code),
        consequence: 'It starts when a slot frees up.', nextAction: 'No action needed unless you want to add capacity.',
      });
    case 'policy':
      return make({
        ...base, kind: 'policy_incident', title: `${name}: blocked by policy`, detail: explain(code),
        consequence: `${whoWaits(hit)} Nothing is moved around the policy, and there is no bypass.`,
        nextAction: code.includes(RESTRICTED_MODEL) ? RESTRICTED_NEXT : isRestrictedDenial(code) ? 'Run it in a local sandbox with a device model only.' : modelNextAction(code, task.status) ?? 'Review the effective policy for this task.',
      });
    case 'blocked': {
      // A resource conflict is raised at integration and nothing unblocks the task afterwards, so it needs a person like the rest.
      const nextAction = modelNextAction(code, task.status) ?? (code === NO_AI_PROVIDER ? 'Connect an AI provider in Settings › Providers. The task starts once one is connected.' : code.startsWith('resource_conflict') ? 'Replan or cancel the task once the resource is free.' : code.startsWith('role_not_mapped') ? 'Map this role to a location in the run setup.' : code.startsWith('location_disabled') ? 'Enable the location or pin the task to another one.' : code.startsWith('policy_revoked') ? 'Give the grant back under Bounded autonomy, or replan the task.' : 'Inspect why it is blocked.');
      return make({
        ...base, kind: 'blocked', title: `${name}: blocked`, detail: code === INFRA_LIMIT && lastFailure ? `${explain(code)} The last attempt ended with: ${explain(lastFailure)}` : explain(code), consequence: `${whoWaits(hit)} It stays blocked until a person acts.`, nextAction: code === INFRA_LIMIT ? 'Check the runner\'s log and the sandbox\'s network access, then replan or cancel this task.' : nextAction,
      });
    }
  }
}

/**
 * The attention queue, sorted by design section 4, then longest-waiting first. Time and liveness are parameters. Health is read only through
 * `effectiveWorkerHealth`. When our own liveness is stale, a worker's reading is taken at `lastConfirmedMs` instead and labelled as such,
 * so a loss seen before the outage stays visible and no new one is invented from the outage itself.
 */
export function buildAttention(snapshot: ProjectViewSnapshot, nowMs: number, livenessAsOfMs: number | null, lastConfirmedMs: number | null = null): AttentionItem[] {
  const items: AttentionItem[] = [];
  const live = Object.values(snapshot.tasks).filter((t) => !isClosedTask(t));
  const affected = (t: TaskView): readonly string[] => dependentsOf(snapshot, t.taskId);

  for (const task of live) {
    const blockCode = task.placementBlock ?? (task.status === 'blocked' ? task.statusReason : null) ?? skillWaitCode(task);
    // The expiry sweep blocks the task with this reason, and the expired approval below already says so.
    const expiredRequestShown = blockCode === 'approval_expired' && Object.values(snapshot.approvals).some((a) => a.taskId === task.taskId && approvalStateAt(a, nowMs) === 'expired');
    if (blockCode !== null && !expiredRequestShown) {
      // The block only says the repairs ran out. What stopped them is on the last attempt, and it is what the operator has to fix.
      const lastFailure = Object.values(snapshot.attempts).filter((a) => a.taskId === task.taskId && a.exitReason !== null && (a.outcome === 'failed' || (blockCode === INFRA_LIMIT && a.outcome === 'interrupted'))).sort((a, b) => b.number - a.number)[0]?.exitReason ?? null;
      const item = blockItem(task, blockCode, affected(task), lastFailure);
      // Only then does the Decisions card for this block exist.
      items.push(blockCode === 'reverification_failed' && snapshot.runs[task.runId]?.failedRebuildMainMoved === true ? { ...item, decisionId: `reverify:${task.runId}` } : item);
    }
    // The scheduler is already retrying this, so it is shown and nobody is asked to do anything. Only the latest attempt counts: one that ran since has its own story.
    const latest = Object.values(snapshot.attempts).filter((a) => a.taskId === task.taskId).sort((a, b) => b.number - a.number)[0];
    if (task.status === 'ready' && latest?.outcome === 'interrupted' && latest.exitReason?.startsWith(`${INFRA_HEAD}:`)) {
      items.push(make({
        id: `infra:${task.taskId}`, kind: 'information', code: latest.exitReason, since: latest.endedAt ?? task.enteredStatusAt, affectedTaskIds: affected(task), owner: 'Scheduler', needsOperator: false,
        title: `${titleOf(task)}: retrying after a setup failure`, detail: explain(latest.exitReason),
        consequence: 'It starts again by itself, up to the infrastructure retry limit.', nextAction: 'No action needed unless it keeps failing.',
      }));
    }
    const latestCheck = latestCheckOf(snapshot, task.taskId);
    if (atFailedGate(task, latestCheck)) {
      const check = latestCheck?.state === 'failed' ? latestCheck : undefined;
      const hit = affected(task);
      items.push(make({
        id: `gate:${task.taskId}`, kind: 'failed_gate', code: check?.checkId ?? task.statusReason, since: check?.updatedAt ?? task.enteredStatusAt, affectedTaskIds: hit, owner: 'You',
        title: `${titleOf(task)}: ${check ? 'check failed' : 'failed'}`, detail: check?.summary ?? (task.statusReason ? sentence(task.statusReason) : check ? 'The failure text is in Evidence: open the run and read the failed criteria.' : 'No reason was reported.'),
        consequence: `${whoWaits(hit)} It cannot reach review until the check passes.`, nextAction: 'Inspect the failing check, then let the repair attempt run.',
      }));
    }
  }

  // A budget stop is on a closed task, so it blocks nothing now. While its run is open the operator still has to choose: fund it or accept reduced scope.
  for (const task of Object.values(snapshot.tasks)) {
    if (!isBudgetStopped(task, snapshot.runs[task.runId])) continue;
    const runState = snapshot.runs[task.runId]?.lifecycle;
    const runOpen = runState !== 'merged' && runState !== 'failed' && runState !== 'cancelled';
    const accepted = reducedScopeCovers(snapshot.runs[task.runId], task);
    items.push(make({
      id: `budget:${task.taskId}`, kind: 'budget_resource', closedRecord: true, needsOperator: runOpen && !accepted, decisionId: runOpen && !accepted ? `scope:${task.runId}` : null, code: 'budget_exhausted', since: task.enteredStatusAt, affectedTaskIds: affected(task), owner: 'You',
      title: `${titleOf(task)}: stopped, budget exhausted`, detail: accepted ? 'The attempt was stopped when its budget ran out, and you accepted the reduced scope.' : 'The attempt was stopped when its budget ran out.',
      consequence: accepted ? 'Its criteria stay listed as not delivered.' : 'Its work so far is preserved, and its criteria stay unmet. It will not resume on its own.', nextAction: accepted ? 'No action needed. It stays listed as not delivered.' : 'Accept the reduced scope, or replan the run.',
    }));
  }

  for (const approval of Object.values(snapshot.approvals)) {
    const state = approvalStateAt(approval, nowMs);
    if (state !== 'pending' && state !== 'expired') continue;
    const task = approval.taskId !== null ? snapshot.tasks[approval.taskId] : undefined;
    if (task && isClosedTask(task)) continue;
    const hit = task ? affected(task) : Object.values(snapshot.tasks).filter((t) => t.runId === approval.runId && !isClosedTask(t)).map((t) => t.taskId);
    const name = task ? titleOf(task) : 'This run';
    const asked = requestText(approval);
    const askedLine = asked.startsWith('Worker-supplied') ? asked : `Request: ${asked}.`;
    const expiresIn = state === 'pending' && approval.expiresAt !== null ? ` Expires in ${formatAge(Date.parse(approval.expiresAt) - nowMs)}.` : '';
    items.push(make(
      state === 'expired'
        ? {
            id: `decision:${approval.approvalId}`, decisionId: `decision:${approval.approvalId}`, kind: 'decision', status: 'expired', code: approval.reason, since: approval.expiresAt ?? approval.requestedAt, affectedTaskIds: hit, owner: 'You',
            title: `${name}: approval expired`, detail: askedLine,
            consequence: 'It stays paused. An expired approval is never treated as granted.', nextAction: 'Request approval again if the task still needs it.',
          }
        : {
            id: `decision:${approval.approvalId}`, decisionId: `decision:${approval.approvalId}`, kind: 'decision', status: 'open', code: approval.reason, since: approval.requestedAt, affectedTaskIds: hit, owner: 'You',
            title: `${name}: needs your decision`, detail: askedLine,
            consequence: `It stays paused until you decide.${expiresIn}`, nextAction: 'Approve or deny the request.',
          },
    ));
  }

  for (const run of Object.values(snapshot.runs)) {
    if (hasStaleRecord(run)) {
      items.push(make({
        id: `stale-record:${run.runId}`, decisionId: `reverify:${run.runId}`, kind: 'stale_record', code: 'record_no_longer_valid', since: run.evidence!.candidate!.recordedAt, affectedTaskIds: Object.values(snapshot.tasks).filter((t) => t.runId === run.runId && t.status === 'verified').map((t) => t.taskId), owner: 'You',
        title: 'Verification record no longer valid', detail: 'The verifier, its suite or the stored record changed after this candidate was judged, so its passes do not count.',
        consequence: 'No pull request can open on this candidate.', nextAction: 'Re-verify the run, or replan or cancel its tasks.',
      }));
    }
    // What is open on GitHub is not what was verified, whatever the run is doing now: this is true from the moment a rebuild starts, and through a failed or conflicted one.
    const outOfDate = snapshot.changeRequests.find((c) => c.runId === run.runId && c.status === 'open' && c.outOfDate !== null);
    if (outOfDate?.outOfDate) {
      const copy = outOfDateCopy(outOfDate, outOfDate.outOfDate);
      items.push(make({ id: `review:${run.runId}`, decisionId: `review:${run.runId}`, kind: 'decision', status: 'review', code: 'pull_request_out_of_date', since: outOfDate.outOfDate.at, affectedTaskIds: Object.values(snapshot.tasks).filter((t) => t.runId === run.runId).map((t) => t.taskId), owner: 'You', title: copy.title, detail: copy.summary, consequence: 'A merge of this pull request would not be recorded for this run.', nextAction: copy.next }));
      continue;
    }
    if (run.rebuildDeferred) {
      items.push(make({ id: `review:${run.runId}`, decisionId: `review:${run.runId}`, kind: 'decision', status: 'review', code: 'rebuild_deferred', since: run.rebuildDeferred.at, affectedTaskIds: Object.values(snapshot.tasks).filter((t) => t.runId === run.runId).map((t) => t.taskId), owner: 'You', title: 'Main moved, and the rebuild is waiting', detail: run.rebuildDeferred.message, consequence: 'This code has not been verified against the current main.', nextAction: 'It tries again on its own.' }));
      continue;
    }
    // A run the server would refuse a pull request for is not ready, whatever its lifecycle says.
    if (!presentableAsReady(snapshot, run)) continue;
    const tasks = Object.values(snapshot.tasks).filter((t) => t.runId === run.runId && t.status !== 'superseded' && t.status !== 'cancelled');
    // A cancelled task is undelivered whatever cancelled it; only a budget stop also needs the reduced scope accepted.
    const cancelled = Object.values(snapshot.tasks).filter((t) => t.runId === run.runId && t.status === 'cancelled');
    const stopped = cancelled.filter((t) => isBudgetStopped(t, run));
    const undelivered = cancelled.length > 0 || (run.reducedScope?.notDelivered.tasks.length ?? 0) > 0;
    const stoppedWord = cancelled.length === 1 ? '1 task was' : `${cancelled.length} tasks were`;
    const why = stopped.length === cancelled.length ? 'stopped for budget' : stopped.length === 0 ? 'cancelled' : 'cancelled or stopped for budget';
    const criteria = run.criteria ? `${run.criteria.verified} of ${run.criteria.total} criteria verified at the current revision.` : null;
    const uncovered = stopped.some((t) => !reducedScopeCovers(run, t));
    items.push(make({
      id: `review:${run.runId}`, decisionId: `review:${run.runId}`, kind: 'decision', status: 'review', code: 'ready_for_review', since: run.latestEvidence?.at ?? snapshot.meta.observedAt, affectedTaskIds: tasks.map((t) => t.taskId), owner: 'You',
      title: 'Run is ready for your review',
      // Budget-stopped work never reads as done: this run did not deliver everything it planned.
      detail: undelivered ? `${cancelled.length > 0 ? `${stoppedWord} not delivered: ${why}.` : 'Some planned work was not delivered.'}${criteria ? ` ${criteria}` : ' Not every planned task is verified.'}` : (criteria ?? 'Every task is verified at the current revision. Per-criterion evidence is not connected.'),
      consequence: 'Nothing merges without you. Agents never merge.', nextAction: uncovered ? 'Accept the reduced scope before a pull request can open.' : 'Review the pull request and merge it on GitHub.',
    }));
  }

  for (const worker of Object.values(snapshot.workers)) {
    const current = effectiveWorkerHealth(worker, nowMs, livenessAsOfMs);
    const confirmed = current.health === 'unknown' && lastConfirmedMs !== null ? effectiveWorkerHealth(worker, lastConfirmedMs, lastConfirmedMs) : null;
    const reading = confirmed ?? current;
    const asOfLastConfirmed = confirmed !== null;
    const task = worker.taskId !== null ? snapshot.tasks[worker.taskId] : undefined;
    if (reading.health === 'suspected_stall' && task) {
      const silence = reading.heartbeatAgeMs !== null ? `No heartbeat from ${worker.workerId} for ${formatAge(reading.heartbeatAgeMs)}.` : `No recent heartbeat from ${worker.workerId}.`;
      items.push(make({
        id: `stall:${worker.workerId}`, kind: 'information', needsOperator: false, asOfLastConfirmed, code: 'suspected_stall', since: worker.lastHeartbeatAt ?? worker.enteredStateAt, affectedTaskIds: [task.taskId], owner: 'No one yet',
        title: `${titleOf(task)}: progress may be stalled`, detail: `${silence} It is still connected.`,
        consequence: 'Usually a long build. The task stays running and nothing has failed.', nextAction: 'No action yet. Inspect it if it stays silent.',
      }));
    }
    if ((reading.health === 'disconnected' || reading.health === 'failed') && task && !isClosedTask(task)) {
      const replaced = task.activeAttemptId !== null && task.activeAttemptId !== worker.attemptId;
      const lastSeen = worker.lastHeartbeatAt ?? worker.enteredStateAt;
      if (replaced) {
        items.push(make({
          id: `lost:${worker.workerId}`, kind: 'information', needsOperator: false, asOfLastConfirmed, code: worker.stateReason ?? 'runner_lost', since: lastSeen, affectedTaskIds: [task.taskId], owner: 'Scheduler',
          title: `${titleOf(task)}: moved off a lost runner`, detail: `Runner ${worker.workerId} stopped answering and a new attempt took over.`,
          consequence: 'The earlier attempt was interrupted, and its work is not counted as verified.', nextAction: 'No action needed. Inspect the new attempt if you want detail.',
        }));
      } else {
        items.push(make({
          id: `lost:${worker.workerId}`, kind: 'worker_lost', asOfLastConfirmed, code: reading.health === 'failed' ? (worker.stateReason ?? 'worker_failed') : 'heartbeat_lost', since: lastSeen, affectedTaskIds: affected(task), owner: 'You',
          title: `${titleOf(task)}: ${reading.health === 'failed' ? 'worker failed' : 'connection to its runner lost'}`,
          detail: `Runner ${worker.workerId} is not answering. Its state is shown as last confirmed, and nothing is assumed about the outcome.`,
          consequence: 'If it does not return, the lease expires and the attempt is interrupted. No work is reported as done.', nextAction: 'Inspect the attempt before relaunching anything.',
        }));
      }
    }
    if (worker.activity === 'waiting_resource' && task) {
      items.push(make({
        id: `capacity:${worker.workerId}`, kind: 'budget_resource', needsOperator: false, code: 'waiting_resource', since: worker.enteredStateAt, affectedTaskIds: [task.taskId], owner: 'Scheduler',
        title: `${titleOf(task)}: waiting for capacity`, detail: 'All eligible slots are in use.', consequence: 'It starts when a slot frees up.', nextAction: 'No action needed unless you want to add capacity.',
      }));
    }
  }

  const replanned = Object.values(snapshot.tasks).filter((t) => t.revision > 1 && !isClosedTask(t));
  for (const run of Object.values(snapshot.runs)) {
    if (run.planRevision < 2) continue;
    const mine = replanned.filter((t) => t.runId === run.runId);
    if (mine.length === 0) continue;
    items.push(make({
      id: `plan:${run.runId}`, kind: 'information', needsOperator: false, code: `plan_revision_${run.planRevision}`, since: mine.map((t) => t.enteredStatusAt).sort()[0]!, affectedTaskIds: mine.map((t) => t.taskId), owner: 'Scheduler',
      title: `Plan moved to revision ${run.planRevision}`, detail: `${mine.length} task${mine.length === 1 ? ' was' : 's were'} replanned at the new revision.`,
      consequence: 'Work on the earlier revision is not reused without a new verification.', nextAction: 'Review what changed in the plan.',
    }));
  }

  const rank = (k: AttentionKind): number => ATTENTION_ORDER.indexOf(k);
  return items.sort((a, b) => rank(a.kind) - rank(b.kind) || a.since.localeCompare(b.since) || a.id.localeCompare(b.id));
}
