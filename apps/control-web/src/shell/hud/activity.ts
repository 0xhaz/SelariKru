import type { ProjectViewSnapshot, TaskView } from '@selarikru/view-protocol';
import type { Tone } from '@selarikru/ui';
import { isRecordedMerge } from '../../office/model.ts';
import { workerIdentity } from '../../features/team/identity.ts';

/**
 * The activity feed: the latest things the snapshot itself records, each with the time it carries. It is read from the current snapshot,
 * not a log, so it shows each task's and attempt's latest step, not every step it took.
 */
export interface ActivityItem {
  readonly id: string;
  readonly at: string;
  readonly glyph: string;
  readonly tone: Tone;
  readonly text: string;
}

const STATUS: Readonly<Record<TaskView['status'], { word: string; glyph: string; tone: Tone }>> = {
  planned: { word: 'planned', glyph: '+', tone: 'neutral' },
  ready: { word: 'queued', glyph: '▸', tone: 'neutral' },
  running: { word: 'running', glyph: '●', tone: 'active' },
  awaiting_approval: { word: 'needs you', glyph: '▲', tone: 'warning' },
  blocked: { word: 'blocked', glyph: '‖', tone: 'warning' },
  verifying: { word: 'verifying', glyph: '◎', tone: 'active' },
  verified: { word: 'verified, awaiting merge', glyph: '✓', tone: 'success' },
  merged: { word: 'merged', glyph: '⇢', tone: 'success' },
  failed: { word: 'failed', glyph: '✗', tone: 'danger' },
  cancelled: { word: 'cancelled', glyph: '–', tone: 'neutral' },
  superseded: { word: 'superseded', glyph: '–', tone: 'neutral' },
};

/** Pull request states that are not what they look like: only `merged` is a recorded merge. Same words as Evidence. */
const PR_STATUS: Readonly<Record<string, string>> = {
  merged_sha_mismatch: 'merged a commit that is not the verified one; no merge is recorded',
  stale_candidate: "no longer holds the run's candidate",
};

const OUTCOME: Readonly<Record<string, string>> = { succeeded: 'finished', failed: 'failed', cancelled: 'was cancelled', interrupted: 'was interrupted' };

const by = (name: string | null): string => (name ? `${name}: ` : '');

export function recentActivity(snapshot: ProjectViewSnapshot, limit: number): readonly ActivityItem[] {
  const title = (taskId: string | null): string => (taskId ? snapshot.tasks[taskId]?.title ?? taskId : 'a task');
  // H11: who did it, as "<Name> · <Role>" when the owner named the worker.
  const who = (workerId: string | null | undefined, taskId: string | null): string | null => {
    if (!workerId) return null;
    const id = workerIdentity(snapshot, workerId, taskId ? snapshot.tasks[taskId]?.role ?? null : null);
    return id.name ? id.label : null;
  };
  const items: ActivityItem[] = [];
  for (const t of Object.values(snapshot.tasks)) {
    const s = STATUS[t.status];
    items.push({ id: `task:${t.taskId}`, at: t.enteredStatusAt, glyph: s.glyph, tone: s.tone, text: `${t.title ?? t.taskId}: ${s.word}` });
  }
  for (const a of Object.values(snapshot.attempts)) {
    if (a.endedAt) items.push({ id: `attempt:${a.attemptId}`, at: a.endedAt, glyph: a.outcome === 'succeeded' ? '✓' : '✕', tone: a.outcome === 'succeeded' ? 'success' : a.outcome === 'failed' ? 'danger' : 'neutral', text: `${by(who(a.runnerId, a.taskId))}Attempt ${a.number} on ${title(a.taskId)} ${OUTCOME[a.outcome] ?? a.outcome}` });
    else items.push({ id: `attempt:${a.attemptId}`, at: a.startedAt, glyph: '●', tone: 'active', text: `${by(who(a.runnerId, a.taskId))}Attempt ${a.number} started on ${title(a.taskId)}` });
  }
  // H11: the Project Manager's assignments, each under the accepted plan revision that allowed it.
  for (const t of Object.values(snapshot.tasks)) {
    const d = t.delegation;
    if (!d) continue;
    const to = who(d.workerId, t.taskId) ?? d.workerId;
    const byPm = d.actor === 'agent';
    items.push({ id: `delegation:${t.taskId}`, at: d.at, glyph: '✉', tone: 'active', text: `${t.title ?? t.taskId}: assigned to ${to}${byPm ? ` by the Project Manager under your accepted plan rev ${d.planRevision}` : ` under plan rev ${d.planRevision}`}` });
  }
  for (const h of snapshot.approvalHistory) {
    if (!h.resolvedAt) continue;
    items.push({ id: `approval:${h.approvalId}`, at: h.resolvedAt, glyph: h.outcome === 'granted' ? '✓' : '✕', tone: h.outcome === 'granted' ? 'success' : 'neutral', text: `Approval ${h.outcome} for ${title(h.taskId)}` });
  }
  for (const c of snapshot.changeRequests) {
    if (!c.observedAt) continue;
    const merged = isRecordedMerge(c);
    const said = PR_STATUS[c.status];
    const tone = merged ? 'success' : said ? 'warning' : 'active';
    items.push({ id: `pr:${c.prNumber}`, at: c.observedAt, glyph: merged ? '⇢' : said ? '!' : '⇡', tone, text: `Pull request #${c.prNumber} ${merged ? 'was merged' : said ?? `is ${c.status}`}` });
  }
  return items.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, limit);
}
