/**
 * Which coding workers this build launches. `off` (the default): no AI provider is connected, so no coding worker is assigned and a task waits (`no_ai_provider`).
 * `claude_code`: Claude Code workers, through the harness adapter.
 */
export const CODING_WORKERS = ['off', 'claude_code'] as const;
export type CodingWorkers = (typeof CODING_WORKERS)[number];
export const DEFAULT_CODING_WORKERS: CodingWorkers = 'off';
export const CODING_WORKERS_OFF_LABEL = 'No AI provider connected';
export const parseCodingWorkers = (raw: string | undefined): CodingWorkers | null => (raw === undefined || raw.trim() === '' ? DEFAULT_CODING_WORKERS : (CODING_WORKERS as readonly string[]).includes(raw.trim()) ? (raw.trim() as CodingWorkers) : null);

/** v1's removed apply worker, as v1 attempts still record it. Nothing assigns it now. */
const LEGACY_APPLY = { provider: 'selarikru', model: 'apply-proposal' } as const;
/** A neutral name for a v1 apply attempt in history. */
export const LEGACY_APPLY_LABEL = 'Applied an accepted change (no model)';
export const isLegacyApplyRecord = (a: { readonly provider: string; readonly model: string } | null | undefined): boolean => a?.provider === LEGACY_APPLY.provider && a.model === LEGACY_APPLY.model;

/** The coding agent as the worker drawer names it. A v1 apply attempt had no model, and says so neutrally. */
export function codingAgentLabel(rec: { readonly provider: string; readonly model: string }, harness: { readonly label: string; readonly harnessVersion: string | null } | null | undefined): string {
  if (isLegacyApplyRecord(rec)) return LEGACY_APPLY_LABEL;
  return `${harness?.label ?? rec.provider}${harness?.harnessVersion ? ` ${harness.harnessVersion}` : ''} ${rec.model}`;
}
