import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { schema } from '@selarikru/persistence';
import { sql } from 'drizzle-orm';
import { PROJECT, RUN, TENANT, TEST_RUNNER_REPORT, get, makeHarness, post, resetDb, seedTask, setupTestDb, specFor, type Harness, type TestDb } from './helpers.ts';

/**
 * H11: delegation applies only what the accepted plan covers. v2 (T1.4c, ruling R4): only the owner's own assignment is served; the Project Manager's agent-sourced
 * delegation (a browser `pmDelegate` call bound to its route record) is gone, and returns in V4 bound to an agent-step attempt id.
 */
let t: TestDb;
let h: Harness;
beforeAll(async () => { t = await setupTestDb(); });
afterAll(async () => { await h?.app.close(); await t.close(); });
beforeEach(async () => {
  await resetDb(t.db);
  await t.db.execute(sql`DELETE FROM runners`);
  await h?.app.close();
  h = makeHarness(t);
  await t.db.update(schema.runs).set({ planRevision: 2 });
  await seedTask(t.db, specFor('t1', { role: 'backend' }));
  await t.db.insert(schema.runners).values({ tenantId: TENANT, runnerId: 'w_back', location: 'local', tokenHash: 'hash-w_back', harnessReport: TEST_RUNNER_REPORT as never, createdAt: new Date(), lastSeenAt: new Date(), lastPolledAt: new Date() });
  await t.db.insert(schema.runnerSettings).values({ tenantId: TENANT, runnerId: 'w_back', field: 'role', desired: 'backend' as never, desiredRevision: 1, effective: 'backend' as never, effectiveRevision: 1, enforcer: 'server', updatedBy: 'o', updatedAt: new Date(), eventProjectId: PROJECT, eventRunId: RUN });
});

const owner = (body: unknown) => post(h.app, `/v1/projects/${PROJECT}/runs/${RUN}/delegations/owner`, body);

describe('POST delegations (H11)', () => {
  it('ruling R4: the agent-sourced delegation is gone, and the owner route refuses its fields (a route record, a subject task) by schema validation', async () => {
    const agent = { planRevision: 2, subjectTaskId: 't1', routeRecordId: 'req_pm', assignments: [{ taskId: 't1', workerId: 'w_back' }] };
    expect((await post(h.app, `/v1/projects/${PROJECT}/runs/${RUN}/delegations`, agent)).status).toBe(404);
    for (const extra of [{ routeRecordId: 'req_pm' }, { subjectTaskId: 't1' }, { subjectTaskId: 't1', routeRecordId: 'req_pm' }]) {
      const r = await owner({ planRevision: 2, assignments: [{ taskId: 't1', workerId: 'w_back' }], ...extra });
      expect(r.status, JSON.stringify(extra)).toBe(400);
      expect(r.body.error.code).toBe('invalid_request');
    }
    expect(await t.db.execute(sql`SELECT 1 FROM events WHERE type = 'task.delegated'`)).toHaveLength(0);
    // The owner's own assignment still applies, and the snapshot shows it as the owner's.
    expect((await owner({ planRevision: 2, assignments: [{ taskId: 't1', workerId: 'w_back' }] })).body).toMatchObject({ applied: [{ taskId: 't1', workerId: 'w_back' }], refused: [] });
    const snap = (await get(h.app, `/v1/projects/${PROJECT}/snapshot`)).body;
    expect(snap.tasks.find((x: { taskId: string }) => x.taskId === 't1').delegation).toMatchObject({ workerId: 'w_back', planRevision: 2, actor: 'human' });
  });

  it('I2: a worker with no role setting takes the role of its most recent claimed task; one with neither is refused as worker_role_unset', async () => {
    await seedTask(t.db, specFor('t0', { role: 'backend' }), 'merged');
    for (const id of ['w_hist', 'w_new']) await t.db.insert(schema.runners).values({ tenantId: TENANT, runnerId: id, location: 'local', tokenHash: `hash-${id}`, harnessReport: TEST_RUNNER_REPORT as never, createdAt: new Date(), lastSeenAt: new Date(), lastPolledAt: new Date() });
    await t.db.insert(schema.attempts).values({ tenantId: TENANT, projectId: PROJECT, attemptId: 'att_hist', taskId: 't0', revision: 1, attemptNumber: 1, runner: 'w_hist', outcome: 'succeeded', startedAt: new Date('2026-11-08T06:00:00Z'), endedAt: new Date('2026-11-08T06:05:00Z'), detail: {} });
    const assignments = [{ taskId: 't1', workerId: 'w_hist' }];
    expect((await owner({ planRevision: 2, assignments })).body.applied).toEqual(assignments);
    const res = await post(h.app, `/v1/projects/${PROJECT}/runs/${RUN}/delegations/owner`, { planRevision: 2, assignments: [{ taskId: 't1', workerId: 'w_new' }] });
    expect(res.body.refused[0]).toMatchObject({ reason: 'worker_role_unset' });
  });

  it('I3: the owner assigns through the same rule, recorded as the owner, even with auto-delegate off', async () => {
    await t.db.insert(schema.runSettings).values({ tenantId: TENANT, projectId: PROJECT, runId: RUN, field: 'auto_delegate', desired: false as never, desiredRevision: 1, effective: false as never, effectiveRevision: 1, enforcer: 'server', updatedBy: 'o', updatedAt: new Date() });
    expect((await owner({ planRevision: 2, assignments: [{ taskId: 't1', workerId: 'w_back', allowedPaths: ['/'] }] })).body.refused[0].reason).toBe('outside_plan_field');
    const res = await owner({ planRevision: 2, assignments: [{ taskId: 't1', workerId: 'w_back' }] });
    expect(res.status).toBe(200);
    expect(res.body.applied).toEqual([{ taskId: 't1', workerId: 'w_back' }]);
    const [ev] = await t.db.execute(sql`SELECT actor_kind FROM events WHERE type = 'task.delegated'`);
    expect((ev as { actor_kind: string }).actor_kind).toBe('human');
  });
});
