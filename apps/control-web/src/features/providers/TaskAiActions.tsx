import { NoProvider } from './NoProvider.tsx';

/** A task's AI actions, in the worker drawer's Task tab and the Pipeline inspector. V1: no AI provider is connected, so the box says so and runs nothing. */
export function TaskAiActions() {
  return (
    <section aria-label="AI actions" className="rounded-chip border border-line p-3" data-testid="task-ai-actions">
      <h3 className="font-medium text-fg">AI actions</h3>
      <NoProvider className="mt-1" />
    </section>
  );
}
