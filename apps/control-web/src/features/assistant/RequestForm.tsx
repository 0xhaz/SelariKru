import { BRIEFS, OPERATIONS, briefById } from './fixtures.ts';
import { useAssistantStore } from './store.ts';
import { Card, btnPrimary, field } from './ui.tsx';
import type { ProposalOperation } from '@selarikru/domain';

export interface Target { projectId: string; runId: string }

/**
 * V1, no AI provider connected: only the canned demo output, which calls no model, is offered. The demo box is on and fixed, and a restricted brief (which never
 * has demo output) cannot be drafted.
 */
export function RequestForm({ target, onTarget, onGenerate }: { target: Target; onTarget: (t: Target) => void; onGenerate: () => void }) {
  const { operation, briefId, generating, result, set } = useAssistantStore();
  const brief = briefById(briefId);
  const demo = !brief.restricted;
  return (
    <Card title="Request" labelId="request-title" hint="Choose the brief and what to draft. With no AI provider connected, only demo output is offered.">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          onGenerate();
        }}
      >
        <fieldset disabled={generating} className="space-y-4 border-0 p-0">
        <div>
          <label htmlFor="brief" className="mb-1 block text-sm text-muted">Brief</label>
          <select id="brief" className={field} value={briefId} onChange={(e) => set({ briefId: e.target.value })}>
            {BRIEFS.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}
          </select>
          {brief.restricted ? (
            <p className="mt-2 text-sm text-muted">Restricted source. Its text is not shown or sent anywhere.</p>
          ) : (
            <p className="mt-2 text-sm text-muted">{brief.taskText}</p>
          )}
        </div>

        <div>
          <label htmlFor="operation" className="mb-1 block text-sm text-muted">Operation</label>
          <select id="operation" className={field} value={operation} onChange={(e) => set({ operation: e.target.value as ProposalOperation })}>
            {OPERATIONS.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
          </select>
        </div>

        <div className="space-y-2">
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1" checked={demo} disabled />
            <span>Use demo output (no model call)<span className="block text-muted">Shows canned data labeled Demo data. Cannot be accepted and is never evidence.</span></span>
          </label>
          {brief.restricted ? <p className="text-sm text-muted" data-testid="demo-only-restricted">A restricted brief has no demo output, and drafting it needs an AI provider.</p> : null}
        </div>

        <fieldset className="grid grid-cols-2 gap-3">
          <legend className="mb-1 text-sm text-muted">Workflow target</legend>
          <div>
            <label htmlFor="project-id" className="mb-1 block text-sm text-muted">Project ID</label>
            <input id="project-id" className={`${field} font-mono text-mono`} value={target.projectId} onChange={(e) => onTarget({ ...target, projectId: e.target.value })} />
          </div>
          <div>
            <label htmlFor="run-id" className="mb-1 block text-sm text-muted">Run ID</label>
            <input id="run-id" className={`${field} font-mono text-mono`} value={target.runId} onChange={(e) => onTarget({ ...target, runId: e.target.value })} />
          </div>
        </fieldset>

        </fieldset>

        <div>
          <button type="submit" className={btnPrimary} disabled={generating || !demo}>Generate draft</button>
          <p data-testid="generation-status" role="status" className="mt-2 text-sm text-muted">{generating ? 'Generation: running' : result ? 'Generation: finished' : 'Generation: not started'}</p>
        </div>
      </form>
    </Card>
  );
}
