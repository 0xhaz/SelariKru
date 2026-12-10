import { randomBytes } from 'node:crypto';
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLiveDataSource } from '@selarikru/data-source-live';
import { LEGACY_APPLY_LABEL, codingAgentLabel } from '@selarikru/domain';
import { OWNER_TOKEN, TENANT, makeHarness, specFor, type TestDb } from '@selarikru/control-api/test-helpers';
import { appendEvent, createDb, migrate, MIGRATIONS_DIR, schema, withTx, type Db } from '@selarikru/persistence';
import { TEST_DATABASE_URL } from '@selarikru/workflow/test-helpers';
import { ProjectViewSnapshotSchema, VIEW_SCHEMA_VERSION } from '@selarikru/view-protocol';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * T1.5: a v1 database, migrated to 0042 and holding the hybrid layer's rows, upgrades through 0043 and its project still loads through the real path
 * (the control API's snapshot route, read by the live data source). The v1 apply attempt stays in history under its neutral label.
 */
const NAME = `t_v1up_${randomBytes(4).toString('hex')}`;
const PROJECT = 'proj_v1';
const RUN = 'run_v1';
const T = '2026-11-09T01:00:00.000Z';

let boot: ReturnType<typeof createDb>;
let conn: ReturnType<typeof createDb>;
let before: string;

async function seedV1(db: Db) {
  await db.insert(schema.projects).values({ tenantId: TENANT, projectId: PROJECT, repository: 'acme/app', defaultBranch: 'main', classification: 'internal' });
  await db.insert(schema.runs).values({
    tenantId: TENANT, projectId: PROJECT, runId: RUN, lifecycle: 'running', budget: { limitUsd: 50 }, planRevision: 1,
    setupSnapshot: { blueprintVersion: 1, execution: 'local', inference: 'ONLY_ON_DEVICE', agentBudgetUsd: 25, repository: 'acme/app', defaultBranch: 'main', baseSha: null },
  });
  await db.insert(schema.projectOnboardings).values({ tenantId: TENANT, projectId: PROJECT, name: 'App', nameKey: 'app', state: 'activated', execution: { execution: 'local', inference: 'PREFER_ON_DEVICE' }, projectCreated: true, firstRunId: RUN, createdBy: 'owner' });
  const spec = specFor('t1', { projectId: PROJECT, runId: RUN });
  await db.insert(schema.taskRevisions).values({ tenantId: TENANT, projectId: PROJECT, runId: RUN, taskId: 't1', revision: 1, boardId: spec.boardId, spec });
  await db.insert(schema.taskStatus).values({ tenantId: TENANT, projectId: PROJECT, taskId: 't1', currentRevision: 1, status: 'failed' });

  const setting = (field: string, value: unknown) => db.execute(sql`INSERT INTO run_settings (tenant_id, project_id, run_id, field, desired, desired_revision, effective, effective_revision, enforcer, updated_by, updated_at)
    VALUES (${TENANT}, ${PROJECT}, ${RUN}, ${field}, ${JSON.stringify(value)}::jsonb, 1, ${JSON.stringify(value)}::jsonb, 1, 'server', 'owner', ${T})`);
  await setting('route_policy', 'PREFER_IN_CLOUD');
  await setting('web_research', true);
  await setting('budget_limit_usd', 50);
  await db.execute(sql`INSERT INTO task_settings (tenant_id, project_id, task_id, run_id, field, desired, desired_revision, effective, effective_revision, enforcer, updated_by, updated_at)
    VALUES (${TENANT}, ${PROJECT}, 't1', ${RUN}, 'route_override', '"ONLY_ON_DEVICE"'::jsonb, 1, '"ONLY_ON_DEVICE"'::jsonb, 1, 'server', 'owner', ${T})`);
  await db.execute(sql`INSERT INTO client_reports (tenant_id, project_id, report_id, subject_kind, subject_id, kind, payload, reported_by) VALUES
    (${TENANT}, ${PROJECT}, 'cr_route', 'task', 't1', 'route', '{"requestId":"req_1"}'::jsonb, 'owner'),
    (${TENANT}, ${PROJECT}, 'cr_inf', 'task', 't1', 'inference', '{"mode":"ONLY_ON_DEVICE","observedSource":"on_device"}'::jsonb, 'owner')`);
  await db.execute(sql`INSERT INTO accepted_proposals (tenant_id, project_id, proposal_id, task_id, revision, run_id, base_sha, route_record_id, digest, file_count, results, diff, state, attempt_id, failure_reason, accepted_by, accepted_at, updated_at)
    VALUES (${TENANT}, ${PROJECT}, 'req_1', 't1', 1, ${RUN}, ${'c'.repeat(40)}, 'req_1', ${'a'.repeat(64)}, 1, '[]'::jsonb, '', 'failed', 'a1', 'apply_failed', 'owner', ${T}, ${T})`);
  await db.execute(sql`INSERT INTO agent_contexts (tenant_id, project_id, context_id, task_id, revision, destination, content_label, served_at) VALUES (${TENANT}, ${PROJECT}, 'ctx_1', 't1', 1, 'local', 'internal', ${T})`);
  await db.execute(sql`INSERT INTO ai_checkpoints (tenant_id, project_id, checkpoint_id, owner_uid, task_id, status, body, created_at, updated_at)
    VALUES (${TENANT}, ${PROJECT}, 'ck_1', 'owner', 't1', 'waiting', '{"locked":false,"labels":["internal"]}'::jsonb, ${T}, ${T})`);

  // The v1 apply attempt (the removed no-model apply worker) and its history, written through the event append path.
  await db.insert(schema.attempts).values({
    tenantId: TENANT, projectId: PROJECT, taskId: 't1', revision: 1, attemptId: 'a1', attemptNumber: 1, runner: 'runner_a',
    modelRoute: 'none', modelProvider: 'selarikru', modelId: 'apply-proposal', assignmentSource: 'proposal', outcome: 'failed', exitReason: 'apply_failed', startedAt: new Date(T), endedAt: new Date(T),
  } as never);
  let n = 0;
  const event = (type: string, attemptId: string | null, actor: { kind: string; id: string }, payload: Record<string, unknown>) => withTx(db, (tx) => appendEvent(tx, {
    schemaVersion: 1, eventId: `evt_v1_${(n += 1)}`, projectId: PROJECT, runId: RUN, taskId: 't1', attemptId, type, sequence: 0, aggregateRevision: n, actor, occurredAt: T, receivedAt: T, causationId: null, traceId: 'trace', payload,
  } as never));
  await event('proposal.accepted', null, { kind: 'human', id: 'owner' }, { proposalId: 'req_1', routeRecordId: 'req_1', baseSha: 'c'.repeat(40), digest: 'a'.repeat(64), fileCount: 1 });
  await event('attempt.started', 'a1', { kind: 'scheduler', id: 'scheduler' }, { fence: 1, attemptNumber: 1, runnerId: 'runner_a', location: 'local', reservationId: 'res_1', amountUsd: 0, modelRoute: 'none', assignment: { provider: 'selarikru', model: 'apply-proposal', source: 'proposal' } });
  await event('inference.reported', null, { kind: 'human', id: 'owner' }, { mode: 'ONLY_ON_DEVICE', observedSource: 'on_device' });
}

beforeAll(async () => {
  boot = createDb(TEST_DATABASE_URL, { max: 1 });
  await boot.db.execute(sql.raw(`CREATE SCHEMA ${NAME}`));
  conn = createDb(TEST_DATABASE_URL, { max: 4, searchPath: NAME });
  before = mkdtempSync(join(tmpdir(), 'mig-v1-'));
  for (const f of readdirSync(MIGRATIONS_DIR).filter((x) => x.endsWith('.sql') && x < '0043')) copyFileSync(join(MIGRATIONS_DIR, f), join(before, f));
});

afterAll(async () => {
  await conn.close();
  await boot.db.execute(sql.raw(`DROP SCHEMA ${NAME} CASCADE`));
  await boot.close();
  rmSync(before, { recursive: true, force: true });
});

describe('a v1 database after migration 0043', () => {
  it('loads through the control API and the live data source as a schema v2 snapshot, with the v1 apply attempt in history under its neutral label', async () => {
    const db = conn.db;
    expect((await migrate(db, before)).at(-1)).toMatch(/^0042_/);
    await seedV1(db);
    expect(await migrate(db)).toEqual(['0043_drop_hybrid_layer.sql']);

    const t: TestDb = { db, schema: NAME, close: async () => {} };
    const h = makeHarness(t);
    const base = await h.app.listen({ port: 0, host: '127.0.0.1' });
    try {
      const source = createLiveDataSource({ baseUrl: base, getToken: async () => OWNER_TOKEN });
      const v = await source.getSnapshot(PROJECT);
      expect(v.meta.schemaVersion).toBe(VIEW_SCHEMA_VERSION);
      expect(VIEW_SCHEMA_VERSION).toBe(2);
      expect(ProjectViewSnapshotSchema.safeParse(v).success).toBe(true);

      const a = v.attempts['a1']!;
      expect(a).toMatchObject({ taskId: 't1', outcome: 'failed', assignment: { provider: 'selarikru', model: 'apply-proposal', source: 'proposal' } });
      expect(codingAgentLabel(a.assignment!, null)).toBe(LEGACY_APPLY_LABEL);
      expect(v.tasks['t1']).toMatchObject({ status: 'failed', activeAttemptId: null });
      expect(v.runs[RUN]).not.toHaveProperty('routePolicy');
      // The removed run settings are gone; the kept one is served.
      const runSettings = v.settings.filter((x) => x.scope === 'run' && x.key === RUN);
      expect(runSettings.map((x) => x.field)).toEqual(['budget_limit_usd']);
      expect(runSettings[0]).toMatchObject({ desired: 50, effective: 50 });
      expect(JSON.stringify(v.settings)).not.toMatch(/route_policy|web_research/);
    } finally {
      await h.app.close();
    }
  });
});
