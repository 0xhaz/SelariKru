import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { validateProposal, type ProposalValidation } from '@selarikru/domain';
import { demoProposal } from './demo.ts';
import { briefById } from './fixtures.ts';
import { HandoffPanel } from './HandoffPanel.tsx';
import { OutputView } from './OutputView.tsx';
import { RequestForm, type Target } from './RequestForm.tsx';
import { useAssistantStore } from './store.ts';
import type { AssistantApi } from './types.ts';
import { Chip } from './ui.tsx';
import { NoProvider } from '../providers/NoProvider.tsx';

export interface AssistantPanelProps {
  /** Null when no control API URL is configured: handoff is then disabled. */
  readonly api: AssistantApi | null;
  readonly defaults?: { readonly projectId: string; readonly runId: string };
}

/**
 * V1: no AI provider is connected, so the Assistant drafts canned demo output only (no model call). The draft goes through the same proposal checks, and the
 * handoff screen explains that demo data is never accepted. Drafting with a provider, and handing a checked task plan to the workflow, return in V2.
 */
export function AssistantPanel({ api, defaults }: AssistantPanelProps) {
  const { operation, briefId, result, setResult, setGenerating } = useAssistantStore();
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
  const brief = briefById(briefId);
  const demo = !brief.restricted;

  // Leaving the screen (including sign-out) drops every result.
  useEffect(() => () => {
    reqRef.current++;
    useAssistantStore.getState().reset();
  }, []);

  const discard = useCallback(() => {
    reqRef.current++;
    setGenerating(false);
    setResult(null);
  }, [setResult, setGenerating]);

  // Changing the brief, the operation or the target drops the previous result.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    discard();
  }, [briefId, operation, target.projectId, target.runId, discard]);

  function onGenerate(): void {
    discard();
    // A restricted brief has no demo output, and drafting it needs an AI provider.
    if (!demo) return;
    const ids = brief.allowedRequirementIds;
    const p = demoProposal(operation, ids);
    setResult({ requestId: p.requestId, operation, status: p.status, demo: true, briefId: brief.id, runId: target.runId, baseline: [...ids], proposal: p });
    setAnnounce('Draft ready');
  }

  // The proposal checks run on the draft before anything shows it.
  const semantic: ProposalValidation | null = useMemo(() => {
    if (!result || result.status !== 'ok' || result.proposal === null) return null;
    const b = briefById(result.briefId);
    return validateProposal(result.proposal.data, { operation: result.operation, allowedRequirementIds: b.allowedRequirementIds, forbiddenMandatoryScope: b.forbiddenMandatoryScope });
  }, [result]);

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="font-mono text-mono text-muted">SelariKru</p>
          <h1 className="text-2xl font-semibold">Assistant</h1>
          <p className="mt-1 max-w-prose text-muted">Try drafting requirements and task plans on demo output. With no AI provider connected, every draft is canned demo data: it goes through the proposal checks, but it is never evidence and never reaches the workflow.</p>
        </div>
        {demo ? <Chip tone="warning">Demo data</Chip> : null}
      </header>
      <p role="status" aria-live="polite" className="sr-only">{announce}</p>
      {replanFor ? <p data-testid="replan-context" className="mb-4 rounded-chip border border-active bg-active-tint p-3 text-fg">Replanning {replanFor.taskId ? <>task <span className="font-mono text-mono">{replanFor.taskId}</span> in </> : null}run <span className="font-mono text-mono">{replanFor.runId}</span>. A new plan revision needs a task plan drafted with an AI provider and accepted here; demo output below shows the flow but cannot be accepted.</p> : null}
      <div className="@container"><div className="grid gap-4 @3xl:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]">
        <div className="space-y-4">
          <NoProvider className="rounded-chip border border-line bg-panel p-3" />
          <RequestForm target={target} onTarget={setTarget} onGenerate={onGenerate} />
        </div>
        <div className="space-y-4">
          <OutputView result={result} semantic={semantic} />
          {result ? <HandoffPanel key={result.requestId + result.briefId + String(result.demo)} result={result} semantic={semantic} api={api} /> : null}
        </div>
      </div></div>
    </div>
  );
}
