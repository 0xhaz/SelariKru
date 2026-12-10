import { refusalText } from '../owner/model.ts';

/** Plain words for what the Project Manager's calls and assignments can be refused with (H11). */
const REFUSAL: Readonly<Record<string, string>> = {
  auto_delegate_off: 'Auto-delegation is off in Settings › Workflow, so this waits for you.',
  plan_revision_not_accepted: 'It is not for the accepted plan revision in force.',
  task_not_in_plan: 'That task is not in the accepted plan.',
  worker_unknown: 'No such worker.',
  worker_disabled: 'That worker is disabled.',
  role_not_in_task: 'That worker\'s role is not the task\'s role.',
  task_not_delegable: 'That task is already running or done.',
  retry_limit_reached: 'That task has no attempt left.',
  duplicate_task: 'The task was named twice.',
  outside_plan_field: 'It named something the accepted plan does not cover (a path, a budget or a role).',
  delegation_output_mismatch: 'These are not the assignments the Project Manager\'s call produced, so they are not applied.',
  plan_revision_changed: 'The plan changed since the Project Manager proposed this. Ask it again.',
  route_record_used: 'This proposal was already used once. Ask the Project Manager again.',
  proposal_from_restricted_call: 'This came from a call that read restricted data, so it stays on this device and is not applied.',
  proposal_from_restricted_context: 'This came from a call whose context held restricted data, so it stays on this device and is not applied.',
};

/** A refusal in plain words. `name` is the worker's label, for the refusals that need one. */
export function pmRefusal(code: string, name?: string): string {
  if (code === 'worker_role_unset') return `${name ? `Set ${name}'s` : 'Set this worker\'s'} role in Team settings first.`;
  return REFUSAL[code] ?? refusalText(code);
}
