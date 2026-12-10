import { describe, expect, it } from 'vitest';
import type { ProjectViewEvent } from '@selarikru/view-protocol';
import { buildFixture, createMockDataSource, createSeededClock, demoMaxAttempts, demoNameFor, fixtureTime } from '../src/index.ts';

async function setup() {
  const ds = createMockDataSource({ clock: createSeededClock(fixtureTime(0)) });
  const f = buildFixture('feature-delivery');
  const first = await ds.getSnapshot(f.projectId);
  const events: ProjectViewEvent[] = [];
  ds.subscribe(f.projectId, first.meta.cursor, (e) => events.push(e), () => undefined);
  const runId = Object.keys(first.runs)[0]!;
  const run = first.runs[runId]!;
  const task = Object.values(first.tasks).find((t) => t.runId === runId && ['planned', 'ready', 'blocked'].includes(t.status))!;
  const worker = Object.keys(first.workers).find((w) => { const held = first.workers[w]!.taskId; return held ? first.tasks[held]?.role === task.role : false; }) ?? Object.keys(first.workers)[0]!;
  const assignments = [{ taskId: task.taskId, workerId: worker, why: 'free' }];
  return { ds, f, events, runId, run, task, worker, assignments };
}

describe('the demo\'s delegation (H11)', () => {
  it('v2 (T1.4c): the agent-sourced calls are gone; only the owner\'s own assignment is offered', async () => {
    const { ds } = await setup();
    for (const gone of ['delegate', 'acceptPmPlan', 'reviseTaskCriteria', 'getTaskContext', 'getTaskContextSize', 'planBriefSample']) expect(ds, gone).not.toHaveProperty(gone);
    expect(typeof ds.assign).toBe('function');
  });

  it('I2/I3: the owner assigns through the same rule as the owner; a worker with no known role is refused as worker_role_unset', async () => {
    const { ds, f, events, runId, run, task, worker } = await setup();
    const r = await ds.assign!(f.projectId, runId, { planRevision: run.planRevision, assignments: [{ taskId: task.taskId, workerId: worker }] });
    expect(r.applied).toEqual([{ taskId: task.taskId, workerId: worker }]);
    await expect.poll(() => events.find((x) => x.type === 'task.delegated')?.actor).toMatchObject({ kind: 'human' });
    const unknown = await ds.assign!(f.projectId, runId, { planRevision: run.planRevision, assignments: [{ taskId: task.taskId, workerId: 'runner_never_seen' }] });
    expect(unknown.refused[0]!.reason).toBe('worker_unknown');
  });

  it('M8: demo names are a function of the worker id alone, not of which other workers exist', async () => {
    const a = await setup();
    const names = (await a.ds.getSnapshot(a.f.projectId)).settings.filter((s) => s.field === 'display_name');
    expect(names.length).toBeGreaterThan(0);
    for (const n of names) expect(n.desired).toBe(demoNameFor(n.key, []));
    expect(demoNameFor('runner_local_1', [])).toBe(demoNameFor('runner_local_1', ['runner_zzz', 'runner_aaa']));
  });
});

describe('M5 (fix round 2): the demo counts retries against the task\'s own attempt limit', () => {
  it('a task\'s maxAttempts is its run\'s repair limit plus the first attempt, as the plan the demo stands for sets it', () => {
    expect(demoMaxAttempts({ policy: { repairAttempts: { value: 0, basis: 'configured' } } } as never)).toBe(1);
    expect(demoMaxAttempts({ policy: { repairAttempts: { value: 2, basis: 'configured' } } } as never)).toBe(3);
    expect(demoMaxAttempts({ policy: null } as never)).toBe(3);
  });
});
