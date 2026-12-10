import { describe, expect, it, vi } from 'vitest';
import type { AcceptedProposal } from '@selarikru/domain';
import { acceptKey, createOwnerCommands, delegationAssignments, type OwnerSource } from './commands.ts';

const proposal = { proposalId: 'req-1', taskId: 't1' } as AcceptedProposal;

describe('the owner commands', () => {
  it('send each command to the source for this project, with no model call', async () => {
    const source = {
      reviseTaskCriteria: vi.fn(async () => ({}) as never),
      acceptPatchProposal: vi.fn(async () => ({}) as never),
      getProposalState: vi.fn(async () => null),
      getTaskContextSize: vi.fn(async () => ({ hasChange: true, inputChars: 42, extra: 'x' }) as never),
      delegate: vi.fn(async () => ({}) as never),
      assign: vi.fn(async () => ({}) as never),
      acceptPmPlan: vi.fn(async () => ({}) as never),
    } satisfies OwnerSource;
    const c = createOwnerCommands('p1', source);
    await c.reviseCriteria!({ taskId: 't1' } as never);
    expect(source.reviseTaskCriteria).toHaveBeenCalledWith('p1', { taskId: 't1' });
    await c.acceptPatch!(proposal, 2);
    expect(source.acceptPatchProposal).toHaveBeenCalledWith('p1', proposal, 'accept-req-1-2');
    await c.proposalState!('t1', 'req-1');
    expect(source.getProposalState).toHaveBeenCalledWith('p1', 't1', 'req-1');
    expect(await c.facts('t1', 'local')).toEqual({ hasChange: true, inputChars: 42 });
    expect(source.getTaskContextSize).toHaveBeenCalledWith('p1', 't1', 'local');
    await c.delegate!('run-1', { planRevision: 1 } as never);
    expect(source.delegate).toHaveBeenCalledWith('p1', 'run-1', { planRevision: 1 });
    await c.assign!('run-1', { planRevision: 1, assignments: [] });
    expect(source.assign).toHaveBeenCalledWith('p1', 'run-1', { planRevision: 1, assignments: [] });
    await c.acceptPlan!('run-1', { expectedPlanRevision: 1 } as never);
    expect(source.acceptPmPlan).toHaveBeenCalledWith('p1', 'run-1', { expectedPlanRevision: 1 });
  });

  it('a command the source cannot do is null, and sizing an input it cannot size throws', async () => {
    const c = createOwnerCommands('p1', {});
    expect([c.reviseCriteria, c.acceptPatch, c.proposalState, c.delegate, c.assign, c.acceptPlan]).toEqual([null, null, null, null, null, null]);
    await expect(c.facts('t1', 'cloud')).rejects.toThrow(/cannot size/);
  });

  it('one accept round is one key: the same round reads the proposal again, the next round is a new accept', () => {
    expect(acceptKey('req-1', 1)).toBe('accept-req-1-1');
    expect(acceptKey('req-1', 2)).not.toBe(acceptKey('req-1', 1));
  });

  it('fix round 2 (M-c): the delegation POST carries no reasons', () => {
    expect(delegationAssignments([{ taskId: 't1', workerId: 'w1', why: 'x' }, { taskId: 't2', workerId: 'w2', allowedPaths: ['/'] }])).toEqual([{ taskId: 't1', workerId: 'w1' }, { taskId: 't2', workerId: 'w2', allowedPaths: ['/'] }]);
  });
});
