import type { DelegationReceipt, EngineeringDataSource, OwnerDelegationRequest } from '@selarikru/view-protocol';

/** The data source's owner commands: no model call in any of them. Each is absent when the source cannot do it. */
export type OwnerSource = Pick<EngineeringDataSource, 'assign'>;

/**
 * The owner's commands for one project (moved out of the hybrid feature's task agents, T1.2b). Each sends what the owner chose to the server, which judges it; a
 * null command means the source cannot do it. v2 (T1.4c, ruling R4) removed the agent-sourced ones (an agent's criteria, the Project Manager's delegation and plan,
 * and the input sizing they read); they return in V4 bound to an agent-step attempt id.
 */
export interface OwnerCommands {
  /** H11 fix round 1 (I3): the owner's own assignment, from Action items. */
  readonly assign: ((runId: string, request: OwnerDelegationRequest) => Promise<DelegationReceipt>) | null;
}

export function createOwnerCommands(projectId: string, source: OwnerSource): OwnerCommands {
  return {
    assign: source.assign ? (runId, request) => source.assign!(projectId, runId, request) : null,
  };
}
