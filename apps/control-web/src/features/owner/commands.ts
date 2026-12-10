import type {
  CriteriaRevisionRequest, CriteriaRevisionResult, DelegationReceipt, DelegationRequest, EngineeringDataSource, OwnerDelegationRequest, PmPlanAcceptReceipt, PmPlanAcceptRequest,
} from '@selarikru/view-protocol';
import type { TaskFacts } from './facts.ts';

/** The data source's owner commands: no model call in any of them. Each is absent when the source cannot do it. */
export type OwnerSource = Pick<EngineeringDataSource, 'getTaskContextSize' | 'reviseTaskCriteria' | 'delegate' | 'assign' | 'acceptPmPlan'>;

/**
 * The owner's commands for one project (moved out of the hybrid feature's task agents, T1.2b). Each sends what the owner chose to the server, which judges it; a
 * null command means the source cannot do it.
 */
export interface OwnerCommands {
  /** Accepts criteria through the replan path. */
  readonly reviseCriteria: ((request: CriteriaRevisionRequest) => Promise<CriteriaRevisionResult>) | null;
  /** Whether the task has a change, and its input size for a destination. Counts only: no context comes into the tab. Throws when the source cannot size it. */
  facts(taskId: string, destination: 'local' | 'cloud'): Promise<TaskFacts>;
  /** H11: a delegation for the server to apply inside the accepted plan. */
  readonly delegate: ((runId: string, request: DelegationRequest) => Promise<DelegationReceipt>) | null;
  /** H11 fix round 1 (I3): the owner's own assignment, from Action items. */
  readonly assign: ((runId: string, request: OwnerDelegationRequest) => Promise<DelegationReceipt>) | null;
  /** H11 fix round 1 (I4): accepts a plan through the plan-revision path and the server's backstop. */
  readonly acceptPlan: ((runId: string, request: PmPlanAcceptRequest) => Promise<PmPlanAcceptReceipt>) | null;
}

export function createOwnerCommands(projectId: string, source: OwnerSource): OwnerCommands {
  return {
    reviseCriteria: source.reviseTaskCriteria ? (request) => source.reviseTaskCriteria!(projectId, request) : null,
    async facts(taskId, destination) {
      if (!source.getTaskContextSize) throw new Error('this source cannot size a task\'s input');
      const size = await source.getTaskContextSize(projectId, taskId, destination);
      return { hasChange: size.hasChange, inputChars: size.inputChars };
    },
    delegate: source.delegate ? (runId, request) => source.delegate!(projectId, runId, request) : null,
    assign: source.assign ? (runId, request) => source.assign!(projectId, runId, request) : null,
    acceptPlan: source.acceptPmPlan ? (runId, request) => source.acceptPmPlan!(projectId, runId, request) : null,
  };
}

/** Fix round 2 (M-c): the delegation POST carries no reasons. The prose stays in this tab. */
export function delegationAssignments(items: readonly Record<string, unknown>[]): Record<string, unknown>[] {
  return items.map((a) => Object.fromEntries(Object.entries(a).filter(([k]) => k !== 'why')));
}
