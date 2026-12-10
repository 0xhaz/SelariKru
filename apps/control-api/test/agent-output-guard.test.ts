import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sha256Hex } from '@selarikru/domain';
import { schema } from '@selarikru/persistence';
import { sql } from 'drizzle-orm';
import { pruneAgentContexts } from '../src/agent-output-guard.ts';
import { PROJECT, RUN, TENANT, get, makeHarness, post, resetDb, seedTask, setupTestDb, specFor, type Harness, type TestDb } from './helpers.ts';

/**
 * The server's guard on browser agent output and the context retention, kept from the apply tests when the apply path went (T1.4b). The guard is judged through the
 * paths that still use it (an agent criteria revision). T1.4c removes it with route records and client reports (ruling R4), and these tests with it.
 */

let t: TestDb;
let h: Harness;

beforeAll(async () => { t = await setupTestDb(); });
afterAll(async () => { await h?.app.close(); await t.close(); });
beforeEach(async () => {
  await resetDb(t.db);
  await h?.app.close();
  h = makeHarness(t);
});

const BASE = 'e'.repeat(40);
const OUTPUT = 'criteria output\n';
let rid = 0;
/** The browser's route record of a call, and the context the server served it (internal unless said otherwise), as the context read records it. */
const routeRecord = async (requestId: string, over: Record<string, unknown> = {}, served: string | null = 'internal', taskId = 't1', context: { destination?: string; revision?: number } = {}) => {
  if (served !== null) await t.db.insert(schema.agentContexts).values({ tenantId: TENANT, projectId: PROJECT, contextId: `ctx_${requestId}`, taskId, revision: context.revision ?? 1, destination: context.destination ?? 'local', contentLabel: served, servedAt: new Date() });
  await t.db.insert(schema.clientReports).values({
    tenantId: TENANT, projectId: PROJECT, reportId: `rpt_${(rid += 1)}`, subjectKind: 'task', subjectId: taskId, kind: 'route', trust: 'untrusted',
    payload: { requestId, taskRevision: 1, effectiveMode: 'ONLY_ON_DEVICE', stepKind: 'criteria', status: 'ok', outputSha256: sha256Hex(OUTPUT), contextId: `ctx_${requestId}`, ...over }, reportedBy: 'owner_uid_1',
  });
};
const criteriaSpec = (text: string) => specFor('t1', { baseSha: BASE, allowedPaths: ['src'], criteria: [{ id: 'R1', text }], requirementIds: ['R1'] });
/** An agent criteria revision of t1, from the call this route record names. */
const revise = (routeRecordId: string, taskId = 't1') =>
  post(h.app, `/v1/runs/${RUN}/plan-revisions`, { expectedRevision: 0, idempotencyKey: `k-${routeRecordId}`, tasks: [{ ...criteriaSpec('y'), revision: 2 }], agentProposal: { taskId, routeRecordId } });

describe('output from a call that read restricted context is refused by the server (backstop)', () => {
  beforeEach(async () => { await seedTask(t.db, criteriaSpec('x')); });

  it('an agent criteria revision is refused when the served context was restricted, or was never recorded, even when the client reports locked: false', async () => {
    await routeRecord('req_c', { locked: false }, 'restricted');
    const restricted = await revise('req_c');
    expect([restricted.status, restricted.body.error.code, restricted.body.error.details.reason]).toEqual([409, 'proposal_from_restricted_context', 'restricted_context']);
    await routeRecord('req_d', { locked: false }, null);
    expect((await revise('req_d')).body.error.details.reason).toBe('context_not_recorded');
  });

  it('a call that ran locked is refused', async () => {
    await routeRecord('req_l', { locked: true });
    expect((await revise('req_l')).body.error.code).toBe('proposal_from_restricted_call');
  });
});

describe('a restricted sibling\'s project-wide plan claim, through the real API', () => {
  it('the internal task\'s device context records restricted content; its claims carry their labels; a tampered unlocked call is refused', async () => {
    await seedTask(t.db, criteriaSpec('x'));
    await t.db.execute(sql`UPDATE runs SET setup_snapshot = ${JSON.stringify({ blueprintVersion: 1, execution: 'local', inference: 'ONLY_ON_DEVICE', agentBudgetUsd: 10, repository: null, defaultBranch: null, baseSha: null })}::jsonb WHERE run_id = ${RUN}`);
    // A restricted sibling in the same plan: the Brain snapshots the plan into project-wide plan sources, one per task, each with its task's label.
    await seedTask(t.db, specFor('t2', { title: 'SECRET merger codename Falcon', baseSha: BASE, allowedPaths: ['src'], classification: 'restricted' }));
    await t.db.execute(sql`UPDATE runs SET plan_revision = 1 WHERE run_id = ${RUN}`);
    expect((await get(h.app, `/v1/projects/${PROJECT}/brain`)).status).toBe(200);
    const ctx = await get(h.app, `/v1/projects/${PROJECT}/tasks/t1/context?destination=local&contextId=ctx_sib`);
    expect(ctx.status).toBe(200);
    expect(ctx.body.task.classification).toBe('internal');
    expect(ctx.body.bundle.claims.find((c: { key: string }) => c.key === 'task:t2')).toMatchObject({ classification: 'restricted' });
    expect(ctx.body.bundle.contentLabel).toBe('restricted');
    expect((await t.db.execute(sql`SELECT content_label FROM agent_contexts WHERE context_id = 'ctx_sib'`))[0]!['content_label']).toBe('restricted');
    // A client that says its call was not locked, and names that context.
    await t.db.insert(schema.clientReports).values({ tenantId: TENANT, projectId: PROJECT, reportId: 'rpt_sib', subjectKind: 'task', subjectId: 't1', kind: 'route', trust: 'untrusted', payload: { requestId: 'req_sib', stepKind: 'criteria', status: 'ok', locked: false, contextId: 'ctx_sib' }, reportedBy: 'owner_uid_1' });
    expect((await revise('req_sib')).body.error.code).toBe('proposal_from_restricted_context');
    // The cloud context of the same task leaves the restricted claim out and is internal.
    await t.db.execute(sql`UPDATE runs SET setup_snapshot = ${JSON.stringify({ blueprintVersion: 1, execution: 'local', inference: 'PREFER_ON_DEVICE', agentBudgetUsd: 10, repository: null, defaultBranch: null, baseSha: null })}::jsonb WHERE run_id = ${RUN}`);
    const cloud = await get(h.app, `/v1/projects/${PROJECT}/tasks/t1/context?destination=cloud&contextId=ctx_cloud`);
    expect(cloud.body.bundle.claims.map((c: { key: string }) => c.key)).not.toContain('task:t2');
    expect(JSON.stringify(cloud.body.bundle)).not.toContain('Falcon');
    expect((await t.db.execute(sql`SELECT content_label FROM agent_contexts WHERE context_id = 'ctx_cloud'`))[0]!['content_label']).toBe('internal');
  });
});

describe('the context record cannot be laundered (m1)', () => {
  beforeEach(async () => { await seedTask(t.db, criteriaSpec('x')); });
  const ctxUrl = (id: string, destination: string) => `/v1/projects/${PROJECT}/tasks/t1/context?destination=${destination}&contextId=${id}`;
  const setRoute = (inference: string) => t.db.execute(sql`UPDATE runs SET setup_snapshot = ${JSON.stringify({ blueprintVersion: 1, execution: 'local', inference, agentBudgetUsd: 10, repository: null, defaultBranch: null, baseSha: null })}::jsonb WHERE run_id = ${RUN}`);

  it('a context id read again for another destination is refused, and a repeat keeps the stronger label', async () => {
    await setRoute('PREFER_ON_DEVICE');
    expect((await get(h.app, ctxUrl('ctx_a', 'local'))).status).toBe(200);
    const again = await get(h.app, ctxUrl('ctx_a', 'cloud'));
    expect([again.status, again.body.error.code]).toEqual([409, 'context_id_reused']);
    await t.db.execute(sql`UPDATE agent_contexts SET content_label = 'restricted' WHERE context_id = 'ctx_a'`);
    expect((await get(h.app, ctxUrl('ctx_a', 'local'))).status).toBe(200);
    expect((await t.db.execute(sql`SELECT content_label FROM agent_contexts WHERE context_id = 'ctx_a'`))[0]!['content_label']).toBe('restricted');
  });

  it('the context read serves no change: the apply path that produced one is gone', async () => {
    await setRoute('PREFER_ON_DEVICE');
    const ctx = await get(h.app, ctxUrl('ctx_b', 'local'));
    expect([ctx.status, ctx.body.change]).toEqual([200, null]);
    const size = await get(h.app, `/v1/projects/${PROJECT}/tasks/t1/context-size?destination=local`);
    expect([size.status, size.body.hasChange]).toEqual([200, false]);
  });

  it('a clean cloud context cannot back a device-only call', async () => {
    await routeRecord('req_1', {}, 'internal', 't1', { destination: 'cloud' });
    expect((await revise('req_1')).body.error.details.reason).toBe('context_destination_mismatch');
  });

  it('a context served for another revision is refused', async () => {
    await routeRecord('req_1', {}, 'internal', 't1', { revision: 2 });
    expect((await revise('req_1')).body.error.details.reason).toBe('context_revision_mismatch');
  });

  it('one context id backs one call: a second record naming it is refused when reported, and refused when used', async () => {
    await routeRecord('req_1');
    await t.db.insert(schema.clientReports).values({ tenantId: TENANT, projectId: PROJECT, reportId: 'rpt_dup', subjectKind: 'task', subjectId: 't1', kind: 'route', trust: 'untrusted', payload: { requestId: 'req_other', taskRevision: 1, effectiveMode: 'ONLY_ON_DEVICE', stepKind: 'criteria', status: 'ok', contextId: 'ctx_req_1' }, reportedBy: 'owner_uid_1' });
    expect((await revise('req_1')).body.error.details.reason).toBe('context_reused');
    const report = { kind: 'route', requestId: 'req_third', stepKind: 'criteria', callOverride: null, requestedMode: 'ONLY_ON_DEVICE', observedSource: 'ON_DEVICE', status: 'ok', model: { cloudModel: 'gemini-2.5-flash-lite', sdkVersion: '12.5.0' }, timing: { totalMs: 5, firstOutputMs: null }, validation: 'passed', blockedReason: null, contextId: 'ctx_req_1' };
    const reported = await post(h.app, '/v1/tasks/t1/client-reports', report);
    expect([reported.status, reported.body.error.code]).toEqual([409, 'context_id_reused']);
  });
});

describe('agent sources name the right task (m2)', () => {
  it('agent criteria must be for the task being revised', async () => {
    await seedTask(t.db, criteriaSpec('x'));
    await seedTask(t.db, specFor('t2', { baseSha: BASE, allowedPaths: ['src'] }));
    await routeRecord('req_c', {}, 'internal', 't2');
    const res = await revise('req_c', 't2');
    expect([res.status, res.body.error.code, res.body.error.details.reason]).toEqual([400, 'invalid_request', 'agent_proposal_task_mismatch']);
  });
});

describe('agent context retention (m3)', () => {
  it('prunes contexts older than 7 days', async () => {
    await seedTask(t.db, specFor('t1', { baseSha: BASE, allowedPaths: ['src'] }));
    const old = new Date(h.clock.now().getTime() - 8 * 86_400_000);
    for (const [id, at] of [['ctx_old', old], ['ctx_new', h.clock.now()]] as const) {
      await t.db.insert(schema.agentContexts).values({ tenantId: TENANT, projectId: PROJECT, contextId: id, taskId: 't1', revision: 1, destination: 'local', contentLabel: 'internal', servedAt: at });
    }
    expect(await pruneAgentContexts({ db: t.db, tenantId: TENANT, now: h.clock.now })).toBe(1);
    expect((await t.db.execute(sql`SELECT context_id FROM agent_contexts ORDER BY context_id`)).map((r) => r['context_id'])).toEqual(['ctx_new']);
  });
});
