import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import postgres from 'postgres';
import { schema, withTx } from '@selarikru/persistence';
import { sql } from 'drizzle-orm';
import { applyVerification, createScheduler, type Scheduler } from './index.ts';
import { TEST_CATALOG,
  TEST_MODELS, TEST_DATABASE_URL, CAPS, CLOUD_POLICY, POLICY, PROJECT, RUN, TENANT, capsWith, countRows, eventTypes, makeScheduler, resetDb, runner, seedTask, setupTestDb, specFor, statusOf,
  testClock, type TestClock, type TestDb,
} from '../test/helpers.ts';

let t: TestDb;
let clock: TestClock;
let s: Scheduler;

beforeAll(async () => { t = await setupTestDb(); });
afterAll(async () => { await t.close(); });
beforeEach(async () => {
  clock = testClock();
  await resetDb(t.db);
  s = makeScheduler(t.db, clock);
});

describe('claim preconditions', () => {
  it('with coding workers off, no coding worker is assigned: a ready task waits, visibly, for an AI provider', async () => {
    await seedTask(t.db, specFor('t1'));
    const off = createScheduler({ codingWorkers: 'off', catalog: TEST_CATALOG, db: t.db, now: clock.now, policy: POLICY });
    expect(await off.tryClaim(runner('r1'), CAPS)).toMatchObject({ ok: false, skipped: [{ taskId: 't1', reason: 'no_ai_provider' }] });
    expect(await countRows(t.db, 'attempts')).toBe(0);
    expect(await eventTypes(t.db)).toEqual(['placement.blocked']);
    const [ev] = await t.db.execute(sql`SELECT payload->>'reason' AS reason FROM events WHERE type = 'placement.blocked'`);
    expect(ev!['reason']).toBe('no_ai_provider');
    // Polled again, it says so once: the block is not recorded per poll.
    await off.tryClaim(runner('r1'), CAPS);
    expect(await eventTypes(t.db)).toEqual(['placement.blocked']);
    // With Claude Code workers on, the same task is claimed as before.
    expect(await s.tryClaim(runner('r1'), CAPS)).toMatchObject({ ok: true });
  });

  it('a missing or invalid concurrency limit denies claiming', async () => {
    await seedTask(t.db, specFor('t1'));
    const { maxConcurrentTotal: _omit, ...rest } = CAPS;
    for (const caps of [rest, { ...rest, maxConcurrentTotal: null }, { ...rest, maxConcurrentTotal: 0 }, { ...rest, maxConcurrentTotal: 1.5 }]) {
      expect(await s.tryClaim(runner('r1'), caps)).toMatchObject({ ok: false, reason: 'missing_limit:maxConcurrentTotal' });
    }
    expect(await countRows(t.db, 'attempts')).toBe(0);
  });

  it('every other missing limit also denies claiming', async () => {
    await seedTask(t.db, specFor('t1'));
    for (const name of ['attemptTimeoutSeconds', 'maxInfraRetries', 'infraRetryBackoffSeconds', 'infraRetryBackoffMaxSeconds'] as const) {
      const { [name]: _omit, ...missing } = CAPS;
      expect(await s.tryClaim(runner('r1'), missing)).toMatchObject({ ok: false, reason: `missing_limit:${name}` });
      expect(await s.tryClaim(runner('r1'), { ...missing, [name]: -1 })).toMatchObject({ ok: false, reason: `missing_limit:${name}` });
    }
    expect(await countRows(t.db, 'attempts')).toBe(0);
  });

  it('the deadline is the smaller of the spec timeout and the configured limit', async () => {
    await seedTask(t.db, specFor('short', { timeoutSeconds: 50 }));
    await seedTask(t.db, specFor('long', { timeoutSeconds: 5000 }));
    const caps = { ...capsWith(5), attemptTimeoutSeconds: 100 };
    const a = (await s.claimNext(runner('r1'), caps))!;
    const b = (await s.claimNext(runner('r2'), caps))!;
    const seconds = (l: typeof a) => (new Date(l.deadlineAt).getTime() - new Date(l.acquiredAt).getTime()) / 1000;
    expect(Object.fromEntries([a, b].map((l) => [l.taskId, seconds(l)]))).toEqual({ short: 50, long: 100 });
  });

  it('a timeout consumes the repair budget', async () => {
    await seedTask(t.db, specFor('t1', { maxAttempts: 1, timeoutSeconds: 30 }));
    const lease = (await s.claimNext(runner('r1'), CAPS))!;
    // The worker started (a tool ran): the time ran out on the work, not on the setup.
    await s.heartbeat(lease, 'Bash');
    clock.advance(30);
    expect(await s.expireLeases(clock.now())).toEqual([expect.objectContaining({ attemptId: lease.attemptId, reason: 'attempt_timeout' })]);
    expect((await statusOf(t.db, 't1')).status).toBe('blocked');
    const rows = await t.db.execute(sql`SELECT payload FROM events WHERE type = 'task.blocked'`);
    expect(rows[0]!['payload']).toMatchObject({ reason: 'repair_budget_exhausted' });
  });

  it('a timeout before any worker started is the setup\'s interruption: no repair spent, the hold released, and bounded by the infrastructure retries (T7.6)', async () => {
    await seedTask(t.db, specFor('t1', { maxAttempts: 1, timeoutSeconds: 30 }));
    const lease = (await s.claimNext(runner('r1'), CAPS))!;
    // The runner kept the lease alive while it set up, and never reported setup complete or a tool.
    clock.advance(20);
    await s.heartbeat(lease);
    clock.advance(10);
    expect(await s.expireLeases(clock.now())).toEqual([expect.objectContaining({ attemptId: lease.attemptId, reason: 'attempt_timeout' })]);
    const [a] = await t.db.execute(sql`SELECT outcome, exit_reason FROM attempts`);
    expect(a).toMatchObject({ outcome: 'interrupted', exit_reason: 'infrastructure:attempt timeout reached during setup' });
    expect((await statusOf(t.db, 't1')).status).toBe('ready');
    expect((await t.db.execute(sql`SELECT state FROM budget_reservations`))[0]).toMatchObject({ state: 'released' });
    expect((await t.db.execute(sql`SELECT payload FROM events WHERE type = 'attempt.failed'`))[0]!['payload']).toMatchObject({ outcome: 'interrupted', reason: 'infrastructure:attempt timeout reached during setup' });
    // No repair was spent (maxAttempts 1 still lets one run), and the infrastructure limit counts it.
    expect(await s.tryClaim(runner('r2'), { ...CAPS, maxInfraRetries: 0 })).toMatchObject({ ok: false, skipped: [{ taskId: 't1', reason: 'infra_retry_limit_exhausted' }] });
  });

  it('a timeout after setup completed is still the work\'s failure, whether or not a tool was reported', async () => {
    for (const tool of [undefined, 'Bash']) {
      await resetDb(t.db);
      await seedTask(t.db, specFor('t1', { maxAttempts: 2, timeoutSeconds: 30 }));
      const lease = (await s.claimNext(runner('r1'), CAPS))!;
      // The acknowledged setup is the server's sign that a worker may have run (the runner launches none without it), so the hold and a repair count.
      await s.heartbeat(lease, undefined, { setupComplete: true });
      if (tool) await s.heartbeat(lease, tool);
      clock.advance(31);
      await s.expireLeases(clock.now());
      expect((await t.db.execute(sql`SELECT outcome, exit_reason, last_tool FROM attempts`))[0], String(tool)).toMatchObject({ outcome: 'failed', exit_reason: 'attempt_timeout', last_tool: tool ?? null });
      expect((await t.db.execute(sql`SELECT state FROM budget_reservations`))[0]!['state'], String(tool)).not.toBe('released');
    }
  });

  it('a lease that went silent before the deadline is reaped as lease_expired', async () => {
    await seedTask(t.db, specFor('t1', { timeoutSeconds: 90 }));
    await s.claimNext(runner('r1'), CAPS);
    clock.advance(600); // reaped late: the lease expired at 60 s, before the 90 s deadline
    expect(await s.expireLeases(clock.now())).toEqual([expect.objectContaining({ reason: 'lease_expired' })]);
  });

  it('zero infrastructure retries blocks after the first expiry', async () => {
    const caps = { ...CAPS, maxInfraRetries: 0 };
    await seedTask(t.db, specFor('t1'));
    await s.claimNext(runner('r1'), caps);
    clock.advance(61);
    await s.expireLeases(clock.now());
    expect(await s.tryClaim(runner('r2'), caps)).toMatchObject({ ok: false, skipped: [{ reason: 'infra_retry_limit_exhausted' }] });
    expect((await statusOf(t.db, 't1')).status).toBe('blocked');
  });

  it('runner location must fit the task execution setting', async () => {
    await seedTask(t.db, specFor('t1', { execution: 'cloud' }));
    const hybrid = createScheduler({ codingWorkers: 'claude_code', catalog: TEST_CATALOG, db: t.db, now: clock.now, policy: CLOUD_POLICY, placement: { mode: { id: 'one-each', localSlots: 1, cloudSlots: 1 }, cloudDestination: 'cloud-sandbox-eu' } });
    const denied = await hybrid.tryClaim(runner('r1', 'local'), CAPS);
    expect(denied).toMatchObject({ ok: false, reason: 'no_claimable_task', skipped: [{ taskId: 't1', reason: 'location_mismatch' }] });
    expect(await hybrid.claimNext(runner('r2', 'cloud'), CAPS)).not.toBeNull();
  });

  it('a restricted task is never claimable by a cloud runner, nor on a cloud model from a local one', async () => {
    await seedTask(t.db, specFor('t1', { classification: 'restricted' }));
    expect(await s.claimNext(runner('r1', 'cloud'), CAPS)).toBeNull();
    expect(await s.tryClaim(runner('r2', 'local'), CAPS)).toMatchObject({ ok: false, skipped: [{ taskId: 't1', reason: 'model_blocked:restricted_requires_device_model:anthropic/claude-sonnet-5-5' }] });
    expect(await countRows(t.db, 'attempts')).toBe(0);
    expect(await countRows(t.db, 'budget_reservations')).toBe(0);
  });

  it('a status row behind the latest task revision is not claimable', async () => {
    await seedTask(t.db, specFor('t1'));
    await t.db.insert(schema.taskRevisions).values({
      tenantId: TENANT, projectId: PROJECT, runId: RUN, taskId: 't1', revision: 2, boardId: 'b1', spec: specFor('t1', { revision: 2 }),
    });
    expect(await s.tryClaim(runner('r1'), CAPS)).toMatchObject({ ok: false, skipped: [{ taskId: 't1', reason: 'stale_status' }] });
    expect(await countRows(t.db, 'attempts')).toBe(0);
  });

  it('a spec whose revision differs from its row is not claimable', async () => {
    await seedTask(t.db, specFor('t1'));
    await t.db.update(schema.taskRevisions).set({ spec: specFor('t1', { revision: 7 }) });
    expect(await s.tryClaim(runner('r1'), CAPS)).toMatchObject({ ok: false, skipped: [{ taskId: 't1', reason: 'stale_status' }] });
  });

  it('an invalid stored spec is skipped', async () => {
    await seedTask(t.db, specFor('t1'));
    await t.db.update(schema.taskRevisions).set({ spec: { nope: true } });
    expect(await s.tryClaim(runner('r1'), CAPS)).toMatchObject({ ok: false, skipped: [{ taskId: 't1', reason: 'invalid_spec' }] });
  });

  it('dependencies gate readiness, and their revision must match', async () => {
    await seedTask(t.db, specFor('a'), 'running');
    const dep = { taskId: 'a', revision: 1, condition: 'artifact_verified' as const };
    await seedTask(t.db, specFor('b', { dependencies: [dep] }), 'planned');

    expect(await s.tryClaim(runner('r1'), CAPS)).toMatchObject({ ok: false, skipped: [{ taskId: 'b', reason: 'dependencies_unsatisfied' }] });

    await t.db.execute(sql`UPDATE task_status SET status = 'verified' WHERE task_id = 'a'`);
    const lease = (await s.claimNext(runner('r1'), CAPS))!;
    expect(lease.taskId).toBe('b');
    expect(await eventTypes(t.db)).toEqual(['task.ready', 'attempt.started', 'placement.decided']);
    expect((await statusOf(t.db, 'b')).status).toBe('running');
  });

  it('a ready task whose dependency regressed is not claimable', async () => {
    await seedTask(t.db, specFor('a'), 'running');
    await seedTask(t.db, specFor('b', { dependencies: [{ taskId: 'a', revision: 1, condition: 'artifact_verified' }] }), 'ready');
    expect(await s.claimNext(runner('r1'), CAPS)).toBeNull();
  });

  it('change_merged dependencies wait for merged, not verified', async () => {
    await seedTask(t.db, specFor('a'), 'verified');
    await seedTask(t.db, specFor('b', { dependencies: [{ taskId: 'a', revision: 1, condition: 'change_merged' }] }), 'planned');
    expect(await s.claimNext(runner('r1'), CAPS)).toBeNull();
  });

  it('terminal runs are not dispatched', async () => {
    await seedTask(t.db, specFor('t1'));
    await t.db.update(schema.runs).set({ lifecycle: 'cancelled' });
    expect(await s.claimNext(runner('r1'), CAPS)).toBeNull();
  });

  it('claims stay inside the runner tenant', async () => {
    await seedTask(t.db, specFor('t1'));
    expect(await s.claimNext({ ...runner('r1'), tenantId: 'tenant_b' }, CAPS)).toBeNull();
  });

  it('shared claims coexist, exclusive conflicts with shared', async () => {
    await seedTask(t.db, specFor('s1', { resourceClaims: [{ key: 'contract', mode: 'shared' }] }));
    await seedTask(t.db, specFor('s2', { resourceClaims: [{ key: 'contract', mode: 'shared' }] }));
    await seedTask(t.db, specFor('x', { resourceClaims: [{ key: 'contract', mode: 'exclusive' }] }));
    const caps = capsWith(5);
    const a = await s.tryClaim(runner('r1'), caps);
    const b = await s.tryClaim(runner('r2'), caps);
    expect(a.ok && b.ok).toBe(true);
    expect(await s.tryClaim(runner('r3'), caps)).toMatchObject({ ok: false, skipped: [{ taskId: 'x', reason: 'resource_conflict' }] });
  });

  it('a second task claiming the same resource stays blocked while the first is verifying, and is released by the verification outcome', async () => {
    await seedTask(t.db, specFor('a', { resourceClaims: [{ key: 'k', mode: 'exclusive' }] }));
    await seedTask(t.db, specFor('b', { resourceClaims: [{ key: 'k', mode: 'exclusive' }] }));
    const caps = capsWith(5);
    const first = (await s.claimNext(runner('r1'), caps))!;
    expect(first.taskId).toBe('a');
    expect(await s.publishResult(first, { outcome: 'completed' })).toMatchObject({ ok: true, value: { taskStatus: 'verifying' } });
    expect(await s.tryClaim(runner('r2'), caps)).toMatchObject({ ok: false, skipped: [{ taskId: 'b', reason: 'resource_conflict' }] });
    // A verification outcome (here: passed) releases the claim, and the second task can then start.
    const done = await applyVerification({ db: t.db, now: clock.now }, { tenantId: TENANT, projectId: PROJECT, taskId: 'a' }, { actor: { kind: 'verifier', id: 'v1' }, outcome: 'passed', detail: {} });
    expect(done).toMatchObject({ applied: true, taskStatus: 'verified' });
    expect(await s.tryClaim(runner('r2'), caps)).toMatchObject({ ok: true });
  });

  it('skips a conflicted task and leases the next', async () => {
    await seedTask(t.db, specFor('a', { resourceClaims: [{ key: 'k', mode: 'exclusive' }] }));
    await seedTask(t.db, specFor('b', { resourceClaims: [{ key: 'k', mode: 'exclusive' }] }));
    await seedTask(t.db, specFor('c'));
    const caps = capsWith(5);
    const seen = [await s.claimNext(runner('r1'), caps), await s.claimNext(runner('r2'), caps)];
    expect(seen.map((l) => l!.taskId).sort()).toEqual(['a', 'c']);
  });

  it('v1 apply attempts (the removed apply path) spend no repair: a Claude Code worker taking the task over still gets its first attempt and both repairs', async () => {
    await seedTask(t.db, specFor('t1', { maxAttempts: 3 }));
    // Two ended v1 apply attempts on this revision, as v1 recorded them: no model, source `proposal`, route `none`. One failed to apply; one applied and failed its
    // verification (v1 stored that as `failed` too: `succeeded` meant verified).
    for (const [n, outcome, exitReason] of [[1, 'failed', 'tests_failed: x'], [2, 'failed', 'verification_failed']] as const) {
      await t.db.insert(schema.attempts).values({
        tenantId: TENANT, projectId: PROJECT, attemptId: `att_v1_${n}`, taskId: 't1', revision: 1, attemptNumber: n, runner: 'r0', leaseFence: n,
        modelRoute: 'none', modelProvider: 'selarikru', modelId: 'apply-proposal', assignmentSource: 'proposal', outcome, exitReason,
        startedAt: clock.now(), endedAt: clock.now(),
      });
    }
    const started: string[] = [];
    for (const r of ['r1', 'r2', 'r3']) {
      const lease = (await s.claimNext(runner(r), CAPS))!;
      expect(lease, r).not.toBeNull();
      expect(lease.assignment).toMatchObject({ provider: 'anthropic' });
      started.push(lease.attemptId);
      await s.publishResult(lease, { outcome: 'failed', reason: 'x' });
    }
    expect(started).toHaveLength(3);
    // The repairs, not the v1 rows, ran out.
    expect(await s.claimNext(runner('r4'), CAPS)).toBeNull();
    expect((await statusOf(t.db, 't1')).status).toBe('blocked');
    expect(await countRows(t.db, 'attempts')).toBe(5);
    // Only the count skipped them: the v1 rows keep exactly what v1 stored.
    expect((await t.db.execute(sql`SELECT outcome FROM attempts WHERE assignment_source = 'proposal' ORDER BY attempt_number`)).map((r) => r['outcome'])).toEqual(['failed', 'failed']);
  });

  it('the repair gate refuses when policy denies, blocking with its reason', async () => {
    const strict = createScheduler({ codingWorkers: 'claude_code', catalog: TEST_CATALOG, db: t.db, now: clock.now, policy: { policyVersion: 'p', models: TEST_MODELS, limits: { repairAttempts: 1 } } });
    await seedTask(t.db, specFor('t1', { maxAttempts: 3 }));
    const first = (await strict.claimNext(runner('r1'), CAPS))!;
    await strict.publishResult(first, { outcome: 'failed', reason: 'x' });
    const second = (await strict.claimNext(runner('r2'), CAPS))!;
    await strict.publishResult(second, { outcome: 'failed', reason: 'y' });

    expect(await strict.claimNext(runner('r3'), CAPS)).toBeNull();
    expect((await statusOf(t.db, 't1')).status).toBe('blocked');
    const rows = await t.db.execute(sql`SELECT payload FROM events WHERE type = 'task.blocked'`);
    expect(rows[0]!['payload']).toMatchObject({ reason: 'repair_limit_exhausted' });
    expect(await countRows(t.db, 'attempts')).toBe(2);
  });

  it('an absent policy denies every attempt: with no policy, no model is permitted', async () => {
    const noPolicy = createScheduler({ codingWorkers: 'claude_code', catalog: TEST_CATALOG, db: t.db, now: clock.now });
    await seedTask(t.db, specFor('t1', { maxAttempts: 3 }));
    expect(await noPolicy.tryClaim(runner('r1'), CAPS)).toMatchObject({ ok: false, skipped: [{ reason: 'model_blocked:model_not_assigned:backend' }] });
    expect(await countRows(t.db, 'attempts')).toBe(0);
  });

  it('a policy without repair limits denies repairs but not first attempts', async () => {
    const noLimits = createScheduler({ codingWorkers: 'claude_code', catalog: TEST_CATALOG, db: t.db, now: clock.now, policy: { policyVersion: 'p', models: TEST_MODELS } });
    await seedTask(t.db, specFor('t1', { maxAttempts: 3 }));
    const first = (await noLimits.claimNext(runner('r1'), CAPS))!;
    await noLimits.publishResult(first, { outcome: 'failed', reason: 'x' });
    expect(await noLimits.claimNext(runner('r2'), CAPS)).toBeNull();
    expect((await statusOf(t.db, 't1')).status).toBe('blocked');
  });

  it('an interrupted attempt does not consume the repair budget', async () => {
    await seedTask(t.db, specFor('t1', { maxAttempts: 1 }));
    const first = (await s.claimNext(runner('r1'), CAPS))!;
    clock.advance(61);
    await s.expireLeases(clock.now());
    clock.advance(CAPS.infraRetryBackoffSeconds);
    const second = (await s.claimNext(runner('r2'), CAPS))!;
    expect(second.attemptNumber).toBe(2);
    expect(second.fence).toBe(first.fence + 1);
    const published = await s.publishResult(second, { outcome: 'failed', reason: 'x' });
    expect(published.ok && published.value.repair).toBe('refused');
    expect((await statusOf(t.db, 't1')).status).toBe('blocked');
  });

  it('an infrastructure failure is interrupted, not failed: no repair spent, the task returns to ready, and the retry backs off', async () => {
    await seedTask(t.db, specFor('t1', { maxAttempts: 1 }));
    const first = (await s.claimNext(runner('r1'), CAPS))!;
    const published = await s.publishResult(first, { outcome: 'infrastructure_failed', reason: 'provisioning_failed: could not download Node 24.22.1 from nodejs.org', reportedUsage: { setupSeconds: 4 } });
    expect(published.ok && published.value).toMatchObject({ outcome: 'infrastructure_failed', taskStatus: 'ready' });
    expect((await statusOf(t.db, 't1')).status).toBe('ready');
    const rows = await t.db.execute(sql`SELECT outcome, exit_reason FROM attempts`);
    expect(rows[0]).toMatchObject({ outcome: 'interrupted', exit_reason: 'infrastructure:provisioning_failed: could not download Node 24.22.1 from nodejs.org' });
    expect(await s.tryClaim(runner('r2'), CAPS)).toMatchObject({ ok: false, skipped: [{ taskId: 't1', reason: 'infra_retry_backoff' }] });
    clock.advance(CAPS.infraRetryBackoffSeconds);
    const second = (await s.claimNext(runner('r2'), CAPS))!;
    expect(second.attemptNumber).toBe(2);
    expect((await eventTypes(t.db)).filter((e) => e === 'attempt.failed')).toHaveLength(1);
  });

  it('an infrastructure failure can only retry so often, and the task then blocks with its reason', async () => {
    const caps = { ...CAPS, maxInfraRetries: 0 };
    await seedTask(t.db, specFor('t1'));
    const first = (await s.claimNext(runner('r1'), caps))!;
    await s.publishResult(first, { outcome: 'infrastructure_failed', reason: 'provisioning_failed: x' });
    expect(await s.tryClaim(runner('r2'), caps)).toMatchObject({ ok: false, skipped: [{ reason: 'infra_retry_limit_exhausted' }] });
    expect((await statusOf(t.db, 't1')).status).toBe('blocked');
  });

  describe('the budget hold of a setup failure', () => {
    const SETUP_FAILED = { outcome: 'infrastructure_failed', reason: 'provisioning_failed: x' } as const;
    const holds = async () => (await t.db.execute(sql`SELECT state, amount_usd FROM budget_reservations ORDER BY created_at`)).map((r) => String(r['state']));
    /** Sets the run's limit to exactly `n` of this task's holds, so one held by mistake refuses the next claim. */
    const limitToHolds = async (n: number) => {
      const [row] = await t.db.execute(sql`SELECT amount_usd::float AS amount FROM budget_reservations LIMIT 1`);
      await t.db.execute(sql`UPDATE runs SET budget = ${JSON.stringify({ limitUsd: Number(row!['amount']) * n })}::jsonb`);
    };

    it('is released, so the same budget still pays for the attempt that runs', async () => {
      await seedTask(t.db, specFor('t1', { maxAttempts: 1 }));
      let lease = (await s.claimNext(runner('r1'), CAPS))!;
      await limitToHolds(1);
      for (let round = 1; round <= CAPS.maxInfraRetries; round++) {
        await s.publishResult(lease, SETUP_FAILED);
        clock.advance(CAPS.infraRetryBackoffMaxSeconds);
        lease = (await s.claimNext(runner('r1'), CAPS))!;
        expect(lease, `round ${round}`).not.toBeNull();
      }
      expect(await holds()).toEqual([...Array<string>(CAPS.maxInfraRetries).fill('released'), 'reserved']);
    });

    it('a repair still claims after repeated setup failures', async () => {
      await seedTask(t.db, specFor('t1', { maxAttempts: 2 }));
      const first = (await s.claimNext(runner('r1'), CAPS))!;
      await limitToHolds(2);
      await s.publishResult(first, { outcome: 'failed', reason: 'tests failed' });
      let repair = (await s.claimNext(runner('r1'), CAPS))!;
      for (let round = 1; round <= 2; round++) {
        await s.publishResult(repair, SETUP_FAILED);
        clock.advance(CAPS.infraRetryBackoffMaxSeconds);
        repair = (await s.claimNext(runner('r1'), CAPS))!;
        expect(repair, `round ${round}`).not.toBeNull();
      }
      const published = await s.publishResult(repair, { outcome: 'failed', reason: 'still failing' });
      expect(published.ok && published.value.repair).toBe('refused');
      expect(await holds()).toEqual(['settled', 'released', 'released', 'settled']);
    });

    it('the retry limit still holds with the hold released', async () => {
      const caps = { ...CAPS, maxInfraRetries: 1 };
      await seedTask(t.db, specFor('t1'));
      let lease = (await s.claimNext(runner('r1'), caps))!;
      await s.publishResult(lease, SETUP_FAILED);
      clock.advance(caps.infraRetryBackoffMaxSeconds);
      lease = (await s.claimNext(runner('r1'), caps))!;
      await s.publishResult(lease, SETUP_FAILED);
      clock.advance(caps.infraRetryBackoffMaxSeconds);
      expect(await s.tryClaim(runner('r1'), caps)).toMatchObject({ ok: false, skipped: [{ reason: 'infra_retry_limit_exhausted' }] });
    });

    it('stays held when the server saw a tool start, whatever the runner says', async () => {
      await seedTask(t.db, specFor('t1'));
      const lease = (await s.claimNext(runner('r1'), CAPS))!;
      await s.heartbeat(lease, 'Bash');
      await s.publishResult(lease, SETUP_FAILED);
      expect(await holds()).toEqual(['settled']);
    });

    it('a lapsed lease stays held: its worker may still have spent', async () => {
      await seedTask(t.db, specFor('t1'));
      await s.claimNext(runner('r1'), CAPS);
      clock.advance(61);
      await s.expireLeases(clock.now());
      expect(await holds()).toEqual(['expired']);
    });
  });

  describe('the attempt deadline once setup is done', () => {
    const deadline = async () => new Date(String((await t.db.execute(sql`SELECT deadline_at FROM attempts`))[0]!['deadline_at'])).getTime();

    it('restarts the attempt\'s own window from now, and says so', async () => {
      await seedTask(t.db, specFor('t1', { timeoutSeconds: 100 }));
      const lease = (await s.claimNext(runner('r1'), CAPS))!;
      clock.advance(40);
      const r = await s.heartbeat(lease, undefined, { setupComplete: true });
      expect(r.ok && r.value.deadlineAt).toBe(new Date(clock.now().getTime() + 100_000).toISOString());
      expect(await deadline()).toBe(clock.now().getTime() + 100_000);
    });

    it('moves once only: a runner cannot keep pushing it out', async () => {
      await seedTask(t.db, specFor('t1', { timeoutSeconds: 100 }));
      const lease = (await s.claimNext(runner('r1'), CAPS))!;
      clock.advance(40);
      await s.heartbeat(lease, undefined, { setupComplete: true });
      const fixed = await deadline();
      clock.advance(40);
      await s.heartbeat(lease, undefined, { setupComplete: true });
      expect(await deadline()).toBe(fixed);
    });

    it('does not move once a tool has started', async () => {
      await seedTask(t.db, specFor('t1', { timeoutSeconds: 100 }));
      const lease = (await s.claimNext(runner('r1'), CAPS))!;
      await s.heartbeat(lease, 'Bash');
      const before = await deadline();
      clock.advance(10);
      await s.heartbeat(lease, undefined, { setupComplete: true });
      expect(await deadline()).toBe(before);
    });

    it('an ordinary heartbeat leaves it alone, and reports it', async () => {
      await seedTask(t.db, specFor('t1', { timeoutSeconds: 100 }));
      const lease = (await s.claimNext(runner('r1'), CAPS))!;
      const before = await deadline();
      clock.advance(10);
      const r = await s.heartbeat(lease);
      expect(r.ok && r.value.deadlineAt).toBe(new Date(before).toISOString());
      expect(await deadline()).toBe(before);
    });
  });

  it('an unblocked task with no attempts left is refused again, not silently stuck', async () => {
    await seedTask(t.db, specFor('t1', { maxAttempts: 1 }));
    const first = (await s.claimNext(runner('r1'), CAPS))!;
    await s.publishResult(first, { outcome: 'failed', reason: 'x' });
    await t.db.execute(sql`UPDATE task_status SET status = 'ready' WHERE task_id = 't1'`);
    expect(await s.claimNext(runner('r2'), CAPS)).toBeNull();
    expect((await statusOf(t.db, 't1')).status).toBe('blocked');
    expect(await countRows(t.db, 'attempts')).toBe(1);
  });

  it('a claim the budget denies starts nothing and is recorded once, not per poll', async () => {
    await resetDb(t.db, {});
    await seedTask(t.db, specFor('t1'));
    expect(await s.tryClaim(runner('r1'), CAPS)).toMatchObject({ ok: false, skipped: [{ taskId: 't1', reason: 'budget:missing_limit' }] });
    expect(await countRows(t.db, 'attempts')).toBe(0);
    expect(await countRows(t.db, 'budget_reservations')).toBe(0);
    expect(await s.tryClaim(runner('r1'), CAPS)).toMatchObject({ ok: false });
    expect(await countRows(t.db, 'events')).toBe(1);
    expect(await countRows(t.db, 'events', `type = 'placement.blocked' AND payload ->> 'reason' = 'budget:missing_limit'`)).toBe(1);
    expect(await countRows(t.db, 'resource_claims')).toBe(0);
    expect((await statusOf(t.db, 't1')).status).toBe('ready');
  });

  it('the lease token never reaches event payloads', async () => {
    await seedTask(t.db, specFor('t1'));
    const lease = (await s.claimNext(runner('r1'), CAPS))!;
    const rows = await t.db.execute(sql`SELECT payload::text AS p FROM events`);
    expect(rows.map((r) => String(r['p'])).join()).not.toContain(lease.leaseToken);
  });
});

describe('claim lock order: no event sequence held while a status row is still to be locked (T7.5)', () => {
  it('a claim that records a block on one candidate and then waits for the next one\'s row does not deadlock against a path that holds that row and then appends an event', async () => {
    // T_a is first in the queue and can only be blocked (restricted data on a cloud model): the claim records that, with an event. T_b is next.
    await seedTask(t.db, specFor('ta', { classification: 'restricted' }));
    await seedTask(t.db, specFor('tb'));
    await t.db.execute(sql`UPDATE task_status SET updated_at = now() - interval '1 hour' WHERE task_id = 'ta'`);
    await t.db.execute(sql`INSERT INTO project_sequences (tenant_id, project_id, last_sequence) VALUES (${TENANT}, ${PROJECT}, 0) ON CONFLICT DO NOTHING`);
    // Warm the pool so the claim does not queue behind this process for a connection.
    await Promise.all([0, 1, 2].map(() => withTx(t.db, (tx) => tx.execute(sql`SELECT pg_sleep(0.02)`))));

    // The competitor is a path that takes tb's status row, then the event sequence (a cancel, a publish, the handover sweep): on its own connection, with a lock
    // timeout and a long deadlock timeout, so if there is a cycle Postgres aborts the claim and the test sees it.
    const other = postgres(TEST_DATABASE_URL, { max: 1, onnotice: () => {} });
    let claim: Promise<unknown> = Promise.resolve();
    let out: unknown;
    try {
      await other.begin(async (q) => {
        await q.unsafe(`SET LOCAL search_path TO ${t.schema}`);
        await q.unsafe(`SET LOCAL lock_timeout = '10s'`);
        await q.unsafe(`SET LOCAL deadlock_timeout = '20s'`);
        await q.unsafe(`SELECT 1 FROM task_status WHERE task_id = 'tb' FOR UPDATE`);
        const [me] = await q.unsafe(`SELECT pg_backend_pid() AS pid`);
        claim = s.tryClaim(runner('r1'), CAPS).then((v) => v, (e: unknown) => e);
        // Bounded: the claim is queued behind tb's row (after recording ta's block).
        let queued = false;
        for (let i = 0; i < 500 && !queued; i++) {
          const [row] = await q.unsafe(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE ${Number(me!['pid'])} = ANY(pg_blocking_pids(pid))`);
          queued = Number(row!['n']) > 0;
          if (!queued) await new Promise((r) => setTimeout(r, 10));
        }
        expect(queued).toBe(true);
        // Now the sequence, as appending an event would.
        await q.unsafe(`UPDATE project_sequences SET last_sequence = last_sequence WHERE tenant_id = '${TENANT}' AND project_id = '${PROJECT}'`);
      });
    } finally {
      await other.end();
      // The claim is waited for either way, so it never outlives the test.
      out = await claim;
    }
    expect((out as { code?: unknown } | null)?.code ?? (out as { cause?: { code?: unknown } } | null)?.cause?.code).not.toBe('40P01');
    expect(out).toMatchObject({ ok: true, lease: { taskId: 'tb' } });
    // ta's block was still recorded, once, and before tb's start.
    const types = (await t.db.execute(sql`SELECT type, task_id FROM events ORDER BY sequence`)).map((r) => `${String(r['type'])}:${String(r['task_id'])}`);
    expect(types[0]).toBe('placement.blocked:ta');
    expect(types).toContain('attempt.started:tb');
  });
});
