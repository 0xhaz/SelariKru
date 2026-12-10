import { createContext, useContext, useEffect, useState } from 'react';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { useStore } from 'zustand';
import type { AuthorizedViewCommand, CommandReceipt, ProjectViewSnapshot } from '@selarikru/view-protocol';
import type { HandoverPort } from '../../shell/projection-store.ts';
import type { AgentsOutcome, AgentsPort, InFlightCall } from './agents.ts';
import type { CheckpointEngine } from '../checkpoints/engine.ts';
import type { AgentActionKind, BrowserInputs } from './model.ts';

/** What the "Runs on" control and the agent actions read: the snapshot (display only), the owner's commands and the task agents. */
export interface HybridValue {
  readonly projectId: string;
  readonly snapshot: ProjectViewSnapshot | null;
  readonly live: boolean;
  readonly mode: 'mock' | 'live';
  readonly execute: (command: AuthorizedViewCommand) => Promise<CommandReceipt>;
  readonly refresh: () => void;
  readonly resync: () => void;
  readonly agents: AgentsPort | null;
  readonly browser: BrowserInputs;
  /** Read before a replan, to say if it would close an open handover. Null: the source has none. */
  readonly handover: HandoverPort | null;
  /** H12: the AI step checkpoints (the offline queue). Null: no task agents. */
  readonly checkpoints?: CheckpointEngine | null;
}

const Ctx = createContext<HybridValue | null>(null);
export const HybridProvider = Ctx.Provider;
export const useHybrid = (): HybridValue | null => useContext(Ctx);

/** The browser's own word on whether it is online. Feeds the suggestion only; it never routes a call. */
export function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  useEffect(() => {
    const on = (): void => setOnline(true);
    const off = (): void => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

/** The agents' calls in flight, for the office. */
export function useInFlight(agents: AgentsPort | null): readonly InFlightCall[] {
  const [calls, setCalls] = useState<readonly InFlightCall[]>(() => agents?.inFlight() ?? []);
  useEffect(() => {
    if (!agents) return;
    setCalls(agents.inFlight());
    return agents.onInFlight(setCalls);
  }, [agents]);
  return calls;
}

// Moved to features/owner (T1.2b).
export { sendCommand, type SendResult } from '../owner/context.tsx';

// ---- results, held in memory only ---------------------------------------------------------------------------------------------

/** One step's latest result. Kept in this tab's memory only: never stored, so a restricted result never leaves the device this way. */
export type StepResult =
  | { readonly phase: 'running' }
  | { readonly phase: 'done'; readonly outcome: AgentsOutcome };

export interface HybridResults {
  readonly results: Readonly<Record<string, StepResult>>;
  set(key: string, r: StepResult | null): void;
}

export const resultKey = (taskId: string, kind: AgentActionKind): string => `${taskId}|${kind}`;

export const hybridResults: StoreApi<HybridResults> = createStore<HybridResults>()((set) => ({
  results: {},
  set: (key, r) => set((s) => {
    const next = { ...s.results };
    if (r === null) delete next[key];
    else next[key] = r;
    return { results: next };
  }),
}));

export const useHybridResults = <T,>(pick: (s: HybridResults) => T): T => useStore(hybridResults, pick);
