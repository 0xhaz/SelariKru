import type { TaskView } from '@selarikru/view-protocol';

/**
 * The owner's side of a proposal, with no model in it: when a criteria proposal may be accepted, what accepting does, the server's refusals in plain
 * words, and who a proposal says it came from. Moved out of the hybrid feature (V1, T1.2b) so a later provider can reuse it.
 */

/** The statuses the server's plan route lets take a new revision. */
export const REPLANNABLE_STATUSES: readonly TaskView['status'][] = ['planned', 'ready', 'blocked', 'awaiting_approval'];

/** Why a criteria proposal cannot be accepted now. Null: it can. */
export function acceptBlocker(f: { readonly status: TaskView['status']; readonly locked: boolean; readonly canRevise: boolean; readonly live: boolean }): string | null {
  if (f.locked) return 'This proposal came from restricted data. It stays on this device, and a browser proposal does not revise a restricted task.';
  if (!f.canRevise) return 'This source cannot take a plan revision.';
  if (!REPLANNABLE_STATUSES.includes(f.status)) return `A ${f.status.replace(/_/g, ' ')} task cannot take a new revision. Accept criteria when it is planned, ready, blocked or awaiting approval.`;
  if (!f.live) return 'Accepting is off until the connection is live.';
  return null;
}

const REPLAN_CONSEQUENCE = 'Accepting makes a new revision of this task through the replan path, with these criteria. The task goes back to planned, pending approvals for it are withdrawn, an open handover for it closes, and its cost cap may be set again.';

/** What a replan does, and the confirmation it needs when it would withdraw an approval or close a handover. */
export function replanConfirm(f: { readonly pendingApproval: boolean; readonly openHandover: boolean }): { readonly consequence: string; readonly confirm: { readonly title: string; readonly consequence: string; readonly keepLabel: string } | null } {
  if (!f.pendingApproval && !f.openHandover) return { consequence: REPLAN_CONSEQUENCE, confirm: null };
  const lost = [f.pendingApproval ? 'its pending approval is withdrawn' : null, f.openHandover ? 'its open handover closes' : null].filter(Boolean).join(' and ');
  return { consequence: REPLAN_CONSEQUENCE, confirm: { title: 'Replan this task with these criteria?', consequence: `The task goes back to planned, ${lost}, and its cost cap may be set again. This cannot be undone.`, keepLabel: 'Keep the current criteria' } };
}

const REVISION_REFUSALS: Readonly<Record<string, string>> = {
  stale_revision: 'The plan changed since this was read, so nothing was recorded. Draft the criteria again.',
  task_not_replannable: 'This task cannot take a new revision in its current state, so nothing was recorded.',
  proposal_from_restricted_context: 'These criteria came from a call whose context held restricted data, so they stay on this device. Nothing was recorded.',
  proposal_from_restricted_call: 'These criteria came from a call that read restricted data, so they stay on this device. Nothing was recorded.',
  criterion_unknown: 'A criterion in the proposal is not one this task has, so nothing was recorded.',
  // The plan route's own checks. None of these changes on a retry: the plan, the run's settings or the policy has to change first.
  plan_invalid: 'The revised plan did not pass the plan checks, so the revision was not recorded.',
  path_not_allowed: 'This task\'s paths are no longer all approved for the run, so the revision was not recorded. Give the paths back under Bounded autonomy first.',
  criteria_not_covered: 'The revised plan would leave a required criterion with no task, so the revision was not recorded.',
  roles_not_covered: 'The revised plan would leave a role this project needs with no task, so the revision was not recorded.',
  plan_over_run_budget: 'This run has no budget left for the revised task, so the revision was not recorded.',
  policy_denied: 'Policy does not allow planning here, so the revision was not recorded.',
};
/** A refused revision in words, by the code that leads its message. The fallback promises nothing about a retry. */
export const revisionRefusal = (message: string): string => REVISION_REFUSALS[/^([a-z_]+):/.exec(message)?.[1] ?? ''] ?? 'The revision was not recorded.';

const REFUSALS: Readonly<Record<string, string>> = {
  secret_in_input: 'The input looks like it holds a secret, such as a key or a token, so it was not sent to any model.',
  secret_excluded_from_model_context: 'This step would read secret data, so it was not run on any model.',
  no_allowed_requirement_ids: 'This task has no acceptance criteria to cite, so this step cannot run.',
  missing_policy: 'No data policy is loaded for this call, so nothing was sent.',
  no_sources: 'This call named nothing to read, so nothing was sent.',
  unclassified_source: 'Part of the input has no data label, so nothing was sent.',
  context_bundle_unreadable: 'The task\'s project context could not be read, so nothing was sent.',
  context_bundle_task_mismatch: 'The project context was for another task, so nothing was sent.',
  context_unavailable: 'The task\'s context could not be read from the server, so nothing was sent.',
  task_spec_unreadable: 'This task\'s spec could not be read, so nothing was given to the agent.',
  no_change: 'There is no change for this task that can be read here, so there is nothing to review or describe.',
  no_failed_check: 'This task has no failed check to explain.',
  diff_unreadable: 'The change could not be read as a diff, so it was not reviewed.',
  diff_too_large: 'The change is too large to review in one call.',
  review_unsafe_path: 'The change touches a path this task may not change, so it was not reviewed.',
  check_output_too_large: 'The check output is too large to explain in one call. Nothing was cut.',
  delimiter_collision: 'The input could not be fenced safely, so nothing was sent.',
};

/** A refusal code in plain words. Unknown codes still read as a sentence; the code itself is shown apart from it, never as the message. */
export const refusalText = (code: string | null): string => (code === null ? 'The call was stopped.' : REFUSALS[code] ?? 'The call was stopped before it ran.');

/** Who suggested a proposal, shown until it is accepted. It names no model or provider, and demo output says no model ran. */
export function proposalAttribution(simulated = false): string {
  // Demo output came from no model, so it never names one (H7 fix I3).
  return simulated ? 'Simulated in the demo; no model ran' : 'Suggested by an AI agent';
}

/** A person accepts every proposal: the line every AI proposal carries until then. */
export const PERSON_ACCEPTS = 'A person accepts every proposal. Until then it changes nothing and is not verified.';
