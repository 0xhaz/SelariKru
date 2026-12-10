import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { schema } from '@selarikru/persistence';
import { labelLockFor, taskLabelLock, taskLabelLocks, taskLockLabels } from '../src/labels.ts';
import { PROJECT, RUN, TENANT, resetDb, seedTask, setupTestDb, specFor, type TestDb } from './helpers.ts';

let t: TestDb;

beforeAll(async () => { t = await setupTestDb(); });
afterAll(async () => { await t.close(); });
beforeEach(async () => { await resetDb(t.db); });

let seq = 0;
const brainSource = (taskId: string | null, classification: string, sourceId = `note:${taskId}`) => t.db.insert(schema.brainSources).values({
  tenantId: TENANT, projectId: PROJECT, sourceId, revision: 1, kind: 'note', title: 'n', standing: 'accepted', classification, allowedUse: ['local'],
  provenance: { origin: 'owner', ref: 'x', recordedBy: 'u' }, taskId, sections: [], contentSha256: 'a'.repeat(64), seq: (seq += 1), recordedAt: new Date(),
});
const lockOf = async (taskId: string) => (await taskLabelLock(t.db, TENANT, PROJECT, taskId))?.lock;

describe('the restricted-label lock, folded as the Brain folds labels', () => {
  it('no labels is no lock; public and internal are not locked; restricted and secret are; anything that is not a label reads as secret', () => {
    expect(labelLockFor([])).toBeNull();
    expect(labelLockFor(['public', 'internal'])).toBeNull();
    expect(labelLockFor(['internal', 'restricted'])).toMatchObject({ label: 'restricted' });
    expect(labelLockFor(['restricted', 'secret'])).toMatchObject({ label: 'secret' });
    expect(labelLockFor(['internal', 'nonsense'])).toMatchObject({ label: 'secret' });
    expect(labelLockFor(['restricted'])!.reason).toMatch(/reclassification/);
    // An unreadable spec contributes `undefined`, which locks as secret.
    expect(labelLockFor(taskLockLabels('internal', null, []))).toMatchObject({ label: 'secret' });
  });

  it('a restricted task is locked, with the run and revision it was read at; a task that does not exist is null', async () => {
    await seedTask(t.db, specFor('t1', { classification: 'restricted' }));
    await seedTask(t.db, specFor('t2'));
    const t1 = await taskLabelLock(t.db, TENANT, PROJECT, 't1');
    expect(t1).toMatchObject({ runId: RUN, revision: 1, lock: { label: 'restricted' } });
    expect(t1!.spec).toMatchObject({ taskId: 't1' });
    expect(await lockOf('t2')).toBeNull();
    expect(await taskLabelLock(t.db, TENANT, PROJECT, 'nope')).toBeNull();
  });

  it('a restricted Brain source of the task or a restricted project locks it; a secret one says secret', async () => {
    await seedTask(t.db, specFor('t1'));
    await seedTask(t.db, specFor('t2'));
    await brainSource('t1', 'restricted');
    await brainSource('t2', 'public');
    expect(await lockOf('t1')).toMatchObject({ label: 'restricted' });
    expect(await lockOf('t2')).toBeNull();
    await brainSource('t2', 'secret', 'note:t2b');
    expect(await lockOf('t2')).toMatchObject({ label: 'secret' });
    await t.db.execute(sql`UPDATE projects SET classification = 'restricted' WHERE project_id = ${PROJECT}`);
    await seedTask(t.db, specFor('t3'));
    expect(await lockOf('t3')).toMatchObject({ label: 'restricted' });
  });

  it('a lower label, as a reclassification decision leaves it, lifts the lock', async () => {
    await seedTask(t.db, specFor('t1', { classification: 'restricted' }));
    expect(await lockOf('t1')).toMatchObject({ label: 'restricted' });
    await t.db.insert(schema.taskRevisions).values({ tenantId: TENANT, projectId: PROJECT, runId: RUN, taskId: 't1', revision: 2, boardId: 'b1', spec: specFor('t1', { revision: 2, classification: 'internal' }) });
    await t.db.execute(sql`UPDATE task_status SET current_revision = 2 WHERE task_id = 't1'`);
    expect(await lockOf('t1')).toBeNull();
  });

  it('a spec that cannot be read fails closed to a secret lock', async () => {
    await seedTask(t.db, specFor('t1'));
    await t.db.execute(sql`UPDATE task_revisions SET spec = '{}'::jsonb WHERE task_id = 't1'`);
    expect(await lockOf('t1')).toMatchObject({ label: 'secret' });
    expect((await taskLabelLocks(t.db, TENANT, PROJECT, ['t1'])).get('t1')).toMatchObject({ label: 'secret' });
  });
});

describe('what a task inherits from its predecessors', () => {
  it('a task downstream of a restricted task is locked, as the claim judges it', async () => {
    await seedTask(t.db, specFor('up', { classification: 'restricted' }), 'verified');
    await seedTask(t.db, specFor('down', { dependencies: [{ taskId: 'up', revision: 1, condition: 'artifact_verified' }], allowedPaths: ['src'] }));
    expect(await lockOf('down')).toMatchObject({ label: 'restricted' });
    expect((await taskLabelLocks(t.db, TENANT, PROJECT, ['down'])).get('down')).toMatchObject({ label: 'restricted' });
  });

  it('an unreadable predecessor spec locks its successor as secret, in one pass over several tasks, and leaves a free task unlocked', async () => {
    await seedTask(t.db, specFor('up'), 'verified');
    await seedTask(t.db, specFor('down', { dependencies: [{ taskId: 'up', revision: 1, condition: 'artifact_verified' }] }));
    await seedTask(t.db, specFor('free'));
    await t.db.execute(sql`UPDATE task_revisions SET spec = '{"broken": true}'::jsonb WHERE task_id = 'up'`);
    const locks = await taskLabelLocks(t.db, TENANT, PROJECT, ['down', 'free', 'down']);
    expect(locks.get('down')).toMatchObject({ label: 'secret' });
    expect(locks.get('free')).toBeNull();
    expect(await lockOf('down')).toMatchObject({ label: 'secret' });
  });
});
