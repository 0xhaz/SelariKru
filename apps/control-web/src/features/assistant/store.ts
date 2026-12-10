import { create } from 'zustand';
import type { ProposalOperation } from '@selarikru/domain';
import type { AssistantProposal, ProposalStatus } from './types.ts';

/** UI state for the assistant. Deliberately not persisted, and it never holds prompt text. */
export interface ResultMeta {
  readonly requestId: string;
  readonly operation: ProposalOperation;
  readonly status: ProposalStatus;
  readonly demo: boolean;
  readonly briefId: string;
  /** The run and scope this result was produced for. Handoff uses these, never the current form values. */
  readonly runId: string;
  readonly baseline: readonly string[];
  readonly proposal: AssistantProposal | null;
}

interface AssistantState {
  operation: ProposalOperation;
  briefId: string;
  generating: boolean;
  result: ResultMeta | null;
  set: (patch: Partial<Pick<AssistantState, 'operation' | 'briefId'>>) => void;
  setGenerating: (g: boolean) => void;
  setResult: (r: ResultMeta | null) => void;
  reset: () => void;
}

const INITIAL = {
  operation: 'suggestCriteria' as ProposalOperation,
  briefId: 'brief-01',
  generating: false,
  result: null as ResultMeta | null,
};

export const useAssistantStore = create<AssistantState>()((set) => ({
  ...INITIAL,
  set: (patch) => set(patch),
  setGenerating: (generating) => set({ generating }),
  setResult: (result) => set({ result }),
  reset: () => set({ ...INITIAL }),
}));
