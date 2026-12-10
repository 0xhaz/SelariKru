/**
 * The onboarding instructions and schemas the brief and criteria agents reuse. Plain JSON Schema objects: any provider that takes a JSON Schema for structured output
 * (Claude Code `--json-schema`, Codex `--output-schema`) can take them as they are.
 */

/** The onboarding operations the brief and criteria agents reuse. */
export const ONBOARDING_OPERATIONS = ['draftBrief', 'suggestCriteria'] as const;
export type OnboardingOperation = (typeof ONBOARDING_OPERATIONS)[number];

export type JsonSchema = Record<string, unknown>;

const criterion = {
  type: 'object',
  additionalProperties: false,
  required: ['requirementId', 'text'],
  properties: {
    requirementId: { type: 'string' },
    text: { type: 'string', minLength: 1, maxLength: 400 },
  },
};

const criteria = { type: 'array', minItems: 1, maxItems: 8, items: criterion };

/** Base schemas. `requirementId(s)` is narrowed per request by `narrowSchema`; never sent un-narrowed. */
const SCHEMAS: Record<OnboardingOperation, JsonSchema> = {
  draftBrief: {
    type: 'object',
    additionalProperties: false,
    required: ['summary', 'acceptanceCriteria'],
    properties: { summary: { type: 'string', minLength: 1, maxLength: 400 }, acceptanceCriteria: criteria },
  },
  suggestCriteria: {
    type: 'object',
    additionalProperties: false,
    required: ['acceptanceCriteria'],
    properties: { acceptanceCriteria: criteria },
  },
};

const SYSTEM_INSTRUCTIONS: Record<OnboardingOperation, string> = {
  draftBrief:
    'Draft a concise summary and 1–8 testable acceptance criteria using only the supplied scope. Return JSON matching the schema. Use the supplied requirement IDs. Do not add mandatory integrations, accounts or new features.',
  suggestCriteria:
    'Suggest 1–8 testable acceptance criteria using only the supplied scope. Return JSON matching the schema. Use the supplied requirement IDs. Do not add mandatory integrations, accounts or new features.',
};

export function systemInstructionFor(op: OnboardingOperation): string {
  return SYSTEM_INSTRUCTIONS[op];
}

/** Deep copy of the operation's schema with every requirementId(s) enum narrowed to the allowed IDs. */
export function narrowSchema(op: OnboardingOperation, allowedIds: readonly string[]): JsonSchema {
  const copy = structuredClone(SCHEMAS[op]);
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (node === null || typeof node !== 'object') return;
    const o = node as Record<string, unknown>;
    for (const [k, v] of Object.entries(o)) {
      if (k === 'requirementId' && v && typeof v === 'object') (v as JsonSchema)['enum'] = [...allowedIds];
      else if (k === 'requirementIds' && v && typeof v === 'object') {
        ((v as JsonSchema)['items'] as JsonSchema)['enum'] = [...allowedIds];
      } else walk(v);
    }
  };
  walk(copy);
  return copy;
}
