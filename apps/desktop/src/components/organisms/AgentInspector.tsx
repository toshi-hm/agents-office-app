import type { Agent, ExecutionLog, OfficeSnapshot } from '@agents-office-app/domain';
import type { OfficeActions } from '../../application/actions/office-actions.ts';
import { AgentInspectorBody } from './AgentInspectorBody.tsx';
import { AgentInspectorHeader } from './AgentInspectorHeader.tsx';
import { DeletedAgentTask } from './DeletedAgentTask.tsx';
import { OfficeOverviewPanel } from './OfficeOverviewPanel.tsx';

export const AgentInspector = ({
  snapshot,
  agent,
  avatarUrls,
  taskId,
  taskOpens = 0,
  onNavigate,
  onHoldTask,
  logs,
  actions,
}: {
  snapshot: OfficeSnapshot | null;
  agent: Agent | null;
  avatarUrls?: Readonly<Record<string, string>> | undefined;
  taskId: string | null;
  /** Bumped on every explicit open of a request, which brings its conversation tab up. */
  taskOpens?: number;
  /** Told when the user switches tabs, so a late result does not override that choice. */
  onNavigate?: () => void;
  /** Keeps showing this request while a reply to it is being written. */
  onHoldTask?: ((taskId: string) => void) | undefined;
  logs: readonly ExecutionLog[];
  actions: OfficeActions;
}) => {
  const deletedAgentTask =
    snapshot && !agent && taskId
      ? snapshot.tasks.find(
          (task) =>
            task.id === taskId && !snapshot.agents.some((other) => other.id === task.agentId),
        )
      : undefined;
  return (
    <aside
      className="inspector panel"
      aria-label={agent ? '社員の詳細' : deletedAgentTask ? '退職した社員の依頼' : 'オフィスの概要'}
    >
      {!snapshot ? (
        <p className="empty">読み込み中…</p>
      ) : agent ? (
        // Keyed so drafts and confirmations never carry over to another agent.
        <div key={agent.id} className="inspector__agent">
          <AgentInspectorHeader
            agent={agent}
            avatarUrl={avatarUrls?.[agent.id]}
            activity={snapshot.agentActivities[agent.id] ?? 'idle'}
            externalSession={snapshot.agentExternalSessions?.[agent.id]}
            onClose={() => actions.select(null)}
          />
          <AgentInspectorBody
            snapshot={snapshot}
            agent={agent}
            avatarUrls={avatarUrls}
            taskId={taskId}
            taskOpens={taskOpens}
            onNavigate={onNavigate}
            onHoldTask={onHoldTask}
            logs={logs}
            actions={actions}
          />
        </div>
      ) : deletedAgentTask ? (
        <DeletedAgentTask
          snapshot={snapshot}
          task={deletedAgentTask}
          avatarUrls={avatarUrls}
          logs={logs}
          actions={actions}
        />
      ) : (
        <OfficeOverviewPanel snapshot={snapshot} actions={actions} />
      )}
    </aside>
  );
};
