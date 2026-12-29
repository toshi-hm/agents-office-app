import { useContext, useEffect, useMemo } from 'react';
import type { Agent, Execution, ExecutionLog, Task } from '@agents-office-app/domain';
import { buildConversation } from '../../domain/conversation/build-conversation.ts';
import { getTaskLogs } from '../../domain/conversation/log-segments.ts';
import { Conversation } from './Conversation.tsx';
import { ReadResultsContext } from './read-results.ts';

/**
 * Builds one request's conversation and shows it. The entries are rebuilt only when the request's
 * own data changes, so a re-render for another reason (an avatar arriving, a busy flag) keeps
 * them, and the memoized rows skip their redraw and Markdown parsing.
 */
export const TaskConversation = ({
  task,
  allTasks,
  executions,
  logs,
  agents,
  avatarUrls,
  live,
  visible = true,
  children,
  onOpenTask,
  onSelectAgent,
}: {
  task: Task;
  allTasks: readonly Task[];
  executions: readonly Execution[];
  logs: readonly ExecutionLog[];
  agents: readonly Agent[];
  avatarUrls?: Readonly<Record<string, string>> | undefined;
  live: boolean;
  /** False in a hidden tab, where a result that arrives stays unread. */
  visible?: boolean;
  children?: React.ReactNode;
  onOpenTask: (taskId: string) => void;
  onSelectAgent: (agentId: string) => void;
}) => {
  const { unreadIds, covered, markRead } = useContext(ReadResultsContext);
  const unread = visible && !covered && unreadIds.has(task.id);
  // A result that arrives behind a dialog or in a hidden window is read once it can be seen.
  useEffect(() => {
    if (!unread) return;
    const readIfShown = () => {
      if (document.visibilityState === 'visible') markRead(task.id);
    };
    readIfShown();
    document.addEventListener('visibilitychange', readIfShown);
    return () => document.removeEventListener('visibilitychange', readIfShown);
  }, [unread, task.id, markRead]);
  const agentsById = useMemo(() => new Map(agents.map((agent) => [agent.id, agent])), [agents]);
  const entries = useMemo(() => {
    // Subtasks read best in the order they were handed out.
    const subtasks = allTasks.filter((t) => t.parentTaskId === task.id).reverse();
    const parent = task.parentTaskId ? allTasks.find((t) => t.id === task.parentTaskId) : undefined;
    return buildConversation({
      task,
      executions: executions.filter((run) => run.taskId === task.id),
      logs: getTaskLogs(logs, task.id),
      subtasks,
      requesterId: parent?.agentId ?? null,
      relay: {
        from: allTasks.find((t) => t.id === task.relayFromTaskId),
        next: allTasks.find((t) => t.id === task.relay?.nextTaskId),
        nextAgentName: agentsById.get(
          task.relay?.steps.find((step) => agentsById.has(step.agentId))?.agentId ?? '',
        )?.displayName,
        nextAgentDeleted: !agentsById.has(task.relay?.steps[0]?.agentId ?? ''),
      },
    });
  }, [task, allTasks, executions, logs, agentsById]);
  return (
    <Conversation
      entries={entries}
      agents={agentsById}
      avatarUrls={avatarUrls}
      live={live}
      onOpenTask={onOpenTask}
      onSelectAgent={onSelectAgent}
    >
      {children}
    </Conversation>
  );
};
