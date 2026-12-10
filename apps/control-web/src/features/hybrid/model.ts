import {
  DEFAULT_NANO_INPUT_BUDGET_CHARS, RESTRICTED_APPLY_REFUSAL, ROUTE_POLICY_LABELS, effectiveRoutePolicy, isCloudCapable, routeLockFor, suggestRoute,
  type RoutePolicyMode, type RoutePolicySource, type RouteRecord, type RouteStepKind,
} from '@selarikru/domain';
import type { Tone } from '@selarikru/ui';
import type { AuthorizedViewCommand, ProposalAcceptReceipt, SettingView, TaskRouteView, TaskView } from '@selarikru/view-protocol';
import { SETTINGS_OFF, settingStatus, type FieldStatus } from '../settings/model.ts';
import { refusalText } from '../owner/model.ts';

// Moved to features/owner (T1.2b); re-exported here until the hybrid feature is removed.
export {
  PERSON_ACCEPTS, PATCH_ACCEPT_CONSEQUENCE, REPLANNABLE_STATUSES, acceptBlocker, acceptRoundFor, patchAcceptBlocker, patchAcceptRefusal, patchReceiptText, proposalAttribution, refusalText,
  replanConfirm, revisionRefusal,
} from '../owner/model.ts';

/**
 * Where a task's AI runs (H4, plan.md §4.2), in words. Everything comes from the server's route view, read from the snapshot for display only: the adapter reads the
 * route fresh before every call. The suggestion is computed here, in the browser, because only the browser knows whether it is offline or out of cloud budget.
 * Inference only: where a worker's sandbox runs is a separate axis with its own labels.
 */

export const RUNS_ON: readonly { readonly mode: RoutePolicyMode; readonly label: string; readonly description: string }[] = [
  { mode: 'ONLY_ON_DEVICE', label: ROUTE_POLICY_LABELS.ONLY_ON_DEVICE, description: 'Gemini Nano on this device. Never the cloud; it waits if the device model is not ready.' },
  { mode: 'PREFER_ON_DEVICE', label: ROUTE_POLICY_LABELS.PREFER_ON_DEVICE, description: 'This device first. Falls back to the cloud only when the device model is not ready and the data may go there.' },
  { mode: 'ONLY_IN_CLOUD', label: ROUTE_POLICY_LABELS.ONLY_IN_CLOUD, description: 'Gemini in the cloud. Never this device.' },
  { mode: 'PREFER_IN_CLOUD', label: ROUTE_POLICY_LABELS.PREFER_IN_CLOUD, description: 'The cloud first. Falls back to this device if the cloud call fails.' },
];

export const LOCK_TITLE = 'Restricted data stays on this device';

const SOURCE: Readonly<Record<RoutePolicySource, string>> = {
  run: 'Run default', task: 'Set on this task', call: 'This call only', lock: 'Locked by restricted data', unset: 'Not set: choose one',
};
export const sourceLabel = (source: RoutePolicySource): string => SOURCE[source];

export const modeLabel = (mode: RoutePolicyMode | null): string => (mode === null ? 'Not set' : ROUTE_POLICY_LABELS[mode]);

/** What the browser alone knows. `cloudBudgetAvailable` null: not known, so that rule does not apply. */
export interface BrowserInputs {
  readonly online: boolean;
  readonly cloudBudgetAvailable: boolean | null;
  readonly nanoBudgetChars: number;
}
export const DEFAULT_BROWSER: BrowserInputs = { online: true, cloudBudgetAvailable: null, nanoBudgetChars: DEFAULT_NANO_INPUT_BUDGET_CHARS };

export interface Chip {
  readonly label: string;
  readonly tone: Tone;
  readonly detail: string | null;
}

/** Why a call fell back: from what the record says, never guessed beyond it. */
export function fallbackReason(r: RouteRecord): string {
  if (r.observedSource === 'IN_CLOUD') {
    return r.requestModeMismatch && r.requestedMode === 'ONLY_IN_CLOUD'
      ? 'The input was too large for the device model, so it was sent to the cloud, which this route allows.'
      : 'The device model was not ready, so the cloud answered, which this route allows.';
  }
  return 'The cloud call did not answer, so this device did, which this route allows.';
}

/** A record whose answer did not follow its route (conformance `violation`, or the adapter's `route_violation`). */
export const isRouteViolation = (r: RouteRecord): boolean => r.conformance === 'violation' || r.status === 'route_violation';

/** A route violation in plain words (H7 fix I2). Never described as a fallback, and never as something the route allows. */
export function violationText(r: RouteRecord): string {
  const gone = r.status === 'route_violation' ? ' It was discarded.' : ' It does not count as following this task\'s route.';
  if (r.observedSource === 'IN_CLOUD' && r.effectiveMode === 'ONLY_ON_DEVICE') return `A cloud answer came back for a device-only task.${gone}`;
  if (r.observedSource === 'ON_DEVICE' && r.effectiveMode === 'ONLY_IN_CLOUD') return `A device answer came back for a cloud-only task.${gone}`;
  return `The call was not sent the way this task's route says.${gone}`;
}

/** The last observed source, as reported by the browser and untrusted. An unknown source stays unknown; a violation is said as one. */
export function observedChip(r: RouteRecord | null): Chip {
  if (!r) return { label: 'No AI call yet', tone: 'neutral', detail: null };
  if (r.status === 'blocked' || r.status === 'error') return { label: 'Stopped before running', tone: 'warning', detail: r.blockedReason ? refusalText(r.blockedReason) : 'The call did not run.' };
  if (isRouteViolation(r)) return { label: 'Route violation', tone: 'danger', detail: violationText(r) };
  if (r.observedSource === 'UNKNOWN') return { label: 'Unknown', tone: 'warning', detail: 'Where the last call ran was not shown, so it is not counted as either.' };
  if (r.fellBack === true) return { label: r.observedSource === 'IN_CLOUD' ? 'Fell back to cloud' : 'Fell back to this device', tone: 'warning', detail: fallbackReason(r) };
  return r.observedSource === 'ON_DEVICE'
    ? { label: 'Ran on this device', tone: 'success', detail: null }
    : { label: 'Ran in the cloud', tone: 'active', detail: null };
}

const lockOf = (route: TaskRouteView) => (route.lock ? routeLockFor([route.lock.label]) : null);

/** The suggestion for one step, with the browser's own inputs: the data rule first, then offline, the cloud budget, then size. Shown, never applied. */
export function suggestionFor(route: TaskRouteView, stepKind: RouteStepKind, inputChars: number | null, browser: BrowserInputs) {
  const s = suggestRoute(
    { label: route.lock?.label ?? 'internal', stepKind, inputChars },
    { nanoBudgetChars: browser.nanoBudgetChars, offline: !browser.online, cloudBudgetAvailable: browser.cloudBudgetAvailable },
  );
  return { mode: s.mode, label: ROUTE_POLICY_LABELS[s.mode], reason: s.reason, rule: s.rule };
}

type SaveIntent = Omit<Extract<AuthorizedViewCommand, { command: 'setting.set' }>, 'idempotencyKey'>;

/** An owner write of the task override, at the revision on screen. Null clears it: the run default applies again. */
export const routeIntent = (projectId: string, taskId: string, route: TaskRouteView, value: RoutePolicyMode | null): SaveIntent =>
  ({ command: 'setting.set', expectedRevision: route.overrideRevision, args: { projectId, key: taskId, change: { scope: 'task', field: 'route_override', value } } });

export interface RunsOnOption {
  readonly mode: RoutePolicyMode;
  readonly label: string;
  readonly description: string;
  readonly checked: boolean;
  readonly disabledReason: string | null;
}

export interface RunsOnModel {
  readonly taskId: string;
  readonly current: { readonly mode: RoutePolicyMode | null; readonly label: string };
  readonly source: string;
  readonly lock: { readonly title: string; readonly reason: string } | null;
  readonly options: readonly RunsOnOption[];
  readonly clear: { readonly label: string; readonly checked: boolean; readonly disabledReason: string | null };
  readonly suggestion: ReturnType<typeof suggestionFor>;
  readonly observed: Chip;
  /** The saved override between desired and in force. Null: nothing saved on this task. */
  readonly status: FieldStatus | null;
}

const LOCKED_OPTION = 'Restricted data stays on this device, so a route that can use the cloud is not offered.';

export function runsOnModel(input: {
  readonly projectId: string;
  readonly task: TaskView;
  readonly route: TaskRouteView;
  readonly setting: SettingView | undefined;
  readonly live: boolean;
  readonly browser: BrowserInputs;
  readonly inputChars: number | null;
  readonly stepKind?: RouteStepKind;
}): RunsOnModel {
  const { route, live } = input;
  const off = live ? null : SETTINGS_OFF;
  return {
    taskId: input.task.taskId,
    current: { mode: route.effective, label: modeLabel(route.effective) },
    source: sourceLabel(route.source),
    lock: route.lock ? { title: LOCK_TITLE, reason: route.lock.reason } : null,
    options: RUNS_ON.map((o) => ({
      ...o,
      checked: route.override === o.mode,
      disabledReason: off ?? (route.lock && isCloudCapable(o.mode) ? LOCKED_OPTION : null),
    })),
    clear: { label: `Run default (${modeLabel(route.runDefault)})`, checked: route.override === null, disabledReason: off },
    suggestion: suggestionFor(route, input.stepKind ?? 'patch', input.inputChars, input.browser),
    observed: observedChip(route.lastObserved),
    status: settingStatus(input.setting),
  };
}

/**
 * The one mapping from a route to where a call runs: the effective mode (this call's override, else the task's, else the run default, after the lock), where it is
 * meant to run first, and which context bundle it may read (`cloud` for any cloud-capable mode). The step control, the runner and the office all use it.
 */
export interface EffectiveStep {
  readonly mode: RoutePolicyMode | null;
  readonly source: RoutePolicySource;
  readonly locked: boolean;
  readonly place: 'device' | 'cloud' | null;
  readonly destination: 'local' | 'cloud';
}
export function effectiveStep(route: Pick<TaskRouteView, 'override' | 'runDefault' | 'lock'>, callOverride: RoutePolicyMode | null): EffectiveStep {
  const lock = route.lock ? routeLockFor([route.lock.label]) : null;
  const e = effectiveRoutePolicy({ call: callOverride, task: route.override, run: route.runDefault, lock });
  return {
    mode: e.mode, source: e.source, locked: lock !== null,
    place: e.mode === null ? null : e.mode === 'ONLY_ON_DEVICE' || e.mode === 'PREFER_ON_DEVICE' ? 'device' : 'cloud',
    destination: e.mode !== null && isCloudCapable(e.mode) ? 'cloud' : 'local',
  };
}

export interface StepRoute {
  readonly mode: RoutePolicyMode | null;
  readonly label: string;
  readonly source: string;
  readonly locked: boolean;
  /** Where the call is meant to run first. Null: no route, so it cannot run. */
  readonly place: 'device' | 'cloud' | null;
  /** The one-call override on offer. Never under the lock, and never before a route exists. */
  readonly override: { readonly mode: RoutePolicyMode; readonly label: string } | null;
  /** Nothing is chosen for the task or the run: the run default comes first. */
  readonly needsDefault: boolean;
}

/** The route one AI step will use, with this call's override if any, after the lock. The adapter reads the route again before the call; this is what is shown. */
export function stepRoute(route: TaskRouteView, callOverride: RoutePolicyMode | null): StepRoute {
  const e = effectiveStep(route, callOverride);
  // The offer is relative to the route without this call's override, so choosing it and then un-choosing it is the same control.
  const base = effectiveStep(route, null);
  const override = base.locked || base.place === null ? null : base.place === 'cloud'
    ? { mode: 'ONLY_ON_DEVICE' as const, label: 'Use this device for this call' }
    : { mode: 'ONLY_IN_CLOUD' as const, label: 'Use cloud for this call' };
  return { mode: e.mode, label: modeLabel(e.mode), source: sourceLabel(e.source), locked: e.locked, place: e.place, override, needsDefault: base.mode === null };
}

/** The worker card's line: the task's effective route and, in words, where its last call ran. */
export const workerRouteText = (route: TaskRouteView): string =>
  `AI: ${modeLabel(route.effective)}${route.lock ? ' (locked)' : ''} · ${observedChip(route.lastObserved).label}`;



/** Why the patch agent read no files, or null. */
export const filesNoteText = (note: 'restricted' | 'no_checkout' | null | undefined): string | null =>
  note === 'no_checkout' ? 'This runner has no copy of the project; the proposal can only add new files.'
    : note === 'restricted' ? 'This task\'s files stay on this device, so the proposal can only add new files.' : null;

/** Says when Propose change asked the agent again. */
export const reaskNote = (reasked: number | undefined): string | null =>
  !reasked ? null : `The first diff did not apply to the files, so the agent was asked ${reasked === 1 ? 'once more' : `${reasked} more times`} with what was wrong. This is its ${reasked === 1 ? 'second' : 'last'} answer.`;


export const AGENT_ACTIONS: readonly { readonly kind: Exclude<RouteStepKind, 'brief' | 'plan' | 'pmAnswer' | 'pmResearch' | 'pmPlan' | 'pmDelegate' | 'pmBrief' | 'pmVerify' | 'pmVerifyNoWeb'>; readonly label: string; readonly what: string }[] = [
  { kind: 'criteria', label: 'Draft criteria', what: 'Rewords this task\'s acceptance criteria so each can be tested.' },
  { kind: 'breakdown', label: 'Break down', what: 'Splits this task into ordered steps.' },
  { kind: 'patch', label: 'Propose change', what: 'Proposes a change as a diff, inside the task\'s allowed paths.' },
  { kind: 'review', label: 'Review change', what: 'Reviews this task\'s change against its criteria.' },
  { kind: 'triage', label: 'Explain failure', what: 'Explains the latest failed check and suggests one next step.' },
  { kind: 'prDescription', label: 'Write PR description', what: 'Writes the pull request title and body from the change summary.' },
];
export type AgentActionKind = (typeof AGENT_ACTIONS)[number]['kind'];

/** Why an action is not offered now. Null: it is. */
export function actionAvailability(kind: AgentActionKind, facts: { readonly hasChange: boolean; readonly failedCheck: boolean }): string | null {
  if ((kind === 'review' || kind === 'prDescription') && !facts.hasChange) return 'There is no change for this task that the browser can read yet.';
  if (kind === 'triage' && !facts.failedCheck) return 'This task has no failed check to explain.';
  return null;
}


export const STATUS_TEXT: Readonly<Record<string, string>> = {
  ok: 'Passed its checks',
  invalid: 'The answer did not pass its checks, so it is not shown as a proposal.',
  blocked: 'Stopped before running',
  route_violation: 'Thrown away: it ran somewhere this route does not allow',
  unverified_source: 'Thrown away: where it ran could not be confirmed',
  error: 'The model call failed. Nothing was kept.',
};


const OMISSION_WORDS: Readonly<Record<string, string>> = {
  restricted_for_destination: 'restricted', too_large: 'too large', revoked: 'revoked', stale: 'out of date', out_of_scope: 'outside the task\'s scope',
  accepted_source_revoked: 'source revoked', not_a_claim: 'not a claim',
};

/** What the AI did not see (H7): the count of omissions with their reasons, and restricted files as a count of their own. Null when nothing was left out. */
export function omissionText(omissions: readonly { readonly kind: string; readonly id?: string; readonly reason: string }[]): string | null {
  if (omissions.length === 0) return null;
  const by = new Map<string, number>();
  for (const o of omissions) { const w = OMISSION_WORDS[o.reason] ?? 'withheld'; by.set(w, (by.get(w) ?? 0) + 1); }
  const reasons = [...by].map(([w, n]) => `${n} ${w}`).join(', ');
  const files = omissions.filter((o) => o.kind === 'file' && o.reason === 'restricted_for_destination').length;
  const fileLine = files > 0 ? ` Left out: ${files} restricted file${files === 1 ? '' : 's'}.` : '';
  return `Left out of what the AI saw: ${omissions.length} item${omissions.length === 1 ? '' : 's'} (${reasons}).${fileLine}`;
}
