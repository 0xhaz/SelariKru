import { describe, expect, it } from 'vitest';
import { codingAgentLabel } from './index.ts';

describe('the coding agent label', () => {
  it('names the apply worker without a model', () => {
    expect(codingAgentLabel({ provider: 'selarikru', model: 'apply-proposal' }, null)).toBe('Applies accepted changes (no model)');
    expect(codingAgentLabel({ provider: 'anthropic', model: 'claude-sonnet-5-5' }, { label: 'Claude', harnessVersion: '2.1.0' })).toBe('Claude 2.1.0 claude-sonnet-5-5');
  });
});
