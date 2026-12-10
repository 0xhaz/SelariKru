import { createStore, type StoreApi } from 'zustand/vanilla';
import { useStore } from 'zustand';

/**
 * The pull request description per run, which an approval sends with it (DecisionsView, `withPrBody`). Kept in this tab's memory only, never stored. `from` is the
 * proposal it came from, when one wrote it: the task and its call's route record, which the server judges before sending it (fix round 4). Moved out of the hybrid
 * feature's results (T1.2b).
 */
export interface PrBodies {
  readonly prBody: Readonly<Record<string, string>>;
  readonly prBodyFrom: Readonly<Record<string, { readonly taskId: string; readonly routeRecordId: string }>>;
  /** `from` omitted keeps the one already set (the owner editing the text). */
  setPrBody(runId: string, body: string, from?: { readonly taskId: string; readonly routeRecordId: string }): void;
}

export const prBodies: StoreApi<PrBodies> = createStore<PrBodies>()((set) => ({
  prBody: {},
  prBodyFrom: {},
  setPrBody: (runId, body, from) => set((s) => ({ prBody: { ...s.prBody, [runId]: body }, prBodyFrom: from ? { ...s.prBodyFrom, [runId]: from } : s.prBodyFrom })),
}));

export const usePrBodies = <T,>(pick: (s: PrBodies) => T): T => useStore(prBodies, pick);
