import type { ProposalOperation } from '@selarikru/domain';

/**
 * V1: the Assistant's own proposal types, re-homed from the removed browser inference package and trimmed to what the demo-only form and the review and handoff
 * screens read. No route, source, model or timing field: no model runs in the browser.
 */
export type ProposalStatus = 'ok' | 'invalid' | 'error';

/** A draft, untrusted until a person accepts it. `data` is checked by the proposal checks (`validateProposal`) before anything shows it. */
export interface AssistantProposal {
  readonly trust: 'untrusted_proposal';
  readonly status: ProposalStatus;
  readonly operation: ProposalOperation;
  readonly data: unknown;
  readonly requestId: string;
  readonly allowedRequirementIds: readonly string[];
}

export type ApiResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly status: number; readonly code: string; readonly message: string; readonly details?: unknown };

/** A TaskSpec candidate as the server built it. Passed back verbatim to plan-revisions. */
export type ReviewedTask = { readonly taskId: string; readonly title: string; readonly requirementIds: readonly string[] } & Readonly<Record<string, unknown>>;

export interface ReviewIssue {
  readonly kind: string;
  readonly path: string;
  readonly message: string;
}

export interface ReviewResponse {
  readonly expectedRevision: number;
  readonly tasks: readonly ReviewedTask[];
  readonly needsReview: boolean;
  readonly droppedFields: readonly string[];
  readonly issues: readonly ReviewIssue[];
}

export interface PlanRevisionResponse {
  readonly planRevision: number;
  readonly taskIds: readonly string[];
}

/** Calls the authenticated owner makes. The implementation attaches the owner token. */
export interface AssistantApi {
  reviewProposal(a: {
    runId: string;
    envelope: { operation: string; status: string; data: unknown };
    acknowledgedIssuePaths?: readonly string[];
  }): Promise<ApiResult<ReviewResponse>>;
  createPlanRevision(a: { runId: string; expectedRevision: number; idempotencyKey: string; tasks: readonly ReviewedTask[] }): Promise<ApiResult<PlanRevisionResponse>>;
}
