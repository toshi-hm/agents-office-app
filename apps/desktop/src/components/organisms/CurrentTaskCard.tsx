import type { Agent, Execution, ExecutionLog, Task } from '@agents-office-app/domain';
import type { OfficeActions } from '../../application/actions/office-actions.ts';
import { buildConversation } from '../../domain/conversation/build-conversation.ts';
import { getTaskLogs } from '../../domain/conversation/log-segments.ts';
import { formatRelativeTime } from '../../domain/shared/format-utils.ts';
import { isTaskActive } from '../../domain/task/task-filter.ts';
import { ChatComposer } from '../molecules/ChatComposer.tsx';
import { SubtaskList } from '../molecules/SubtaskList.tsx';
import { TaskSummary } from '../molecules/TaskSummary.tsx';
import { Conversation } from './Conversation.tsx';
import { LiveTaskTiming } from './LiveTaskTiming.tsx';

/** One of the agent's requests as a conversation, with a picker to switch between requests. */
export const CurrentTaskCard = ({
  task,
  history,
  allTasks,
  executions,
  agents,
  avatarUrls,
  queuedCount,
  logs,
  actions,
  loading = false,
  now: fixedNow,
  onAskNew,
}: {
  task: Task | null;
  /** The agent's requests, newest first, for the picker. */
  history: readonly Task[];
  allTasks: readonly Task[];
  executions: readonly Execution[];
  agents: readonly Agent[];
  avatarUrls?: Readonly<Record<string, string>> | undefined;
  queuedCount: number;
  logs: readonly ExecutionLog[];
  actions: OfficeActions;
  /** The chosen request has not reached the snapshot yet. */
  loading?: boolean;
  /** For deterministic tests; otherwise the time of each render, and the timing line keeps its own clock. */
  now?: number | undefined;
  /** Leads to asking for work when there is no request to talk about yet. */
  onAskNew?: () => void;
}) => {
  const live = task ? isTaskActive(task.status) : false;
  // Read on every render so the picker's relative times stay fresh after a refresh, even when no
  // clock is ticking for an inactive request.
  const now = fixedNow ?? Date.now();

  const agentsById = new Map(agents.map((agent) => [agent.id, agent]));
  const taskLogs = task ? getTaskLogs(logs, task.id) : [];
  const runs = task ? executions.filter((run) => run.taskId === task.id) : [];
  // Subtasks read best in the order they were handed out.
  const subtasks = task ? allTasks.filter((t) => t.parentTaskId === task.id).reverse() : [];
  const parent = task?.parentTaskId ? allTasks.find((t) => t.id === task.parentTaskId) : undefined;
  const entries = task
    ? buildConversation({
        task,
        executions: runs,
        logs: taskLogs,
        subtasks,
        requesterId: parent?.agentId ?? null,
      })
    : [];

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
                {item.title}（{formatRelativeTime(item.createdAt, now)}）
              </option>
            ))}
          </select>
        )}
      </div>
      {task ? (
        <>
          <div className="conversation-meta">
            <TaskSummary
              task={task}
              queuedCount={queuedCount}
              stopBusy={actions.isBusy(`stop:${task.id}`)}
              onStop={actions.stopTask}
            />
            <LiveTaskTiming task={task} execution={runs[0]} logs={taskLogs} now={fixedNow} />
            <SubtaskList subtasks={subtasks} agents={agents} onSelectAgent={actions.select} />
          </div>
          {/* Each key resets its own state when another request opens; siblings must not share one. */}
          <Conversation
            key={`conversation:${task.id}`}
            entries={entries}
            agents={agentsById}
            avatarUrls={avatarUrls}
            live={live}
            onOpenTask={actions.openTask}
            onSelectAgent={actions.select}
          />
          {task.parentTaskId || task.archivedAt ? (
            <p className="chat-composer__note">
              {task.archivedAt
                ? 'アーカイブした依頼には追加の指示を送れません'
                : '社員どうしの依頼には追加の指示を送れません'}
            </p>
          ) : (
            <ChatComposer
              key={`composer:${task.id}`}
              busy={actions.isBusy(`instruct:${task.id}`)}
              onSend={(prompt) => actions.instructTask(task.id, prompt)}
            />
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
};
