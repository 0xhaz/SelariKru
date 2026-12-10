import { TaskSpecSchema, strongerLabel, type TaskSpec } from '@selarikru/domain';
import { schema, type Executor } from '@selarikru/persistence';
import { projectSourceReader, resolveSourcesWith } from '@selarikru/workflow';
import { and, desc, eq, inArray, isNotNull } from 'drizzle-orm';

/**
 * The restricted-label lock on a task. It is derived from labels on every read: the strongest of the project's label, the task's current spec, every Brain source
 * recorded for the task and what the task inherits from its predecessors, folded as the Brain folds them (`strongerLabel`, which reads anything that is not a label
 * as `secret`). Restricted or secret data locks the task. No write lifts the lock; only a reclassification that lowers a label does. Everything here is read
 * without a lock.
 */
export interface LabelLock {
  readonly label: 'restricted' | 'secret';
  readonly reason: string;
}

/** The lock for these labels. No labels at all is no lock; a caller always passes at least the task's own label. */
export function labelLockFor(labels: readonly unknown[]): LabelLock | null {
  if (labels.length === 0) return null;
  const strongest = labels.reduce<string>((acc, l) => strongerLabel(acc, l), 'public');
  if (strongest !== 'restricted' && strongest !== 'secret') return null;
  return { label: strongest, reason: `This task reads ${strongest} data. Only a reclassification decision can lift this.` };
}

/** The labels that decide a task's lock. An unreadable spec contributes `undefined`, which the fold reads as `secret`. */
export const taskLockLabels = (projectLabel: unknown, spec: TaskSpec | null, brainLabels: readonly unknown[], inherited: readonly unknown[] = []): unknown[] =>
  [projectLabel, spec ? spec.classification : undefined, ...brainLabels, ...inherited];

/**
 * What each task inherits from its transitive predecessors and their contract artifacts, judged exactly as the claim judges it (`resolveSourcesWith`, fail closed): a
 * task downstream of a restricted one stays locked. The project is read once for all the given tasks, with plain reads that lock nothing, and nothing is caught: a
 * failed read fails the caller's request rather than leave its transaction aborted behind a guess.
 */
export async function inheritedTaskLabels(db: Executor, tenantId: string, projectId: string, specs: readonly (TaskSpec | null)[]): Promise<Map<string, unknown[]>> {
  const out = new Map<string, unknown[]>();
  const known = specs.filter((s): s is TaskSpec => s !== null);
  if (known.length === 0) return out;
  const read = await projectSourceReader(db, { tenantId, projectId });
  for (const spec of known) out.set(spec.taskId, [(await resolveSourcesWith(read, spec)).routeClassification]);
  return out;
}

export interface ProjectLabelInputs {
  /** Undefined when the project row cannot be read, which locks every task: fails closed. */
  readonly projectLabel: unknown;
  /** The latest revision's label of every Brain source recorded for each task. */
  readonly brainLabels: ReadonlyMap<string, readonly unknown[]>;
}

/** The project's label and the Brain labels of its tasks: only for the tasks asked about, when given. */
export async function loadProjectLabelInputs(db: Executor, tenantId: string, projectId: string, taskIds?: readonly string[]): Promise<ProjectLabelInputs> {
  const [project] = await db.select({ classification: schema.projects.classification }).from(schema.projects).where(and(eq(schema.projects.tenantId, tenantId), eq(schema.projects.projectId, projectId)));
  const only = taskIds ? [...taskIds] : null;
  const bs = schema.brainSources;
  const brain = await db.selectDistinctOn([bs.sourceId], { sourceId: bs.sourceId, taskId: bs.taskId, classification: bs.classification }).from(bs)
    .where(and(eq(bs.tenantId, tenantId), eq(bs.projectId, projectId), only ? inArray(bs.taskId, only) : isNotNull(bs.taskId)))
    .orderBy(bs.sourceId, desc(bs.revision));
  const brainLabels = new Map<string, unknown[]>();
  for (const b of brain) {
    if (b.taskId === null) continue;
    brainLabels.set(b.taskId, [...(brainLabels.get(b.taskId) ?? []), b.classification]);
  }
  return { projectLabel: project?.classification, brainLabels };
}

export interface TaskLabelLock {
  readonly runId: string;
  readonly revision: number;
  readonly rowRevision: number;
  readonly spec: TaskSpec | null;
  readonly labels: readonly unknown[];
  readonly lock: LabelLock | null;
}

/** A task's current spec, its run and its label lock, read fresh. Null when there is no such task. */
export async function taskLabelLock(db: Executor, tenantId: string, projectId: string, taskId: string): Promise<TaskLabelLock | null> {
  const [row] = await db.select({ revision: schema.taskStatus.currentRevision, rowRevision: schema.taskStatus.rowRevision, runId: schema.taskRevisions.runId, spec: schema.taskRevisions.spec }).from(schema.taskStatus)
    .innerJoin(schema.taskRevisions, and(eq(schema.taskRevisions.tenantId, schema.taskStatus.tenantId), eq(schema.taskRevisions.projectId, schema.taskStatus.projectId), eq(schema.taskRevisions.taskId, schema.taskStatus.taskId), eq(schema.taskRevisions.revision, schema.taskStatus.currentRevision)))
    .where(and(eq(schema.taskStatus.tenantId, tenantId), eq(schema.taskStatus.projectId, projectId), eq(schema.taskStatus.taskId, taskId)));
  if (!row) return null;
  const parsed = TaskSpecSchema.safeParse(row.spec);
  const spec = parsed.success ? parsed.data : null;
  const inputs = await loadProjectLabelInputs(db, tenantId, projectId, [taskId]);
  const inherited = (await inheritedTaskLabels(db, tenantId, projectId, [spec])).get(taskId) ?? [];
  const labels = taskLockLabels(inputs.projectLabel, spec, inputs.brainLabels.get(taskId) ?? [], inherited);
  return { runId: row.runId, revision: row.revision, rowRevision: row.rowRevision, spec, labels, lock: labelLockFor(labels) };
}

/** The lock on each of these tasks, from their current specs and labels. A task with no current spec reads as `secret`. */
export async function taskLabelLocks(db: Executor, tenantId: string, projectId: string, taskIds: readonly string[]): Promise<Map<string, LabelLock | null>> {
  const out = new Map<string, LabelLock | null>();
  if (taskIds.length === 0) return out;
  const ids = [...new Set(taskIds)];
  const rows = await db.select({ taskId: schema.taskStatus.taskId, spec: schema.taskRevisions.spec }).from(schema.taskStatus)
    .innerJoin(schema.taskRevisions, and(eq(schema.taskRevisions.tenantId, schema.taskStatus.tenantId), eq(schema.taskRevisions.projectId, schema.taskStatus.projectId), eq(schema.taskRevisions.taskId, schema.taskStatus.taskId), eq(schema.taskRevisions.revision, schema.taskStatus.currentRevision)))
    .where(and(eq(schema.taskStatus.tenantId, tenantId), eq(schema.taskStatus.projectId, projectId), inArray(schema.taskStatus.taskId, ids)));
  const inputs = await loadProjectLabelInputs(db, tenantId, projectId, ids);
  const specs = new Map(ids.map((id) => { const parsed = TaskSpecSchema.safeParse(rows.find((r) => r.taskId === id)?.spec); return [id, parsed.success ? parsed.data : null] as const; }));
  const inherited = await inheritedTaskLabels(db, tenantId, projectId, [...specs.values()]);
  for (const id of ids) out.set(id, labelLockFor(taskLockLabels(inputs.projectLabel, specs.get(id) ?? null, inputs.brainLabels.get(id) ?? [], inherited.get(id) ?? [])));
  return out;
}
