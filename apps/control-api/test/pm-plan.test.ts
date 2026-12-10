import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { schema } from '@selarikru/persistence';
import { sql } from 'drizzle-orm';
import { derivePmPlanSpecs } from '../src/pm-plan.ts';
import { AppError } from '../src/errors.ts';
import { API_POLICY, PROJECT, RUN, TENANT, makeHarness, post, resetDb, seedTask, setupTestDb, specFor, type Harness, type TestDb } from './helpers.ts';

/**
 * H11 fix round 2 (I4): a Project Manager plan on a run that already has tasks. A task that names `revises` becomes the next revision of that task, with the PM's paths,
 * criteria and dependencies; one without becomes a new task; T-key dependencies map to the final ids. Each revised task is judged by its restricted-label lock.
 *
 * v2 (T1.4c, ruling R4): no endpoint serves this any more. The browser `pmPlan` call it was bound to (its route record, `agentProposal`) is gone, so the derivation is
 * tested on its own here, and the endpoints are tested to refuse the agent-sourced fields. V4 binds it again to an agent-step attempt id.
 */
const SETTINGS = {
  boardId: 'b1', role: 'backend', baseSha: 'abc', allowedPaths: ['apps'], classification: 'internal', policyVersion: 'v1', execution: 'eligible_any', inferencePolicyId: 'p1',
  limits: { maxAttempts: 3, timeoutSeconds: 1800, maxCostUsd: 1 }, allowedRequirementIds: ['FB-01', 'FB-02'], forbiddenMandatoryScope: [],
  rolePaths: { backend: ['apps/api'], frontend: ['apps/web'] }, requirementText: { 'FB-01': 'Posting works.', 'FB-02': 'The list shows posts.' },
};
let t: TestDb;
let h: Harness;
beforeAll(async () => { t = await setupTestDb(); });
afterAll(async () => { await h?.app.close(); await t.close(); });
beforeEach(async () => {
  await resetDb(t.db);
  await h?.app.close();
  h = makeHarness(t, {}, API_POLICY, { planConfig: (pid: string) => (pid === PROJECT ? (SETTINGS as never) : undefined) });
  await t.db.update(schema.runs).set({ planRevision: 2 });
  await seedTask(t.db, specFor('t_back', { role: 'backend', allowedPaths: ['apps/api'], requirementIds: ['FB-01'] }), 'planned');
  await seedTask(t.db, specFor('t_front', { role: 'frontend', allowedPaths: ['apps/web'], requirementIds: ['FB-02'] }), 'planned');
  await seedTask(t.db, specFor('t_secret', { role: 'docs', allowedPaths: ['apps/docs'], classification: 'restricted' }), 'planned');
});

const task = (over: Record<string, unknown>) => ({ key: 'T1', title: 'Posting API', description: 'Store a post.', role: 'backend', requirementIds: ['FB-01'], paths: ['apps/api/posts'], dependsOn: [], ...over });
const derive = (plan: unknown, idSeed = 'seed_1') => derivePmPlanSpecs(t.db, { tenantId: TENANT, projectId: PROJECT, runId: RUN, idSeed, plan, settings: SETTINGS as never });
/** The refusal's reason (a `pm_plan_refused` or plan review error), or its code. */
const refusal = async (tasks: unknown[]): Promise<unknown> => {
  try {
    await derive({ tasks });
  } catch (e) {
    if (e instanceof AppError) return (e.details as { reason?: unknown } | undefined)?.reason ?? e.code;
    throw e;
  }
  return 'accepted';
};

describe('deriving a Project Manager plan\'s task specs (H11 fix round 2, I4)', () => {
  it('revises the named tasks with the PM\'s paths and dependencies, adds the new one, and derives the same ids from the same seed', async () => {
    const plan = { tasks: [
      task({ key: 'T1', revises: 't_back' }),
      task({ key: 'T2', title: 'List screen', role: 'frontend', requirementIds: ['FB-02'], paths: ['apps/web/list'], dependsOn: ['T1'], revises: 't_front' }),
      task({ key: 'T3', title: 'Docs', role: 'docs', requirementIds: ['FB-01'], paths: ['apps/docs'], dependsOn: ['T1', 'T2'] }),
    ] };
    const tasks = await derive(plan);
    expect(tasks.map((x) => [x.taskId, x.revision, x.role])).toEqual([['t_back', 2, 'backend'], ['t_front', 2, 'frontend'], [expect.stringMatching(/-3$/), 1, 'docs']]);
    expect(tasks[0]!.allowedPaths).toEqual(['apps/api/posts']);
    expect(tasks[1]!.dependencies).toEqual([{ taskId: 't_back', revision: 2, condition: 'artifact_verified' }]);
    expect(tasks[2]!.dependencies.map((d) => d.taskId)).toEqual(['t_back', 't_front']);
    expect((await derive(plan)).map((x) => x.taskId)).toEqual(tasks.map((x) => x.taskId));
    expect((await derive(plan, 'seed_2'))[2]!.taskId).not.toBe(tasks[2]!.taskId);
  });

  it('refuses a revises id that is unknown, locked, named twice, or changes the task\'s role, and a path outside its role\'s paths', async () => {
    expect(await refusal([task({ revises: 'nope' })])).toBe('revises_unknown');
    expect(await refusal([task({ revises: 't_secret' })])).toBe('revises_locked');
    expect(await refusal([task({ revises: 't_back' }), task({ key: 'T2', revises: 't_back' })])).toBe('revises_duplicate');
    expect(await refusal([task({ revises: 't_back', role: 'frontend', paths: ['apps/web'] })])).toBe('revises_role_changed');
    expect(await refusal([task({ revises: 't_back', paths: ['apps/web/x'] })])).toBe('path_outside_role');
  });

  it('N2 (fix round 3): revises_locked follows the restricted-label lock: a Brain-restricted task, a task downstream of a restricted one, and a restricted project', async () => {
    await t.db.insert(schema.brainSources).values({
      tenantId: TENANT, projectId: PROJECT, sourceId: 'note:t_back', revision: 1, kind: 'note', title: 'n', standing: 'accepted', classification: 'restricted', allowedUse: ['local'],
      provenance: { origin: 'owner', ref: 'x', recordedBy: 'u' }, taskId: 't_back', sections: [], contentSha256: 'a'.repeat(64), seq: 1, recordedAt: new Date(),
    });
    expect(await refusal([task({ revises: 't_back' })])).toBe('revises_locked');
    await seedTask(t.db, specFor('t_down', { role: 'frontend', allowedPaths: ['apps/web'], dependencies: [{ taskId: 't_secret', revision: 1, condition: 'artifact_verified' }] }), 'planned');
    expect(await refusal([task({ revises: 't_down', role: 'frontend', paths: ['apps/web'] })])).toBe('revises_locked');
    await t.db.execute(sql`UPDATE projects SET classification = 'restricted' WHERE project_id = ${PROJECT}`);
    expect(await refusal([task({ revises: 't_front', role: 'frontend', paths: ['apps/web'] })])).toBe('revises_locked');
  });

  it('N3 (fix round 3): paths are normalised first: .. segments, absolute and empty paths are refused', async () => {
    for (const p of ['apps/api/../../infra/deploy', '/etc/passwd', '', 'apps/api/./../web']) expect(await refusal([task({ revises: 't_back', paths: [p] })]), p).toBe('path_invalid');
  });

  it('a new task\'s role must be one of the project\'s roles', async () => {
    expect(await refusal([task({ role: 'designer', paths: ['apps/api'] })])).toBe('role_unknown');
  });

  it('H13: an architecture section is allowed up to its bound, and only the tasks are mapped', async () => {
    const tasks = [task({ revises: 't_back' })];
    expect((await derive({ tasks, architecture: 'A posting API (P1) and a list screen (P2).' })).map((x) => x.taskId)).toEqual(['t_back']);
    await expect(derive({ tasks, architecture: 'a'.repeat(2001) })).rejects.toBeInstanceOf(AppError);
  });
});

describe('ruling R4: the plan endpoints take owner-authored input only (T1.4c)', () => {
  it('plan-revisions refuses `agentProposal` and `pmPlan` by schema validation and writes nothing; the owner\'s own tasks still go through', async () => {
    const owner = { expectedRevision: 2, tasks: [specFor('t_back', { role: 'backend', allowedPaths: ['apps/api'], requirementIds: ['FB-01'], revision: 2 })] };
    for (const extra of [{ agentProposal: { taskId: 't_back', routeRecordId: 'req_plan', stepKind: 'pmPlan' }, pmPlan: { tasks: [task({ revises: 't_back' })] } }, { agentProposal: { taskId: 't_back', routeRecordId: 'req_crit' } }, { pmPlan: { tasks: [] } }]) {
      const r = await post(h.app, `/v1/runs/${RUN}/plan-revisions`, { ...owner, idempotencyKey: `k-${Math.random()}`, ...extra });
      expect(r.status, JSON.stringify(extra)).toBe(400);
      expect(r.body.error.code).toBe('invalid_request');
    }
    const [before] = await t.db.execute(sql`SELECT plan_revision FROM runs`);
    expect(before!['plan_revision']).toBe(2);
    const ok = await post(h.app, `/v1/runs/${RUN}/plan-revisions`, { ...owner, idempotencyKey: 'k-owner' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.planRevision).toBe(3);
  });

  it('proposals/review refuses `agentProposal` by schema validation, and a `pmPlan` envelope is not reviewed', async () => {
    const tasks = [task({ revises: 't_back' })];
    const named = await post(h.app, `/v1/runs/${RUN}/proposals/review`, { envelope: { operation: 'pmPlan', status: 'ok', data: { tasks } }, agentProposal: { taskId: 't_back', routeRecordId: 'req_plan' } });
    expect(named.status).toBe(400);
    expect(named.body.error.code).toBe('invalid_request');
    const bare = await post(h.app, `/v1/runs/${RUN}/proposals/review`, { envelope: { operation: 'pmPlan', status: 'ok', data: { tasks } } });
    expect(bare.status).toBe(422);
    expect(bare.body.error).toMatchObject({ code: 'proposal_not_acceptable', details: { reason: 'pm_plan_not_supported' } });
  });
});
