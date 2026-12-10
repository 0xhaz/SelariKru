import { budgetUsed, newTaskStateFromSpec, type AttemptRecord, type TaskSpec, type TaskState, type TaskStatus } from '@selarikru/domain';
import { schema, type Tx } from '@selarikru/persistence';
import { and, asc, eq, sql } from 'drizzle-orm';

export type AttemptRow = typeof schema.attempts.$inferSelect;

/** Scope and revision of one task's current status row. */
export interface TaskKey {
  readonly tenantId: string;
  readonly projectId: string;
  readonly taskId: string;
}

export async function lockStatusRow(tx: Tx, key: TaskKey) {
  const rows = await tx
    .select()
    .from(schema.taskStatus)
    .where(and(eq(schema.taskStatus.tenantId, key.tenantId), eq(schema.taskStatus.projectId, key.projectId), eq(schema.taskStatus.taskId, key.taskId)))
    .for('update');
  return rows[0];
}

export async function loadAttempts(tx: Tx, key: TaskKey, revision: number): Promise<AttemptRow[]> {
  return tx
    .select()
    .from(schema.attempts)
    .where(and(
      eq(schema.attempts.tenantId, key.tenantId), eq(schema.attempts.projectId, key.projectId),
      eq(schema.attempts.taskId, key.taskId), eq(schema.attempts.revision, revision),
    ))
    .orderBy(asc(schema.attempts.attemptNumber));
}

/** An attempt with no recorded outcome is treated as `failed` once ended, so an unknown outcome consumes budget. */
function toRecord(a: AttemptRow): AttemptRecord {
  const outcome = (a.outcome ?? (a.endedAt === null ? 'running' : 'failed')) as AttemptRecord['outcome'];
  return { attemptId: a.attemptId, number: a.attemptNumber, outcome };
}

/**
 * Whether an attempt row may count toward the repair budget. A v1 apply attempt (assignment source `proposal`, from the removed browser apply path) ran no coding
 * worker, so it never does. This only decides the count: the attempt's stored and projected outcome stays what v1 recorded, and nothing writes it back.
 */
export const countsTowardRepairs = (a: Pick<AttemptRow, 'assignmentSource'>): boolean => a.assignmentSource !== 'proposal';

/** The task's records that `budgetUsed` would count but `countsTowardRepairs` excludes. */
function skippedRepairs(state: TaskState, rows: readonly AttemptRow[]): number {
  const skipped = new Set(rows.filter((r) => !countsTowardRepairs(r)).map((r) => r.attemptId));
  return state.attempts.filter((a) => a.outcome !== 'interrupted' && skipped.has(a.attemptId)).length;
}

/** Repairs used, as the budget counts them: `budgetUsed` without the attempts `countsTowardRepairs` excludes. */
export function repairsUsed(state: TaskState, rows: readonly AttemptRow[]): number {
  return budgetUsed(state.attempts) - skippedRepairs(state, rows);
}

/**
 * The state as the repair budget sees it, for the transitions that check the budget (`attempt_started`, `retry_requested`): the attempt cap raised by each attempt
 * that `countsTowardRepairs` excludes. The attempts themselves are untouched, so whatever is written from the result is exactly what was stored.
 */
export function withRepairBudget(state: TaskState, rows: readonly AttemptRow[]): TaskState {
  const skipped = skippedRepairs(state, rows);
  return skipped === 0 ? state : { ...state, maxAttempts: state.maxAttempts + skipped };
}

/** Rebuilds domain state from database rows; `kind` only affects merge transitions, which the scheduler never makes. */
export function buildTaskState(spec: TaskSpec, status: TaskStatus, attempts: readonly AttemptRow[]): TaskState | null {
  const init = newTaskStateFromSpec(spec, 'repository');
  if (!init.ok) return null;
  return { ...init.value, status, attempts: attempts.map(toRecord) };
}

/**
 * Sets the status and moves the row's revision by one from what is stored, and returns it. The caller holds the row. `_seenRevision` is the revision the caller read when it
 * locked the row; it is not used to write. An earlier write in the same transaction may already have moved the stored value (`bumpRevision`, `recordBlock`), so the stored
 * value is the base and a revision never repeats or goes back. The argument stays so the many callers (the verifier's among them, whose source is hashed) read as before.
 */
export async function setStatus(tx: Tx, key: TaskKey, _seenRevision: number, status: TaskStatus, now: Date): Promise<number> {
  const [row] = await tx
    .update(schema.taskStatus)
    .set({ status, rowRevision: sql`${schema.taskStatus.rowRevision} + 1`, updatedAt: now })
    .where(and(eq(schema.taskStatus.tenantId, key.tenantId), eq(schema.taskStatus.projectId, key.projectId), eq(schema.taskStatus.taskId, key.taskId)))
    .returning({ rowRevision: schema.taskStatus.rowRevision });
  return row!.rowRevision;
}

/** Moves the row's revision by one without changing its status, for an event about the task that a client following snapshot and cursor must see. The caller holds the row. */
export async function bumpRevision(tx: Tx, key: TaskKey): Promise<number> {
  const [row] = await tx
    .update(schema.taskStatus)
    .set({ rowRevision: sql`${schema.taskStatus.rowRevision} + 1` })
    .where(and(eq(schema.taskStatus.tenantId, key.tenantId), eq(schema.taskStatus.projectId, key.projectId), eq(schema.taskStatus.taskId, key.taskId)))
    .returning({ rowRevision: schema.taskStatus.rowRevision });
  return row!.rowRevision;
}
