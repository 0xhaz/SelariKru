import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';
import { createDb, migrate, MIGRATIONS_DIR, type Db } from '../src/index.ts';
import { TEST_DATABASE_URL } from './helpers.ts';

/**
 * T1.5: a v1 database (migrated to 0042, holding the hybrid layer's rows) upgrades through 0043. The dropped tables go, the removed run settings go with
 * their CHECK values, and the v1 history that stays (attempts, events, the stored `inference` JSON) is untouched.
 */
const NAME = 't_mig_0043';
const DROPPED = ['task_settings', 'client_reports', 'accepted_proposals', 'agent_contexts', 'ai_checkpoints'];
const T = '2026-11-09T01:00:00Z';

let admin: postgres.Sql;
let db: Db;
let close: () => Promise<void>;
let before: string;

/** The v1 rows the brief lists, written as v1 wrote them, at 0042. */
async function seedV1(d: Db) {
  await d.execute(sql`INSERT INTO projects (tenant_id, project_id, repository, default_branch, classification) VALUES ('t', 'p', 'acme/app', 'main', 'internal')`);
  await d.execute(sql`INSERT INTO runs (tenant_id, project_id, run_id, lifecycle, setup_snapshot) VALUES ('t', 'p', 'r', 'running',
    ${JSON.stringify({ blueprintVersion: 1, execution: 'local', inference: 'ONLY_ON_DEVICE', agentBudgetUsd: 25, repository: 'acme/app', defaultBranch: 'main', baseSha: null })}::jsonb)`);
  await d.execute(sql`INSERT INTO project_onboardings (tenant_id, project_id, name, name_key, state, execution, created_by) VALUES ('t', 'p', 'App', 'app', 'activated',
    ${JSON.stringify({ execution: 'local', inference: 'PREFER_ON_DEVICE' })}::jsonb, 'owner')`);
  await d.execute(sql`INSERT INTO task_revisions (tenant_id, project_id, run_id, task_id, revision, board_id, spec) VALUES ('t', 'p', 'r', 't1', 1, 'b1', '{}'::jsonb)`);
  await d.execute(sql`INSERT INTO task_status (tenant_id, project_id, task_id, current_revision, status) VALUES ('t', 'p', 't1', 1, 'failed')`);

  const setting = (field: string, value: unknown) => d.execute(sql`INSERT INTO run_settings (tenant_id, project_id, run_id, field, desired, desired_revision, effective, effective_revision, enforcer, updated_by, updated_at)
    VALUES ('t', 'p', 'r', ${field}, ${JSON.stringify(value)}::jsonb, 1, ${JSON.stringify(value)}::jsonb, 1, 'server', 'owner', ${T})`);
  await setting('route_policy', 'PREFER_IN_CLOUD');
  await setting('web_research', true);
  await setting('budget_limit_usd', 25);

  await d.execute(sql`INSERT INTO task_settings (tenant_id, project_id, task_id, run_id, field, desired, desired_revision, effective, effective_revision, enforcer, updated_by, updated_at)
    VALUES ('t', 'p', 't1', 'r', 'route_override', '"ONLY_ON_DEVICE"'::jsonb, 1, '"ONLY_ON_DEVICE"'::jsonb, 1, 'server', 'owner', ${T})`);
  await d.execute(sql`INSERT INTO client_reports (tenant_id, project_id, report_id, subject_kind, subject_id, kind, payload, reported_by) VALUES
    ('t', 'p', 'cr_route', 'task', 't1', 'route', '{"requestId":"req_1","route":"on_device"}'::jsonb, 'owner'),
    ('t', 'p', 'cr_inf', 'task', 't1', 'inference', '{"mode":"ONLY_ON_DEVICE","observedSource":"on_device"}'::jsonb, 'owner')`);
  await d.execute(sql`INSERT INTO accepted_proposals (tenant_id, project_id, proposal_id, task_id, revision, run_id, base_sha, route_record_id, digest, file_count, results, diff, state, attempt_id, accepted_by, accepted_at, updated_at)
    VALUES ('t', 'p', 'req_1', 't1', 1, 'r', ${'c'.repeat(40)}, 'req_1', ${'a'.repeat(64)}, 1, '[{"path":"a.ts","sha256":null,"content":null}]'::jsonb, 'diff', 'failed', 'a1', 'owner', ${T}, ${T})`);
  await d.execute(sql`INSERT INTO agent_contexts (tenant_id, project_id, context_id, task_id, revision, destination, content_label, served_at) VALUES ('t', 'p', 'ctx_1', 't1', 1, 'local', 'internal', ${T})`);
  await d.execute(sql`INSERT INTO ai_checkpoints (tenant_id, project_id, checkpoint_id, owner_uid, task_id, status, body, created_at, updated_at)
    VALUES ('t', 'p', 'ck_1', 'owner', 't1', 'waiting', '{"locked":false,"labels":["internal"]}'::jsonb, ${T}, ${T})`);

  // The v1 apply attempt and its history.
  await d.execute(sql`INSERT INTO attempts (tenant_id, project_id, attempt_id, task_id, revision, attempt_number, runner, model_route, model_provider, model_id, assignment_source, outcome, exit_reason, started_at, ended_at)
    VALUES ('t', 'p', 'a1', 't1', 1, 1, 'runner_a', 'none', 'selarikru', 'apply-proposal', 'proposal', 'failed', 'apply_failed', ${T}, ${T})`);
  const event = (seq: number, type: string, attemptId: string | null, actorKind: string, payload: unknown) => d.execute(sql`INSERT INTO events
    (tenant_id, project_id, sequence, schema_version, event_id, run_id, task_id, attempt_id, type, aggregate_revision, actor_kind, actor_id, occurred_at, received_at, trace_id, payload)
    VALUES ('t', 'p', ${seq}, 1, ${`evt_${seq}`}, 'r', 't1', ${attemptId}, ${type}, ${seq}, ${actorKind}, 'x', ${T}, ${T}, 'trace', ${JSON.stringify(payload)}::jsonb)`);
  await event(1, 'proposal.accepted', null, 'human', { proposalId: 'req_1', routeRecordId: 'req_1', baseSha: 'c'.repeat(40), digest: 'a'.repeat(64), fileCount: 1 });
  await event(2, 'attempt.started', 'a1', 'scheduler', { fence: 1, attemptNumber: 1, runnerId: 'runner_a', location: 'local', modelRoute: 'none', assignment: { provider: 'selarikru', model: 'apply-proposal', source: 'proposal' } });
  await event(3, 'inference.reported', null, 'human', { mode: 'ONLY_ON_DEVICE', observedSource: 'on_device' });
}

const tableExists = async (name: string) => (await db.execute(sql`SELECT to_regclass(${`${NAME}.${name}`}) AS r`))[0]!['r'] !== null;

beforeAll(async () => {
  admin = postgres(TEST_DATABASE_URL, { max: 1, onnotice: () => {} });
  await admin.unsafe(`DROP SCHEMA IF EXISTS ${NAME} CASCADE`);
  await admin.unsafe(`CREATE SCHEMA ${NAME}`);
  ({ db, close } = createDb(TEST_DATABASE_URL, { max: 2, searchPath: NAME }));
  before = mkdtempSync(join(tmpdir(), 'mig-'));
  for (const f of readdirSync(MIGRATIONS_DIR).filter((n) => n.endsWith('.sql') && n < '0043')) copyFileSync(join(MIGRATIONS_DIR, f), join(before, f));
});

afterAll(async () => {
  await close();
  await admin.unsafe(`DROP SCHEMA ${NAME} CASCADE`);
  await admin.end();
  rmSync(before, { recursive: true, force: true });
});

describe('migration 0043: a v1 database upgrades', () => {
  it('drops the hybrid tables and the removed run settings, and keeps the v1 history', async () => {
    const upTo42 = await migrate(db, before);
    expect(upTo42.at(-1)).toMatch(/^0042_/);
    await seedV1(db);
    for (const name of DROPPED) expect(await tableExists(name), name).toBe(true);

    expect(await migrate(db)).toEqual(['0043_drop_hybrid_layer.sql']);

    for (const name of DROPPED) expect(await tableExists(name), name).toBe(false);
    for (const kept of ['task_delegations', 'checkpoints', 'run_settings', 'attempts', 'events']) expect(await tableExists(kept), kept).toBe(true);
    // Indexes go with their tables.
    expect((await db.execute(sql`SELECT count(*)::int AS n FROM pg_indexes WHERE schemaname = ${NAME} AND indexname IN ('client_reports_route_lookup', 'accepted_proposals_one_waiting', 'ai_checkpoints_owner_idx')`))[0]!['n']).toBe(0);

    expect((await db.execute(sql`SELECT field FROM run_settings ORDER BY field`)).map((r) => r['field'])).toEqual(['budget_limit_usd']);
    const insert = (field: string) => db.execute(sql`INSERT INTO run_settings (tenant_id, project_id, run_id, field, desired, desired_revision, enforcer, updated_by, updated_at)
      VALUES ('t', 'p', 'r', ${field}, 'true'::jsonb, 1, 'server', 'owner', ${T})`);
    for (const removed of ['route_policy', 'web_research']) {
      await expect(insert(removed)).rejects.toSatisfy((e: { cause?: { code?: string; constraint_name?: string } }) => e.cause?.code === '23514' && e.cause.constraint_name === 'run_settings_field');
    }
    // Every value the CHECK kept is still accepted (budget_limit_usd is the seeded row that stayed).
    for (const kept of ['paused', 'allowed_paths', 'cloud_eligible', 'auto_delegate', 'pm_display_name']) await insert(kept);
    expect((await db.execute(sql`SELECT field FROM run_settings ORDER BY field`)).map((r) => r['field'])).toEqual(['allowed_paths', 'auto_delegate', 'budget_limit_usd', 'cloud_eligible', 'paused', 'pm_display_name']);

    const [attempt] = await db.execute(sql`SELECT model_route, model_provider, model_id, assignment_source, outcome FROM attempts WHERE attempt_id = 'a1'`);
    expect(attempt).toEqual({ model_route: 'none', model_provider: 'selarikru', model_id: 'apply-proposal', assignment_source: 'proposal', outcome: 'failed' });
    expect((await db.execute(sql`SELECT sequence::int AS s, type, attempt_id FROM events ORDER BY sequence`)).map((r) => [r['s'], r['type'], r['attempt_id']])).toEqual([
      [1, 'proposal.accepted', null], [2, 'attempt.started', 'a1'], [3, 'inference.reported', null],
    ]);
    // The stored `inference` JSON is data, not DDL: it stays for the domain schemas to read (R6).
    expect((await db.execute(sql`SELECT setup_snapshot ->> 'inference' AS i FROM runs`))[0]!['i']).toBe('ONLY_ON_DEVICE');
    expect((await db.execute(sql`SELECT execution ->> 'inference' AS i FROM project_onboardings`))[0]!['i']).toBe('PREFER_ON_DEVICE');
  });
});

describe('migration 0043 files', () => {
  it('the journal and snapshot carry 0043, and the snapshot has no dropped table or removed CHECK value', () => {
    const meta = join(MIGRATIONS_DIR, 'meta');
    const journal = JSON.parse(readFileSync(join(meta, '_journal.json'), 'utf8')) as { entries: { idx: number; tag: string }[] };
    expect(journal.entries.at(-1)).toMatchObject({ idx: 43, tag: '0043_drop_hybrid_layer' });
    const snap = JSON.parse(readFileSync(join(meta, '0043_snapshot.json'), 'utf8')) as { tables: Record<string, { checkConstraints: Record<string, { value: string }> }> };
    for (const name of DROPPED) expect(snap.tables).not.toHaveProperty(`public.${name}`);
    const check = snap.tables['public.run_settings']!.checkConstraints['run_settings_field']!.value;
    expect(check).not.toMatch(/route_policy|web_research/);
    expect(check).toMatch(/auto_delegate/);
  });
});
