import { redactSecrets } from './redact.ts';

/** The owner's pull request description: a title line and the agent's body as the owner edited them. */
export const PR_DESCRIPTION_MAX_CHARS = 6_000;

/** The description as it may be sent: secret-shaped values redacted, trimmed, capped. Null when nothing is left. */
export function ownerPrDescription(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const text = redactSecrets(raw).replace(/\r\n?/g, '\n').trim();
  return text === '' ? null : text.slice(0, PR_DESCRIPTION_MAX_CHARS);
}
