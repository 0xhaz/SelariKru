import { describe, expect, it } from 'vitest';
import {
  acceptBlocker, proposalAttribution, refusalText, replanConfirm, revisionRefusal,
} from './model.ts';

describe('refusals in plain words', () => {
  it('names each refusal in plain words, and never shows a bare code', () => {
    expect(refusalText('secret_in_input')).toMatch(/secret/i);
    expect(refusalText('task_spec_unreadable')).toMatch(/spec/i);
    expect(refusalText('context_unavailable')).toMatch(/could not be read/i);
    expect(refusalText('something_new')).toMatch(/stopped/i);
    expect(refusalText(null)).toBe('The call was stopped.');
    for (const code of ['secret_in_input', 'task_spec_unreadable', 'context_unavailable', 'something_new']) expect(refusalText(code)).not.toMatch(/_/);
  });

  it('V1: the browser inference refusals (device, cloud, route, offline queue, demo quota) are gone, so their codes read as the plain fallback', () => {
    for (const code of ['device_unavailable', 'cloud_quota', 'cloud_rate_limited', 'offline', 'route_fetch_failed', 'cloud_not_granted_for_label']) expect(refusalText(code)).toBe('The call was stopped before it ran.');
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

describe('who a proposal says it came from (H7)', () => {
  it('names no model or provider: an AI agent suggested it', () => {
    expect(proposalAttribution()).toBe('Suggested by an AI agent');
  });

  it('demo output says no model ran', () => {
    expect(proposalAttribution(true)).toBe('Simulated in the demo; no model ran');
  });
});
