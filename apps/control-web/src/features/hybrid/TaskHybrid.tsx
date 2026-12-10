import { AgentActions } from './AgentActions.tsx';
import { RunsOn } from './RunsOn.tsx';
import { useHybrid } from './context.tsx';
import { NoProvider } from '../providers/NoProvider.tsx';

/**
 * Where a task's AI runs, and its AI actions: in the worker drawer's Task tab and the Pipeline inspector. V1: with no AI provider connected (always, for now), the
 * actions are one line that says so.
 */
export function TaskHybrid({ taskId }: { taskId: string }) {
  const h = useHybrid();
  return (
    <div className="space-y-4" data-testid="task-hybrid">
      <RunsOn taskId={taskId} />
      {h?.agents ? <AgentActions taskId={taskId} /> : (
        <section aria-label="AI actions" className="rounded-chip border border-line p-3">
          <h3 className="font-medium text-fg">AI actions</h3>
          <NoProvider className="mt-1" />
        </section>
      )}
    </div>
  );
}
