import { describe, expect, it, vi } from 'vitest';
import { createOwnerCommands, delegationAssignments, type OwnerSource } from './commands.ts';

describe('the owner commands', () => {
  it('send each command to the source for this project, with no model call', async () => {
    const source = {
      reviseTaskCriteria: vi.fn(async () => ({}) as never),
      getTaskContextSize: vi.fn(async () => ({ hasChange: true, inputChars: 42, extra: 'x' }) as never),
      delegate: vi.fn(async () => ({}) as never),
      assign: vi.fn(async () => ({}) as never),
      acceptPmPlan: vi.fn(async () => ({}) as never),
    } satisfies OwnerSource;
    const c = createOwnerCommands('p1', source);
    await c.reviseCriteria!({ taskId: 't1' } as never);
    expect(source.reviseTaskCriteria).toHaveBeenCalledWith('p1', { taskId: 't1' });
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
    expect([c.reviseCriteria, c.delegate, c.assign, c.acceptPlan]).toEqual([null, null, null, null]);
    await expect(c.facts('t1', 'cloud')).rejects.toThrow(/cannot size/);
  });

  it('fix round 2 (M-c): the delegation POST carries no reasons', () => {
    expect(delegationAssignments([{ taskId: 't1', workerId: 'w1', why: 'x' }, { taskId: 't2', workerId: 'w2', allowedPaths: ['/'] }])).toEqual([{ taskId: 't1', workerId: 'w1' }, { taskId: 't2', workerId: 'w2', allowedPaths: ['/'] }]);
  });
});
