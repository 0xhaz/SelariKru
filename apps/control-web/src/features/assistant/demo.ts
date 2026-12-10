import type { ProposalOperation } from '@selarikru/domain';
import type { AssistantProposal } from './types.ts';

/** Canned output for the Demo data mode. No model runs; the result is never evidence. */
export function demoData(op: ProposalOperation, ids: readonly string[]): unknown {
  if (op === 'draftTaskPlan') {
    return { tasks: ids.map((id) => ({ title: `Demo task for ${id}`, description: `Demo description for ${id}.`, requirementIds: [id], role: 'backend' })) };
  }
  const criteria = ids.map((id) => ({ requirementId: id, text: `Demo criterion for ${id}.` }));
  return op === 'draftBrief' ? { summary: 'Demo summary. Not produced by a model.', acceptanceCriteria: criteria } : { acceptanceCriteria: criteria };
}

export function demoProposal(op: ProposalOperation, ids: readonly string[]): AssistantProposal {
  return { trust: 'untrusted_proposal', status: 'ok', operation: op, data: demoData(op, ids), requestId: 'demo', allowedRequirementIds: [...ids] };
}
