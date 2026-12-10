import { useId } from 'react';
import { NoProvider } from '../providers/NoProvider.tsx';

/**
 * H11: Talk to the Project Manager. V1: no AI runs in the browser, and no provider can be connected yet, so the panel says so and asks nothing. The owner's own
 * steps that follow a PM proposal (Assign in Action items, accepting a plan) live in features/owner and Action items.
 */
export function PmPanel() {
  const id = useId();
  return (
    <section aria-labelledby={`${id}-h`} className="space-y-4" data-testid="pm-panel">
      <div>
        <h1 id={`${id}-h`} className="text-2xl font-semibold tracking-tight">Talk to the Project Manager</h1>
        <p className="mt-1 max-w-prose text-muted">The Project Manager coordinates the workers: it plans the run with you and proposes who takes each task. Every proposal waits for you to accept it. Connecting an AI provider for it arrives in a later release.</p>
      </div>
      <NoProvider />
    </section>
  );
}
