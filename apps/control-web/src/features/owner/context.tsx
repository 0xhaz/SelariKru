import { createContext, useContext } from 'react';
import type { AuthorizedViewCommand, CommandReceipt, ProjectViewSnapshot } from '@selarikru/view-protocol';
import { CommandNotSent, type HandoverPort } from '../../shell/projection-store.ts';
import { NETWORK_MESSAGE, NOT_SENT_MESSAGE, rejectionView } from '../decisions/copy.ts';
import type { OwnerCommands } from './commands.ts';

/** What the owner's actions read: the snapshot (display only), the command path and the owner commands. Moved out of the hybrid feature (T1.2b). */
export interface OwnerValue {
  readonly projectId: string;
  readonly snapshot: ProjectViewSnapshot | null;
  readonly live: boolean;
  readonly mode: 'mock' | 'live';
  readonly execute: (command: AuthorizedViewCommand) => Promise<CommandReceipt>;
  readonly refresh: () => void;
  readonly resync: () => void;
  /** Read before a replan, to say if it would close an open handover. Null: the source has none. */
  readonly handover: HandoverPort | null;
  /** Null: the source has no owner commands. */
  readonly commands: OwnerCommands | null;
}

const Ctx = createContext<OwnerValue | null>(null);
export const OwnerProvider = Ctx.Provider;
export const useOwner = (): OwnerValue | null => useContext(Ctx);

export type SendResult = { readonly ok: true } | { readonly ok: false; readonly text: string };

/** Sends one owner command and says what happened in words. A refusal that means the screen was stale asks for a fresh snapshot. */
export async function sendCommand(h: Pick<OwnerValue, 'execute' | 'resync' | 'refresh'>, intent: Omit<AuthorizedViewCommand, 'idempotencyKey'>): Promise<SendResult> {
  try {
    const receipt = await h.execute({ ...intent, idempotencyKey: `h4-${crypto.randomUUID()}` } as AuthorizedViewCommand);
    if (receipt.accepted) {
      h.refresh();
      return { ok: true };
    }
    const v = rejectionView(receipt.rejection);
    if (v.changed) h.resync();
    return { ok: false, text: v.text };
  } catch (e) {
    return { ok: false, text: e instanceof CommandNotSent ? NOT_SENT_MESSAGE : NETWORK_MESSAGE };
  }
}
