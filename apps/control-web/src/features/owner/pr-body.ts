import { createStore, type StoreApi } from 'zustand/vanilla';
import { useStore } from 'zustand';

/**
 * The pull request description per run, which an approval sends with it (DecisionsView, `withPrBody`). Kept in this tab's memory only, never stored. It is the
 * owner's own text: it is sent as a plain `body`.
 */
export interface PrBodies {
  readonly prBody: Readonly<Record<string, string>>;
  setPrBody(runId: string, body: string): void;
}

export const prBodies: StoreApi<PrBodies> = createStore<PrBodies>()((set) => ({
  prBody: {},
  setPrBody: (runId, body) => set((s) => ({ prBody: { ...s.prBody, [runId]: body } })),
}));

export const usePrBodies = <T,>(pick: (s: PrBodies) => T): T => useStore(prBodies, pick);
