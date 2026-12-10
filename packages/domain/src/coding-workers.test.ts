import { describe, expect, it } from 'vitest';
import { codingAgentLabel } from './index.ts';

describe('the coding agent label', () => {
  it('names a v1 apply attempt neutrally, and a coding agent by harness and model', () => {
    expect(codingAgentLabel({ provider: 'selarikru', model: 'apply-proposal' }, null)).toBe('Applied an accepted change (no model)');
    expect(codingAgentLabel({ provider: 'anthropic', model: 'claude-sonnet-5-5' }, { label: 'Claude', harnessVersion: '2.1.0' })).toBe('Claude 2.1.0 claude-sonnet-5-5');
  });
});
