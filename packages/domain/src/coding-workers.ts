import { isApplyAssignment, APPLY_WORKER_LABEL } from './apply.ts';

/**
 * Which coding workers this build launches. `off` (the default, and the hackathon build): only `apply_proposal`, so no worker calls a model API; every AI step is the
 * browser's, through Firebase AI Logic. `claude_code`: Claude Code workers too, an integration outside Firebase AI Logic.
 */
export const CODING_WORKERS = ['off', 'claude_code'] as const;
export type CodingWorkers = (typeof CODING_WORKERS)[number];
export const DEFAULT_CODING_WORKERS: CodingWorkers = 'off';
export const CODING_WORKERS_OFF_LABEL = 'Not used in the hackathon build (outside Firebase AI Logic)';
export const parseCodingWorkers = (raw: string | undefined): CodingWorkers | null => (raw === undefined || raw.trim() === '' ? DEFAULT_CODING_WORKERS : (CODING_WORKERS as readonly string[]).includes(raw.trim()) ? (raw.trim() as CodingWorkers) : null);

/** The coding agent as the worker drawer names it. The apply worker has no model, and says so. */
export function codingAgentLabel(rec: { readonly provider: string; readonly model: string }, harness: { readonly label: string; readonly harnessVersion: string | null } | null | undefined): string {
  if (isApplyAssignment(rec)) return APPLY_WORKER_LABEL;
  return `${harness?.label ?? rec.provider}${harness?.harnessVersion ? ` ${harness.harnessVersion}` : ''} ${rec.model}`;
}
