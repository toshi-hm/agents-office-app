import { Square } from 'lucide-react';
import type { Task } from '@agents-office-app/domain';
import { canRetryTask, isTaskActive } from '../../domain/task/task-filter.ts';
import { ProviderBadge } from '../atoms/ProviderBadge.tsx';
import { TaskStatusBadge } from '../atoms/TaskStatusBadge.tsx';

export const TaskSummary = ({
  task,
  queuedCount,
  stopBusy,
  onStop,
  retryBusy,
  onRetry,
}: {
  task: Task;
  queuedCount: number;
  stopBusy: boolean;
  onStop: (taskId: string) => void;
  retryBusy: boolean;
  onRetry: (taskId: string) => void;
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
    {canRetryTask(task) && (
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
);
