import { describe, expect, it, vi } from 'vitest';
import { CommandNotSent } from '../../shell/projection-store.ts';
import { NETWORK_MESSAGE, NOT_SENT_MESSAGE } from '../decisions/copy.ts';
import { sendCommand } from './context.tsx';

const port = (execute: () => Promise<unknown>) => ({ execute: vi.fn(execute) as never, refresh: vi.fn(), resync: vi.fn() });
const intent = { command: 'setting.set', expectedRevision: 1, args: {} } as never;

describe('sending one owner command', () => {
  it('an accepted command refreshes and says ok; it carries a fresh idempotency key', async () => {
    const h = port(async () => ({ accepted: true }));
    expect(await sendCommand(h, intent)).toEqual({ ok: true });
    expect(h.refresh).toHaveBeenCalledOnce();
    expect((h.execute as unknown as { mock: { calls: [{ idempotencyKey: string }][] } }).mock.calls[0]![0].idempotencyKey).toMatch(/^h4-/);
  });

  it('a refusal that means the screen was stale asks for a fresh snapshot; any other refusal does not', async () => {
    const stale = port(async () => ({ accepted: false, rejection: 'run_closed' }));
    const r = await sendCommand(stale, intent);
    expect(r.ok).toBe(false);
    expect(stale.resync).toHaveBeenCalledOnce();
    const other = port(async () => ({ accepted: false, rejection: 'name_taken' }));
    expect(await sendCommand(other, intent)).toEqual({ ok: false, text: expect.stringMatching(/Another worker already has this name/) });
    expect(other.resync).not.toHaveBeenCalled();
  });

  it('not sent and a network failure read as different words', async () => {
    expect(await sendCommand(port(async () => { throw new CommandNotSent(); }), intent)).toEqual({ ok: false, text: NOT_SENT_MESSAGE });
    expect(await sendCommand(port(async () => { throw new Error('offline'); }), intent)).toEqual({ ok: false, text: NETWORK_MESSAGE });
  });
});
