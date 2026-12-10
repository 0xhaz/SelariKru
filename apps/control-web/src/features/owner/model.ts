import { RESTRICTED_APPLY_REFUSAL } from '@selarikru/domain';
import type { ProposalAcceptReceipt, TaskView } from '@selarikru/view-protocol';

/**
 * The owner's side of a proposal, with no model in it: when a criteria or patch proposal may be accepted, what accepting does, the server's refusals in plain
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

/** Why "Accept and apply" is off for a patch proposal (H5), or null. Restricted first: a locked result never leaves this device. */
export function patchAcceptBlocker(f: { readonly status: TaskView['status']; readonly locked: boolean; readonly canAccept: boolean; readonly live: boolean; readonly recorded: boolean; readonly checked: boolean }): string | null {
  if (f.locked) return `${RESTRICTED_APPLY_REFUSAL}. This proposal stays here and is not sent.`;
  if (!f.canAccept) return 'This source cannot apply a change.';
  if (!f.checked) return 'This proposal has no checked file contents to apply.';
  if (!f.recorded) return 'Where this call ran was not recorded, so the proposal cannot be accepted. Propose the change again.';
  if (!['planned', 'ready'].includes(f.status)) return `A ${f.status.replace(/_/g, ' ')} task is not waiting to start, so a change cannot be applied to it now.`;
  if (!f.live) return 'Accepting is off until the connection is live.';
  return null;
}

/** What accepting a patch does. */
export const PATCH_ACCEPT_CONSEQUENCE = 'The server checks the change again. Then the runner applies these exact file contents in a clean sandbox, with no model, and builds, tests and verifies the result. Nothing merges.';

const PATCH_ACCEPT_REFUSALS: Readonly<Record<string, string>> = {
  proposal_restricted: `${RESTRICTED_APPLY_REFUSAL}. Nothing was sent.`,
  proposal_from_restricted_call: `This change came from a call that read restricted data. ${RESTRICTED_APPLY_REFUSAL}.`,
  proposal_from_restricted_context: `This change came from a call whose context held restricted data. ${RESTRICTED_APPLY_REFUSAL}.`,
  route_record_missing: 'The server has no record of where this call ran, so the proposal was not accepted. Propose the change again.',
  task_not_applicable: 'The task is not waiting to start, so the change was not accepted.',
  stale_revision: 'The task has a newer revision. Propose the change again against it.',
  proposal_already_accepted: 'This proposal was already accepted and has not failed, so it is not queued again.',
  too_many_file_requests: 'Too many file reads are waiting. Try again in a moment.',
  proposal_not_acceptable: 'This result cannot be accepted.',
};
const PROPOSAL_CHECK_TEXT: Readonly<Record<string, string>> = {
  base_mismatch: 'it was made against another base commit than the task\'s',
  hash_mismatch: 'a file\'s contents do not match their hash',
  path_outside_allowed: 'it changes a file outside the task\'s allowed paths',
  path_reserved: 'it changes a reserved path',
  path_secret: 'it changes a credentials file',
  path_invalid: 'a path is not a plain file path',
  result_too_large: 'it is larger than a change may be',
  secret_content: 'a file holds something shaped like a secret',
  diff_results_mismatch: 'its diff and its file contents disagree',
  diff_unreadable: 'its diff could not be read',
};

/** A refused accept in plain words. The fallback does not promise a retry will work. */
export function patchAcceptRefusal(message: string): string {
  const code = /^([a-z_]+):/.exec(message)?.[1] ?? '';
  if (code === 'proposal_refused') {
    const check = /([a-z_]+)\s*$/.exec(message)?.[1] ?? '';
    return `The server refused the change: ${PROPOSAL_CHECK_TEXT[check] ?? 'it did not pass the server\'s checks'}. Nothing was applied.`;
  }
  return PATCH_ACCEPT_REFUSALS[code] ?? 'The change was not accepted.';
}

const APPLY_FAILURE_TEXT: Readonly<Record<string, string>> = {
  tests_failed: 'tests failed', build_failed: 'the build failed', proposal_base_mismatch: 'the task\'s base no longer gives these contents', proposal_invalid: 'the proposal did not pass the runner\'s checks',
  proposal_changes_mismatch: 'the build changed an accepted file', proposal_apply_failed: 'the files could not be written safely',
  verification_failed: 'it applied, but did not pass verification',
};

/** Where an accepted proposal is now, in words, and whether to offer accepting it again. A failed apply says why. */
export function patchReceiptText(r: ProposalAcceptReceipt): { readonly text: string; readonly again: boolean } {
  const files = `${r.fileCount} file${r.fileCount === 1 ? '' : 's'}`;
  switch (r.state) {
    case 'failed': {
      const raw = r.lastFailure ?? '';
      const code = /^(?:infrastructure:)?([a-z_]+)/.exec(raw)?.[1] ?? '';
      const detail = raw.includes(': ') ? raw.slice(raw.indexOf(': ') + 2) : '';
      const why = APPLY_FAILURE_TEXT[code] ? `${APPLY_FAILURE_TEXT[code]}${detail ? ` (${detail})` : ''}` : (raw.replace(/_/g, ' ') || 'the runner did not finish');
      return { text: `The last apply failed: ${why}. Accept again to retry.`, again: true };
    }
    case 'superseded': return { text: 'Another accepted change replaced this one before it was applied. Accept again to apply this one instead.', again: true };
    case 'applying': return { text: 'The runner is applying it now.', again: false };
    case 'applied': return { text: 'Applied by the runner. Verification judges the result.', again: false };
    case 'accepted': return {
      text: r.simulated
        ? `Accepted in the demo: ${files}. The demo has no runner, so nothing is applied. Demo data, not evidence.`
        : `${r.round > 1 ? `Accepted again (round ${r.round})` : 'Accepted'}: ${files}. The task waits for the runner, which applies them with no model, then builds, tests and verifies the result.`,
      again: false,
    };
  }
}

/**
 * The round an accept sends, from the proposal as the server last said it is (null: never accepted). Accepting again after a failed apply, a replacement or a failed
 * verification is the next round; otherwise the current one, whose key reads the proposal as it is now. Kept on the server, so a remounted card sends the right one.
 */
export const acceptRoundFor = (r: ProposalAcceptReceipt | null): number => (r === null ? 1 : r.state === 'failed' || r.state === 'superseded' ? r.round + 1 : r.round);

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
  route_locked_restricted: 'This task reads restricted data, so a browser proposal does not revise it. Nothing was recorded.',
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
