import { describe, expect, it } from 'vitest';
import { PR_DESCRIPTION_MAX_CHARS, ownerPrDescription } from './index.ts';

describe('the owner\'s PR description', () => {
  it('redacts secrets and caps the owner description', () => {
    expect(ownerPrDescription('  Adds posting.\n\nkey ghp_abcdefghijklmnopqrstuvwxyz0123456789  ')).toBe('Adds posting.\n\nkey [REDACTED]');
    expect(ownerPrDescription('x'.repeat(PR_DESCRIPTION_MAX_CHARS + 10))!.length).toBe(PR_DESCRIPTION_MAX_CHARS);
    expect(ownerPrDescription('   ')).toBeNull();
    expect(ownerPrDescription(undefined)).toBeNull();
  });
});
