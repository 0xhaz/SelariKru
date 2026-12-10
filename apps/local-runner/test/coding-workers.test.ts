import { mkdir, mkdtemp, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runAttempt, type AttemptDeps } from '../src/attempt.ts';
import { writeCheckedFiles } from '../src/checkpoint.ts';
import { harnessReportFor } from '../src/loop.ts';
import { runnerWiring } from '../src/wiring.ts';
import { makeWorld, type World } from './world.ts';

/** Kept from the apply tests when the browser apply path went (T1.4b): coding workers off, the binary's wiring, and the checked writer the handover still uses. */

let w: World | null = null;
afterEach(async () => {
  await w?.cleanup();
  w = null;
});

const CLAUDE = { provider: 'anthropic', harnessVersion: '2.1.0', models: ['claude-sonnet-5-5'] };

describe('coding workers off (H5/H6)', () => {
  it('a lease for a model harness is refused before any sandbox exists: no claude or sbx-claude process starts', async () => {
    w = await makeWorld({});
    const deps: AttemptDeps = {
      api: w.api, runtime: w.runtime, artifacts: w.artifacts, workRoot: w.workRoot, repos: { proj1: w.repo },
      heartbeatMs: 20, maxMissedHeartbeats: 3, cpus: 2, memoryMiB: 4096, log: (l) => w!.logs.push(l), codingWorkers: 'off',
    };
    expect((await runAttempt(deps, w.lease)).outcome).toBe('blocked');
    expect((w.api.published[0] as { reason: string }).reason).toMatch(/^coding_workers_off/);
    expect(w.sbx.calls).toEqual([]);
    expect(w.sbx.streams).toHaveLength(0);
  });

  it('nothing is reported and the Claude probe is never run; with Claude Code on, the probe is the whole report', async () => {
    const probe = vi.fn(async () => [CLAUDE]);
    expect(await harnessReportFor('off', probe)()).toEqual([]);
    expect(probe).not.toHaveBeenCalled();
    expect(await harnessReportFor('claude_code', probe)()).toEqual([CLAUDE]);
  });
});

describe('the writer\'s own escape guard (H5 fix round 1)', () => {
  it('refuses a parent segment, an absolute path and a linked ancestor, and writes nothing when any target is refused', async () => {
    const root = await mkdtemp(join(tmpdir(), 'writer-'));
    const ws = join(root, 'ws');
    await mkdir(join(ws, 'src'), { recursive: true });
    await mkdir(join(root, 'outside'));
    await symlink(join(root, 'outside'), join(ws, 'src/link'));
    const bytes = Buffer.from('x\n');
    expect(await writeCheckedFiles(ws, [{ path: '../escape.ts', bytes, mode: 'keep' }])).toMatchObject({ ok: false });
    expect(await writeCheckedFiles(ws, [{ path: '/etc/escape.ts', bytes, mode: 'keep' }])).toMatchObject({ ok: false });
    expect(await writeCheckedFiles(ws, [{ path: 'src/ok.ts', bytes, mode: 'keep' }, { path: 'src/link/evil.ts', bytes, mode: 'keep' }])).toMatchObject({ ok: false, detail: 'src/link/evil.ts would be written through a link' });
    await writeFile(join(ws, 'src/file'), 'f');
    expect(await writeCheckedFiles(ws, [{ path: 'src/file/x.ts', bytes, mode: 'keep' }])).toMatchObject({ ok: false });
    for (const p of [join(root, 'escape.ts'), join(root, 'outside', 'evil.ts'), join(ws, 'src/ok.ts')]) expect(await stat(p).then(() => true, () => false), p).toBe(false);
  });
});

describe('the runner binary\'s default wiring (H5 fix round 1)', () => {
  it('with no SELARIKRU_CODING_WORKERS, coding workers are off: no model harness, no probe, nothing reported', async () => {
    const probe = vi.fn(async () => [CLAUDE]);
    const off = runnerWiring({}, probe);
    expect(off.codingWorkers).toBe('off');
    expect(off.harnesses).toEqual([]);
    expect(await off.harnessReport()).toEqual([]);
    expect(probe).not.toHaveBeenCalled();
    expect(runnerWiring({ SELARIKRU_CODING_WORKERS: '' }, probe).codingWorkers).toBe('off');
    expect(runnerWiring({ SELARIKRU_CODING_WORKERS: 'claude_code' }, probe).harnesses.map((h) => h.provider)).toEqual(['anthropic']);
    expect(() => runnerWiring({ SELARIKRU_CODING_WORKERS: 'yes' }, probe)).toThrow(/off.*claude_code/);
  });
});
