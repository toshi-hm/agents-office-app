import { Square } from 'lucide-react';
import type { Task } from '@agents-office-app/domain';
import { canResumeTask, canRetryTask, isTaskActive } from '../../domain/task/task-filter.ts';
import { ProviderBadge } from '../atoms/ProviderBadge.tsx';
import { TaskStatusBadge } from '../atoms/TaskStatusBadge.tsx';

export const TaskSummary = ({
  task,
  agentDeleted = false,
  queuedCount,
  stopBusy,
  onStop,
  retryBusy,
  onRetry,
  resumeBusy,
  onResume,
  onEditRequest,
}: {
  task: Task;
  /** Nobody is left to resume or repeat it. */
  agentDeleted?: boolean;
  queuedCount: number;
  stopBusy: boolean;
  onStop: (taskId: string) => void;
  retryBusy: boolean;
  onRetry: (taskId: string) => void;
  resumeBusy: boolean;
  onResume: (taskId: string) => void;
  onEditRequest: () => void;
}) => (
  <div className="current-task">
    <div>
      <p className="current-task__title">{task.title}</p>
      <p className="row__meta">
        <TaskStatusBadge status={task.status} />
        <ProviderBadge provider={task.provider} />
        {queuedCount > 0 && task.status !== 'queued' && `ほか順番待ち ${queuedCount}`}
      </p>
    </div>
    <div className="current-task__actions">
      {!task.parentTaskId && !isTaskActive(task.status) && (
        <button type="button" className="button" onClick={onEditRequest}>
          内容を変えて依頼
        </button>
      )}
      {isTaskActive(task.status) && (
        <button
          type="button"
          className="button button--danger-quiet"
          disabled={stopBusy}
          onClick={() => onStop(task.id)}
        >
          <Square size={12} aria-hidden="true" />
          停止
        </button>
      )}
      {!agentDeleted && canResumeTask(task) && (
        <button
          type="button"
          className="button button--primary"
          disabled={resumeBusy}
          onClick={() => onResume(task.id)}
        >
          続きから再開
        </button>
      )}
      {!agentDeleted && canRetryTask(task) && (
        <button
          type="button"
          className="button"
          disabled={retryBusy}
          onClick={() => onRetry(task.id)}
        >
          もう一度依頼
        </button>
      )}
    </div>
  </div>
);
