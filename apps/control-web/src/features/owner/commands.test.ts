import { describe, expect, it, vi } from 'vitest';
import { createOwnerCommands, type OwnerSource } from './commands.ts';

describe('the owner commands', () => {
  it('send the owner\'s assignment to the source for this project, with no model call', async () => {
    const source = { assign: vi.fn(async () => ({}) as never) } satisfies OwnerSource;
    const c = createOwnerCommands('p1', source);
    await c.assign!('run-1', { planRevision: 1, assignments: [] });
    expect(source.assign).toHaveBeenCalledWith('p1', 'run-1', { planRevision: 1, assignments: [] });
  });

  it('a command the source cannot do is null, and the agent-sourced commands are gone (T1.4c)', () => {
    const c = createOwnerCommands('p1', {});
    expect(c.assign).toBeNull();
    for (const gone of ['reviseCriteria', 'facts', 'delegate', 'acceptPlan']) expect(c).not.toHaveProperty(gone);
  });
});
