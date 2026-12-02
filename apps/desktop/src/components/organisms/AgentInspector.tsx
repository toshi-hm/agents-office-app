import type { Agent, ExecutionLog, OfficeSnapshot } from '@agents-office-app/domain';
import type { OfficeActions } from '../actions.ts';
import { AgentInspectorBody } from './AgentInspectorBody.tsx';
import { AgentInspectorHeader } from './AgentInspectorHeader.tsx';
import { OfficeOverviewPanel } from './OfficeOverviewPanel.tsx';

export function AgentInspector({
  snapshot,
  agent,
  taskId,
  taskOpens = 0,
  onNavigate,
  logs,
  actions,
}: {
  snapshot: OfficeSnapshot | null;
  agent: Agent | null;
  taskId: string | null;
  /** Bumped on every explicit open of a request, which brings its conversation tab up. */
  taskOpens?: number;
  /** Told when the user switches tabs, so a late result does not override that choice. */
  onNavigate?: () => void;
  logs: readonly ExecutionLog[];
  actions: OfficeActions;
}) {
  return (
    <aside className="inspector panel" aria-label={agent ? '社員の詳細' : 'オフィスの概要'}>
      {!snapshot ? (
        <p className="empty">読み込み中…</p>
      ) : agent ? (
        // Keyed so drafts and confirmations never carry over to another agent.
        <div key={agent.id} className="inspector__agent">
          <AgentInspectorHeader
            agent={agent}
            activity={snapshot.agentActivities[agent.id] ?? 'idle'}
            onClose={() => actions.select(null)}
          />
          <AgentInspectorBody snapshot={snapshot} agent={agent} taskId={taskId} taskOpens={taskOpens} onNavigate={onNavigate} logs={logs} actions={actions} />
        </div>
      ) : (
        <OfficeOverviewPanel snapshot={snapshot} actions={actions} />
      )}
    </aside>
  );
}
