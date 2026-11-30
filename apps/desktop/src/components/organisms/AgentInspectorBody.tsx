import type { Agent, ExecutionLog, OfficeSnapshot } from '@agents-office-app/domain';
import { getPendingApprovals } from '../../lib/view/summaries.ts';
import { getCurrentTask } from '../../lib/view/task-helpers.ts';
import type { OfficeActions } from '../actions.ts';
import { AgentSettingsCard } from '../molecules/AgentSettingsCard.tsx';
import { AgentStatsCard } from '../molecules/AgentStatsCard.tsx';
import { ApprovalCard } from '../molecules/ApprovalCard.tsx';
import { CurrentTaskCard } from '../molecules/CurrentTaskCard.tsx';
import { QuickTaskForm } from '../molecules/QuickTaskForm.tsx';

/** Approvals first, then asking for work, the current task and the agent's settings. */
export function AgentInspectorBody({
  snapshot,
  agent,
  taskId,
  logs,
  actions,
}: {
  snapshot: OfficeSnapshot;
  agent: Agent;
  /** The request to show; null shows the agent's current one. */
  taskId: string | null;
  logs: readonly ExecutionLog[];
  actions: OfficeActions;
}) {
  const approvals = getPendingApprovals(snapshot.approvals, agent.id);
  const history = snapshot.tasks.filter((t) => t.agentId === agent.id && !t.archivedAt);
  const chosen = taskId ? snapshot.tasks.find((t) => t.id === taskId && t.agentId === agent.id) : undefined;
  const task = chosen ?? getCurrentTask(snapshot.tasks, agent.id);
  const queued = snapshot.tasks.filter((t) => t.agentId === agent.id && t.status === 'queued');
  return (
    <>
      {approvals.map((approval) => (
        <ApprovalCard key={approval.id} approval={approval} actions={actions} />
      ))}
      <QuickTaskForm agent={agent} actions={actions} />
      <CurrentTaskCard
        task={task}
        history={task && !history.includes(task) ? [task, ...history] : history}
        allTasks={snapshot.tasks}
        executions={snapshot.executions}
        agents={snapshot.agents}
        queuedCount={queued.length}
        logs={logs}
        actions={actions}
      />
      <AgentStatsCard agentId={agent.id} work={snapshot.agentWork?.[agent.id]} executions={snapshot.executions} />
      <AgentSettingsCard agent={agent} actions={actions} />
    </>
  );
}
