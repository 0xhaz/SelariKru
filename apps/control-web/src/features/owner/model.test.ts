import { describe, expect, it } from 'vitest';
import {
  acceptBlocker, acceptRoundFor, patchAcceptBlocker, patchAcceptRefusal, patchReceiptText, proposalAttribution, refusalText, replanConfirm, revisionRefusal,
} from './model.ts';

describe('refusals in plain words', () => {
  it('names each refusal the brief lists, and never shows a bare code', () => {
    expect(refusalText('input_too_large_for_device')).toMatch(/too large for the model on this device/i);
    expect(refusalText('route_changed_in_queue')).toMatch(/changed while .* waiting/i);
    expect(refusalText('secret_in_input')).toMatch(/secret/i);
    expect(refusalText('cloud_source_without_approval')).toMatch(/cloud answer/i);
    expect(refusalText('cloud_not_granted_for_label')).toMatch(/may not go to the cloud/i);
    expect(refusalText('device_unavailable')).toMatch(/not ready/i);
    expect(refusalText('route_fetch_failed')).toMatch(/could not be read/i);
    expect(refusalText('context_destination_refused')).toMatch(/keeps its AI steps on this device/i);
    expect(refusalText('task_spec_unreadable')).toMatch(/spec/i);
    // H9: the hosted demo's cloud call cap pauses the step, it is not an error.
    expect(refusalText('cloud_quota')).toMatch(/Cloud calls left in this demo: 0.*Paused AI work/);
    // H9 fix round 3: a 429 from the cloud.
    expect(refusalText('cloud_rate_limited')).toMatch(/^The cloud said its quota or rate limit is reached.*Paused AI work/);
    expect(refusalText('something_new')).toMatch(/stopped/i);
    for (const code of ['input_too_large_for_device', 'route_changed_in_queue', 'secret_in_input', 'cloud_source_without_approval', 'something_new']) expect(refusalText(code)).not.toMatch(/_/);
  });
});

describe('accepting criteria through the replan path', () => {
  it('accepting criteria needs a replannable task, an unlocked result, a source that can replan and a live connection', () => {
    const ok = { status: 'ready' as const, locked: false, canRevise: true, live: true };
    expect(acceptBlocker(ok)).toBeNull();
    for (const status of ['planned', 'blocked', 'awaiting_approval'] as const) expect(acceptBlocker({ ...ok, status })).toBeNull();
    for (const status of ['running', 'verifying', 'verified', 'merged', 'failed', 'cancelled', 'superseded'] as const) expect(acceptBlocker({ ...ok, status })).toMatch(new RegExp(`${status.replace('_', ' ')}.*cannot take a new revision`, 'i'));
    expect(acceptBlocker({ ...ok, locked: true })).toMatch(/restricted/i);
    expect(acceptBlocker({ ...ok, canRevise: false })).toMatch(/cannot take a plan revision/i);
    expect(acceptBlocker({ ...ok, live: false })).toMatch(/live/i);
  });

  it('says what a replan does, and asks first when it withdraws an approval or closes a handover', () => {
    expect(replanConfirm({ pendingApproval: false, openHandover: false }).confirm).toBeNull();
    const both = replanConfirm({ pendingApproval: true, openHandover: true });
    expect(both.consequence).toMatch(/back to planned/i);
    expect(both.consequence).toMatch(/pending approvals .* withdrawn/i);
    expect(both.consequence).toMatch(/handover .* closes/i);
    expect(both.consequence).toMatch(/cost cap/i);
    expect(both.consequence).not.toMatch(/nothing else/i);
    expect(both.confirm?.title).toMatch(/replan/i);
    expect(replanConfirm({ pendingApproval: false, openHandover: true }).confirm?.consequence).toMatch(/handover/i);
  });

  it('a refused revision reads in plain words, by the refusal\'s code', () => {
    expect(revisionRefusal('stale_revision: the plan moved')).toMatch(/plan changed since/i);
    expect(revisionRefusal('task_not_replannable: a running task')).toMatch(/cannot take a new revision/i);
    expect(revisionRefusal('route_locked_restricted: x')).toMatch(/restricted/i);
    for (const code of ['plan_invalid', 'path_not_allowed', 'criteria_not_covered', 'roles_not_covered', 'plan_over_run_budget', 'policy_denied']) {
      const text = revisionRefusal(`${code}: server words`);
      expect(text, code).toMatch(/not recorded/i);
      expect(text, code).not.toMatch(/try again|trying again|retry/i);
      expect(text, code).not.toBe(revisionRefusal('something odd'));
    }
    expect(new Set(['plan_invalid', 'path_not_allowed', 'criteria_not_covered', 'roles_not_covered', 'plan_over_run_budget', 'policy_denied'].map((c) => revisionRefusal(`${c}: x`))).size).toBe(6);
    expect(revisionRefusal('something odd')).toMatch(/not recorded/i);
    expect(revisionRefusal('something odd')).not.toMatch(/safe|will work/i);
  });
});

describe('accepting a patch for the apply worker (H5)', () => {
  const base = { status: 'ready' as const, locked: false, canAccept: true, live: true, recorded: true, checked: true };
  it('says why Accept and apply is off, restricted first', () => {
    expect(patchAcceptBlocker(base)).toBeNull();
    expect(patchAcceptBlocker({ ...base, locked: true })).toBe('Restricted work is applied by the local runner on this device. This proposal stays here and is not sent.');
    expect(patchAcceptBlocker({ ...base, recorded: false })).toMatch(/not recorded/);
    expect(patchAcceptBlocker({ ...base, status: 'verified' })).toMatch(/A verified task is not waiting to start/);
    expect(patchAcceptBlocker({ ...base, canAccept: false })).toMatch(/cannot apply/);
    expect(patchAcceptBlocker({ ...base, live: false })).toMatch(/live/);
  });

  it('reads each refusal in its own words, and the fallback promises no retry', () => {
    expect(patchAcceptRefusal('proposal_restricted: x')).toBe('Restricted work is applied by the local runner on this device. Nothing was sent.');
    expect(patchAcceptRefusal('proposal_refused: the proposal did not pass the server\'s checks: base_mismatch')).toMatch(/base commit/);
    expect(patchAcceptRefusal('route_record_missing: x')).toMatch(/where this call ran/);
    expect(patchAcceptRefusal('task_not_applicable: x')).toMatch(/not waiting to start/);
    expect(patchAcceptRefusal('stale_revision: x')).toMatch(/newer revision/);
    expect(patchAcceptRefusal('something else')).toBe('The change was not accepted.');
  });
});

describe('what an accept says, by where the proposal is now (I1, M3)', () => {
  const r = (state: string, over: Record<string, unknown> = {}) => ({ proposalId: 'p', taskId: 't', revision: 1, digest: 'a'.repeat(64), fileCount: 2, state, round: 1, lastFailure: null, simulated: false, ...over }) as never;
  it('a failed apply says why and offers to accept again; a waiting or applied one says so and offers nothing', () => {
    expect(patchReceiptText(r('failed', { lastFailure: 'tests_failed: pnpm run test exited with code 1' }))).toEqual({ text: 'The last apply failed: tests failed (pnpm run test exited with code 1). Accept again to retry.', again: true });
    expect(patchReceiptText(r('superseded'))).toMatchObject({ again: true });
    expect(patchReceiptText(r('accepted'))).toEqual({ text: 'Accepted: 2 files. The task waits for the runner, which applies them with no model, then builds, tests and verifies the result.', again: false });
    expect(patchReceiptText(r('accepted', { round: 2 }))).toMatchObject({ text: expect.stringMatching(/^Accepted again \(round 2\)/) });
    expect(patchReceiptText(r('applying'))).toMatchObject({ text: 'The runner is applying it now.', again: false });
    expect(patchReceiptText(r('applied'))).toMatchObject({ again: false });
    expect(patchReceiptText(r('accepted', { simulated: true }))).toMatchObject({ text: expect.stringMatching(/^Accepted in the demo: 2 files/) });
  });
});

describe('the accept round comes from the server (m6)', () => {
  const r = (state: string, round: number) => ({ proposalId: 'p', taskId: 't', revision: 1, digest: 'a'.repeat(64), fileCount: 1, state, round, lastFailure: null, simulated: false }) as never;
  it('a first accept is round 1; accepting again after a failure or a replacement is the next round; anything else reads the current round', () => {
    expect(acceptRoundFor(null)).toBe(1);
    expect(acceptRoundFor(r('failed', 2))).toBe(3);
    expect(acceptRoundFor(r('superseded', 1))).toBe(2);
    expect(acceptRoundFor(r('accepted', 2))).toBe(2);
    expect(acceptRoundFor(r('applying', 1))).toBe(1);
  });
});

describe('who a proposal says it came from (H7)', () => {
  it('names where a proposal came from, never as fact: device, cloud, a fallback, or unknown', () => {
    expect(proposalAttribution('ON_DEVICE', false)).toBe('Suggested by Gemini Nano on this device');
    expect(proposalAttribution('IN_CLOUD', false)).toBe('Suggested by Gemini (cloud)');
    expect(proposalAttribution('IN_CLOUD', true)).toBe('Suggested by Gemini (cloud), after falling back from this device');
    expect(proposalAttribution('ON_DEVICE', true)).toBe('Suggested by Gemini Nano on this device, after falling back from the cloud');
    expect(proposalAttribution('UNKNOWN', null)).toBe('Suggested by Gemini; where it ran was not shown');
  });

  it('demo output never names Gemini', () => {
    expect(proposalAttribution('ON_DEVICE', false, true)).toBe('Simulated in the demo; no model ran');
    expect(proposalAttribution('IN_CLOUD', true, true)).toBe('Simulated in the demo; no model ran');
  });
});
