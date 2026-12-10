import { BrainBundleSchema, BrainClassificationSchema, strongerLabel, type BrainClassification } from '@selarikru/domain';
import type { PromptKind } from './catalog.ts';
import type { AgentBaseInput, AgentInputs, PmInput } from './inputs.ts';

/**
 * The whole-input label check, run before any prompt is built. A whole input (the task, the context bundle, the triage check output, the owner's question, the patch
 * request, the approved brief) cannot be filtered item by item, so its label decides whether the call may be built at all:
 * - secret: always refused;
 * - a missing or unknown label: always refused (a missing setting blocks);
 * - restricted: refused unless the caller passes `allowRestricted: true` (it does so only for a provider the project allows restricted data to reach).
 * The strongest label across the inputs decides. A refusal is a code only, never the content.
 */

export type LabelRefusal = 'label_secret' | 'label_missing' | 'label_unknown' | 'label_restricted_not_allowed';

export interface LabelOptions {
  /** Restricted inputs may be sent. Default false. Secret and unlabelled inputs are refused whatever this says. */
  readonly allowRestricted?: boolean;
}

/** The bundle's label by where it was built: a `local` bundle may hold restricted claims, so it is restricted; a `cloud` bundle's claims are at most internal. */
function bundleLabel(bundle: unknown): BrainClassification | null {
  if (bundle === null || bundle === undefined) return null;
  const b = BrainBundleSchema.safeParse(bundle);
  // Unreadable: the header refuses it with `context_bundle_unreadable`; it carries nothing into a prompt.
  if (!b.success) return null;
  if (b.data.destination !== 'cloud') return 'restricted';
  return b.data.claims.length === 0 ? null : 'internal';
}

/** Every whole-input label a call of this kind reads. `undefined` and `null` stand for a missing label. */
export function inputLabels<K extends PromptKind>(kind: K, input: AgentInputs[K] | AgentBaseInput): unknown[] {
  const labels: unknown[] = [input.task.classification];
  const b = bundleLabel(input.bundle);
  if (b !== null) labels.push(b);
  switch (kind) {
    case 'patch': {
      const i = input as AgentInputs['patch'];
      if (i.request?.trim()) labels.push(i.requestClassification);
      break;
    }
    case 'triage':
      labels.push((input as AgentInputs['triage']).check.classification);
      break;
    case 'pmAnswer':
    case 'pmDelegate':
      labels.push((input as PmInput).questionClassification);
      break;
    case 'pmPlan': {
      const i = input as AgentInputs['pmPlan'];
      labels.push(i.questionClassification);
      if (i.brief) labels.push(i.brief.classification);
      break;
    }
    default:
      break;
  }
  return labels;
}

/** Null: the call may be built. Otherwise the refusal code. Secret first, then a missing or unknown label, then restricted. */
export function labelRefusal(labels: readonly unknown[], opts: LabelOptions = {}): LabelRefusal | null {
  const known = labels.filter((l) => BrainClassificationSchema.safeParse(l).success);
  const strongest = known.reduce<BrainClassification>((acc, l) => strongerLabel(acc, l), 'public');
  if (strongest === 'secret') return 'label_secret';
  if (labels.some((l) => l === undefined || l === null)) return 'label_missing';
  if (known.length !== labels.length) return 'label_unknown';
  if (strongest === 'restricted' && opts.allowRestricted !== true) return 'label_restricted_not_allowed';
  return null;
}
