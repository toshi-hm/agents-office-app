import type { Agent, Execution, ExecutionLog, Task } from '@agents-office-app/domain';
import { buildConversation } from '../../lib/view/conversation.ts';
import { formatRelativeTime } from '../../lib/view/format-utils.ts';
import { getTaskLogs } from '../../lib/view/log-segments.ts';
import { isTaskActive } from '../../lib/view/task-helpers.ts';
import type { OfficeActions } from '../actions.ts';
import { ChatComposer } from './ChatComposer.tsx';
import { Conversation } from './Conversation.tsx';
import { SubtaskList } from './SubtaskList.tsx';
import { TaskSummary } from './TaskSummary.tsx';
import { TaskTiming } from './TaskTiming.tsx';

/** One of the agent's requests as a conversation, with a picker to switch between requests. */
export function CurrentTaskCard({
  task,
  history,
  allTasks,
  executions,
  agents,
  queuedCount,
  logs,
  actions,
  loading = false,
  onAskNew,
}: {
  task: Task | null;
  /** The agent's requests, newest first, for the picker. */
  history: readonly Task[];
  allTasks: readonly Task[];
  executions: readonly Execution[];
  agents: readonly Agent[];
  queuedCount: number;
  logs: readonly ExecutionLog[];
  actions: OfficeActions;
  /** The chosen request has not reached the snapshot yet. */
  loading?: boolean;
  /** Leads to asking for work when there is no request to talk about yet. */
  onAskNew?: () => void;
}) {
  const agentsById = new Map(agents.map((agent) => [agent.id, agent]));
  const taskLogs = task ? getTaskLogs(logs, task.id) : [];
  const runs = task ? executions.filter((run) => run.taskId === task.id) : [];
  // Subtasks read best in the order they were handed out.
  const subtasks = task ? allTasks.filter((t) => t.parentTaskId === task.id).reverse() : [];
  const parent = task?.parentTaskId ? allTasks.find((t) => t.id === task.parentTaskId) : undefined;
  const entries = task
    ? buildConversation({ task, executions: runs, logs: taskLogs, subtasks, requesterId: parent?.agentId ?? null })
    : [];
  const live = task ? isTaskActive(task.status) : false;

  return (
    <section className="card card--conversation">
      <div className="conversation-head">
        <h3 className="section-title">{live ? '進行中の依頼' : '依頼の会話'}</h3>
        {history.length > 1 && task && (
          <select
            className="conversation-picker"
            aria-label="表示する依頼"
            value={task.id}
            onChange={(event) => actions.openTask(event.currentTarget.value)}
          >
            {history.map((item) => (
              <option key={item.id} value={item.id}>
                {isTaskActive(item.status) ? '● ' : ''}
                {item.title}（{formatRelativeTime(item.createdAt)}）
              </option>
            ))}
          </select>
        )}
      </div>
      {task ? (
        <>
          <div className="conversation-meta">
            <TaskSummary task={task} queuedCount={queuedCount} actions={actions} />
            <TaskTiming task={task} execution={runs[0]} logs={taskLogs} />
            <SubtaskList subtasks={subtasks} agents={agents} actions={actions} />
          </div>
          {/* Each key resets its own state when another request opens; siblings must not share one. */}
          <Conversation
            key={`conversation:${task.id}`}
            entries={entries}
            agents={agentsById}
            live={live}
            onOpenTask={actions.openTask}
            onSelectAgent={actions.select}
          />
          {task.parentTaskId || task.archivedAt ? (
            <p className="chat-composer__note">
              {task.archivedAt ? 'アーカイブした依頼には追加の指示を送れません' : '社員どうしの依頼には追加の指示を送れません'}
            </p>
          ) : (
            <ChatComposer key={`composer:${task.id}`} task={task} actions={actions} />
          )}
        </>
      ) : loading ? (
        <p className="empty empty--action">依頼を読み込み中…</p>
      ) : (
        <div className="empty empty--action">
          <p>まだ依頼はありません</p>
          {onAskNew && (
            <button type="button" className="button button--primary" onClick={onAskNew}>
              かんたん依頼を書く
            </button>
          )}
        </div>
      )}
    </section>
  );
}
