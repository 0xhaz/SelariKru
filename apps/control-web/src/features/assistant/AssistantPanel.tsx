import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { errorCodeOf, type AssistRequest, type AssistantProposal, type InferenceMode, type RestrictedDraftHold } from '@selarikru/inference-firebase-web';
import { validateProposal, type ProposalValidation } from '@selarikru/domain';
import { demoProposal } from './demo.ts';
import { briefById } from './fixtures.ts';
import { HandoffPanel } from './HandoffPanel.tsx';
import { InferenceIndicator } from './InferenceIndicator.tsx';
import { ModelCard } from './ModelCard.tsx';
import { OutputView } from './OutputView.tsx';
import { buildPolicy } from './policy.ts';
import { RequestForm, type Target } from './RequestForm.tsx';
import { useAssistantStore, type ResultMeta } from './store.ts';
import type { AssistantApi, AssistantPort } from './types.ts';
import { Chip } from './ui.tsx';
import { NoProvider } from '../providers/NoProvider.tsx';

export interface AssistantPanelProps {
  /** V1: always null. The request form then offers only the canned demo output (no model call), and says no AI provider is connected. */
  readonly adapter: AssistantPort | null;
  /** Null when no control API URL is configured: handoff is then disabled. */
  readonly api: AssistantApi | null;
  readonly hold: RestrictedDraftHold;
  readonly defaults?: { readonly projectId: string; readonly runId: string };
  /** The route recorded for this project at setup. When set, the assistant uses it and offers no other. */
  readonly recordedMode?: InferenceMode | null | undefined;
}

const ERROR_PROPOSAL = (op: AssistantProposal['operation'], ids: readonly string[], name: string, code: string | null): AssistantProposal => ({
  trust: 'untrusted_proposal', status: 'error', operation: op, data: null, requestId: 'none', requestedMode: null, observedSource: 'UNKNOWN',
  rawInferenceSource: null, model: { cloudModel: '', sdkVersion: '' }, timing: { totalMs: 0, firstOutputMs: null },
  usage: { status: 'unavailable', inputTokens: null, outputTokens: null, totalTokens: null }, validation: { status: 'not_run', errors: [] },
  payloadSha256: null, allowedRequirementIds: [...ids], blockedReason: null, errorName: name, errorCode: code,
});

export function AssistantPanel({ adapter, api, hold, defaults, recordedMode }: AssistantPanelProps) {
  const store = useAssistantStore();
  const { mode, operation, briefId, cloudPermitted, demo, result, set, setResult, setGenerating, setDownload, setReadiness } = store;
  const reqRef = useRef(0);
  const [target, setTarget] = useState<Target>({ projectId: defaults?.projectId ?? '', runId: defaults?.runId ?? '' });
  const [announce, setAnnounce] = useState('');
  // Arriving from a Decisions card: the run is filled in, and the task being replanned is named.
  const [replanFor, setReplanFor] = useState<{ runId: string; taskId: string | null } | null>(null);
  useEffect(() => {
    const read = (): void => {
      const params = new URLSearchParams(window.location.hash.split('?')[1] ?? '');
      const run = params.get('run');
      // The banner belongs to the link: a hash with no run is no longer replanning anything.
      if (!run) {
        setReplanFor(null);
        return;
      }
      setTarget((t) => ({ ...t, runId: run }));
      setReplanFor({ runId: run, taskId: params.get('task') });
    };
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);
  useEffect(() => {
    if (recordedMode) set({ mode: recordedMode });
  }, [recordedMode, set]);
  // V1: with no provider, the canned demo output (no model call) is the only draft there is.
  useEffect(() => {
    if (!adapter) set({ demo: true });
  }, [adapter, set]);
  const brief = briefById(briefId);
  const effectiveDemo = demo && !brief.restricted;
  const heldRef = useRef<string | null>(null);

  const refreshReadiness = useCallback(async () => {
    if (!adapter) return;
    try {
      setReadiness(await adapter.getReadiness());
    } catch {
      setReadiness({ device: 'unknown', cloudModel: '', sdkVersion: '' });
    }
  }, [adapter, setReadiness]);

  useEffect(() => {
    void refreshReadiness();
    return () => {
      reqRef.current++;
      if (heldRef.current) hold.discard(heldRef.current);
      // Leaving the screen (including sign-out) drops every result.
      useAssistantStore.getState().reset();
    };
  }, [refreshReadiness, hold]);

  const discard = useCallback(() => {
    reqRef.current++;
    setGenerating(false);
    if (heldRef.current) hold.discard(heldRef.current);
    heldRef.current = null;
    setResult(null);
  }, [hold, setResult, setGenerating]);

  // Changing the brief or the operation drops the previous result, including any held restricted draft.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    discard();
  }, [briefId, operation, demo, target.projectId, target.runId, discard]);

  async function onDownload(): Promise<void> {
    if (!adapter) return;
    setDownload({ phase: 'running', fraction: null });
    setAnnounce('Model download started');
    try {
      await adapter.downloadModel((fraction) => setDownload({ phase: 'running', fraction }));
      setDownload({ phase: 'idle' });
      setAnnounce('Model download finished');
    } catch {
      setDownload({ phase: 'failed' });
      setAnnounce('Model download failed');
    }
    await refreshReadiness();
  }

  async function onGenerate(): Promise<void> {
    discard();
    const myReq = reqRef.current;
    setGenerating(true);
    setAnnounce('Generating draft');
    const ids = brief.allowedRequirementIds;
    let p: AssistantProposal;
    if (effectiveDemo) {
      p = demoProposal(operation, ids);
    } else if (!adapter) {
      setGenerating(false);
      return;
    } else {
      const req: AssistRequest = {
        projectId: target.projectId,
        taskText: brief.taskText,
        allowedRequirementIds: ids,
        sources: [{ id: brief.id, classification: brief.classification }],
        policy: buildPolicy(mode, brief, cloudPermitted),
      };
      try {
        p = await adapter[operation](req);
      } catch (e) {
        p = ERROR_PROPOSAL(operation, ids, e instanceof Error ? e.name : 'Error', errorCodeOf(e));
      }
    }
    // A newer request, or a selection change, superseded this one: drop it.
    if (myReq !== reqRef.current) return;
    // Restricted output goes to the in-memory hold only. The store gets metadata.
    const draftId = brief.restricted && p.status === 'ok' ? `draft-${p.requestId}` : null;
    if (draftId) {
      hold.hold({ id: draftId, sourceClassifications: [brief.classification], proposal: p });
      heldRef.current = draftId;
    }
    const meta: ResultMeta = {
      requestId: p.requestId, operation, status: p.status, demo: effectiveDemo, restricted: brief.restricted, briefId: brief.id, runId: target.runId, baseline: [...ids],
      selectedMode: mode, requestedMode: p.requestedMode, observedSource: p.observedSource, rawInferenceSource: p.rawInferenceSource,
      totalMs: p.timing.totalMs, schemaStatus: p.validation.status, schemaErrors: p.validation.errors, blockedReason: p.blockedReason,
      errorName: p.errorName, errorCode: p.errorCode, cloudModel: p.model.cloudModel, sdkVersion: p.model.sdkVersion, draftId, proposal: brief.restricted ? null : p,
    };
    setResult(meta);
    setGenerating(false);
    setAnnounce(p.status === 'ok' ? 'Draft ready' : 'Request did not produce a draft');
    await refreshReadiness();
  }

  // Semantic checks run on the draft wherever it lives; restricted data is read from the hold at render time.
  const semantic: ProposalValidation | null = useMemo(() => {
    if (!result || result.status !== 'ok') return null;
    const data = result.restricted ? (result.draftId ? hold.get(result.draftId)?.proposal.data : undefined) : result.proposal?.data;
    if (data === undefined) return null;
    const b = briefById(result.briefId);
    return validateProposal(data, { operation: result.operation, allowedRequirementIds: b.allowedRequirementIds, forbiddenMandatoryScope: b.forbiddenMandatoryScope });
  }, [result, hold]);

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-mono text-mono text-muted">SelariKru</p>
          <h1 className="text-2xl font-semibold">Assistant</h1>
          <p className="mt-1 max-w-prose text-muted">Draft requirements on this device or in the cloud. Every draft says where it came from, and only a checked task plan reaches the workflow.</p>
        </div>
        {effectiveDemo ? <Chip tone="warning">Demo data</Chip> : null}
      </header>
      <p role="status" aria-live="polite" className="sr-only">{announce}</p>
      {replanFor ? <p data-testid="replan-context" className="mb-4 rounded-chip border border-active bg-active-tint p-3 text-fg">Replanning {replanFor.taskId ? <>task <span className="font-mono text-mono">{replanFor.taskId}</span> in </> : null}run <span className="font-mono text-mono">{replanFor.runId}</span>. Draft a task plan below; a new revision replaces the current one once you accept it.</p> : null}
      <div className="@container"><div className="grid gap-4 @3xl:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]">
        <div className="space-y-4">
          {adapter ? null : <NoProvider className="rounded-chip border border-line bg-panel p-3" />}
          <RequestForm target={target} onTarget={setTarget} onGenerate={() => void onGenerate()} recordedMode={recordedMode} demoOnly={!adapter} />
          {adapter ? <ModelCard onDownload={() => void onDownload()} /> : null}
        </div>
        <div className="space-y-4">
          <InferenceIndicator semantic={semantic?.status ?? null} />
          <OutputView result={result} semantic={semantic} onDiscard={discard} />
          {result ? <HandoffPanel key={result.requestId + result.briefId + String(result.demo)} result={result} semantic={semantic} api={api} /> : null}
        </div>
      </div></div>
    </div>
  );
}
