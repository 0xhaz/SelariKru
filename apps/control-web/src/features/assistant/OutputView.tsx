import type { ProposalData, ProposalValidation } from '@selarikru/domain';
import type { ResultMeta } from './store.ts';
import { Chip, mono } from './ui.tsx';
import { PERSON_ACCEPTS, proposalAttribution } from '../owner/model.ts';

function Data({ data }: { data: ProposalData }) {
  return (
    <div className="space-y-3" data-testid="output-list">
      {'summary' in data ? <p>{data.summary}</p> : null}
      {'acceptanceCriteria' in data ? (
        <ol className="space-y-2">
          {data.acceptanceCriteria.map((c, i) => (
            <li key={i} className="flex gap-3 rounded-chip border border-line bg-bg p-3">
              <span className={`${mono} shrink-0 text-active`}>{c.requirementId}</span>
              <span>{c.text}</span>
            </li>
          ))}
        </ol>
      ) : null}
      {'tasks' in data ? (
        <ol className="space-y-2">
          {data.tasks.map((t, i) => (
            <li key={i} className="rounded-chip border border-line bg-bg p-3">
              <p className="font-medium">{t.title}</p>
              <p className="text-sm text-muted">{t.description}</p>
              <p className={`${mono} mt-1 text-active`}>{t.role ? `${t.role}: ` : ''}{t.requirementIds.join(', ')}</p>
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}

/** Shows the draft after the proposal checks, or says why there is none. Never shows prompt text. */
export function OutputView({ result, semantic }: { result: ResultMeta | null; semantic: ProposalValidation | null }) {
  let body;
  if (!result) {
    body = <p className="text-muted">No draft yet. Choose a brief and press Generate draft to see demo output.</p>;
  } else if (result.status !== 'ok') {
    body = (
      <div role="alert" className="rounded-chip border border-warning p-3">
        <p className="font-medium text-warning">{result.status === 'invalid' ? 'The draft did not match the required shape' : 'The request failed'}</p>
        <p className="mt-1 text-muted">No draft is shown, and nothing was sent anywhere.</p>
      </div>
    );
  } else {
    body = (
      <div className="space-y-3">
        {result.demo || result.restricted ? (
          <div className="flex flex-wrap gap-2">
            {result.demo ? <Chip tone="warning">Demo data</Chip> : null}
            {result.restricted ? <Chip tone="warning">Restricted draft</Chip> : null}
          </div>
        ) : null}
        {result.demo ? <p className="text-sm text-muted">Not evidence. No model ran, and nothing here is reported as a live result.</p> : (
          <p className="text-sm text-fg" data-testid="output-attribution"><span className="font-medium">{proposalAttribution()}.</span> <span className="text-muted">{semantic ? `${semantic.issues.length} finding${semantic.issues.length === 1 ? '' : 's'} from the proposal checks. ` : ''}{PERSON_ACCEPTS}</span></p>
        )}
        {semantic && semantic.issues.length > 0 ? (
          <div className="rounded-chip border border-warning p-3 text-sm">
            <p className="font-medium text-warning">{semantic.status === 'rejected' ? 'Rejected by the proposal checks' : 'Findings that need your review'}</p>
            <ul className="mt-1 list-disc pl-5">
              {semantic.issues.map((i, k) => <li key={k}><span className={mono}>{i.kind}</span> at <span className={mono}>{i.path}</span>: {i.message}</li>)}
            </ul>
          </div>
        ) : null}
        {semantic?.data ? <Data data={semantic.data} /> : <p className="text-muted">The draft is not shown because it was rejected.</p>}
      </div>
    );
  }
  return (
    <section aria-labelledby="output-title" className="rounded-card border border-line bg-panel p-4">
      <h2 id="output-title" className="text-base font-semibold">Draft output</h2>
      <div className="mt-3">{body}</div>
    </section>
  );
}
