import { GitBranch } from 'lucide-react';
import { formatUsage } from '../../domain/shared/format-usage.ts';
import type { Agent, Execution, ExecutionLog, Task } from '@agents-office-app/domain';
import type { OfficeActions } from '../../application/actions/office-actions.ts';
import { getTaskLogs } from '../../domain/conversation/log-segments.ts';
import { taskWorktreeTarget } from '../../domain/project/worktree-format.ts';
import { formatRelativeTime } from '../../domain/shared/format-utils.ts';
import { isTaskActive } from '../../domain/task/task-filter.ts';
import { ChatComposer } from '../molecules/ChatComposer.tsx';
import type { VoiceSlot } from '../molecules/voice-slot.ts';
import { SubtaskList } from '../molecules/SubtaskList.tsx';
import { TaskSummary } from '../molecules/TaskSummary.tsx';
import { ChangeCards } from '../molecules/ChangeCards.tsx';
import { TaskConversation } from './TaskConversation.tsx';
import { KeptDraft } from './KeptDraft.tsx';
import { LiveTaskTiming } from './LiveTaskTiming.tsx';
import { renderAttachments } from './AttachmentBar.tsx';
import { renderVoice } from './VoiceButton.tsx';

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
  visible = true,
  now: fixedNow,
  voice = renderVoice,
  onAskNew,
  onHoldTask,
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
  /** False in a hidden tab, where a result that arrives stays unread. */
  visible?: boolean;
  /** For deterministic tests; otherwise the time of each render, and the timing line keeps its own clock. */
  now?: number | undefined;
  /** Where the reply box gets its voice button; the inspector withholds it in a hidden tab. */
  voice?: VoiceSlot;
  /** Leads to asking for work when there is no request to talk about yet. */
  onAskNew?: () => void;
  /** Told that the reply box of this request has something unsent. */
  onHoldTask?: ((taskId: string) => void) | undefined;
}) => {
  const live = task ? isTaskActive(task.status) : false;
  // Read on every render so the picker's relative times stay fresh after a refresh, even when no
  // clock is ticking for an inactive request.
  const now = fixedNow ?? Date.now();

  const taskLogs = task ? getTaskLogs(logs, task.id) : [];
  const runs = task ? executions.filter((run) => run.taskId === task.id) : [];
  // Subtasks read best in the order they were handed out.
  const subtasks = task ? allTasks.filter((t) => t.parentTaskId === task.id).reverse() : [];
  /** Its agent was deleted: nobody can continue it, so it is only for reading. */
  const agentDeleted = task ? !agents.some((agent) => agent.id === task.agentId) : false;
  const worktreeTarget = task ? taskWorktreeTarget(task) : null;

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
              agentDeleted={agentDeleted}
              queuedCount={queuedCount}
              stopBusy={actions.isBusy(`stop:${task.id}`)}
              onStop={actions.stopTask}
              retryBusy={actions.isBusy(`retry:${task.id}`)}
              onRetry={actions.retryTask}
              resumeBusy={actions.isBusy(`resume:${task.id}`)}
              onResume={actions.resumeTask}
              onEditRequest={() => actions.openTaskModal(undefined, task)}
            />
            <LiveTaskTiming task={task} execution={runs[0]} logs={taskLogs} now={fixedNow} />
            {task.projectId && worktreeTarget && (
              <button
                type="button"
                className="link task-worktree-link"
                onClick={() => actions.openWorktreesModal(task.projectId!, worktreeTarget)}
              >
                <GitBranch size={12} aria-hidden="true" />
                worktree を管理
              </button>
            )}
            <p className="empty">
              この仕事のトークンと費用
              <br />
              {formatUsage(runs.filter((run) => run.finishedAt))}
            </p>
            <SubtaskList subtasks={subtasks} agents={agents} onOpenTask={actions.openTask} />
          </div>
          {/* Each key resets its own state when another request opens; siblings must not share one. */}
          <TaskConversation
            key={`conversation:${task.id}`}
            task={task}
            allTasks={allTasks}
            executions={executions}
            logs={logs}
            agents={agents}
            avatarUrls={avatarUrls}
            live={live}
            visible={visible}
            onOpenTask={actions.openTask}
            onSelectAgent={actions.select}
          >
            {task.projectId && !task.parentTaskId && task.status === 'succeeded' && (
              <ChangeCards id={task.id} request={actions.taskChanges} />
            )}
          </TaskConversation>
          {agentDeleted || task.parentTaskId || task.archivedAt ? (
            <p className="chat-composer__note">
              {agentDeleted
                ? '担当の社員が退職しているため、追加の指示は送れません'
                : task.archivedAt
                  ? 'アーカイブした依頼には追加の指示を送れません'
                  : '社員どうしの依頼には追加の指示を送れません'}
            </p>
          ) : (
            <KeptDraft key={`composer:${task.id}`} id={`reply:${task.id}`}>
              {(draft) => (
                <ChatComposer
                  busy={actions.isBusy(`instruct:${task.id}`)}
                  voice={voice}
                  workspacePath={task.workspacePath}
                  attachments={renderAttachments}
                  onSend={(prompt) => actions.instructTask(task.id, prompt)}
                  onDraft={() => onHoldTask?.(task.id)}
                  keptDraft={draft}
                />
              )}
            </KeptDraft>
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
