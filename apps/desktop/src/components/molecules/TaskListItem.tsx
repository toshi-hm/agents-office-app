import { Archive, ArchiveRestore, Square } from 'lucide-react';
import type { Task } from '@agents-office-app/domain';
import { formatRelativeTime } from '../../domain/shared/format-utils.ts';
import { isTaskActive } from '../../domain/task/task-filter.ts';
import { IconButton } from '../atoms/IconButton.tsx';
import { TaskStatusBadge } from '../atoms/TaskStatusBadge.tsx';

export const TaskListItem = ({
  task,
  agentName,
  selected,
  unread,
  stopBusy,
  archiveBusy,
  inArchive,
  onOpen,
  onStop,
  onArchive,
}: {
  task: Task;
  agentName: string;
  selected: boolean;
  /** It ended and its conversation has not been opened since. */
  unread: boolean;
  stopBusy: boolean;
  archiveBusy: boolean;
  inArchive: boolean;
  onOpen: () => void;
  onStop: (taskId: string) => void;
  onArchive: (taskId: string, archived: boolean) => void;
}) => (
  <div className="task-item">
    <button type="button" className="row task-row" aria-expanded={selected} onClick={onOpen}>
      <span className="row__main">
        <span className="row__title">{task.title}</span>
        <span className="row__meta">
          {unread && <span className="chip chip--unread">未確認</span>}
          <TaskStatusBadge status={task.status} />
          {agentName}・{formatRelativeTime(task.createdAt)}
        </span>
      </span>
    </button>
    {isTaskActive(task.status) && (
      <IconButton
        className="task-item__stop"
        aria-label={`「${task.title}」を停止`}
        title="停止"
        disabled={stopBusy}
        onClick={() => onStop(task.id)}
      >
        <Square size={12} aria-hidden="true" />
      </IconButton>
    )}
    {!isTaskActive(task.status) && (!inArchive || task.archivedAt) && (
      <IconButton
        aria-label={task.archivedAt ? '復元' : 'アーカイブ'}
        title={task.archivedAt ? '復元' : 'アーカイブ'}
        disabled={archiveBusy}
        onClick={() => onArchive(task.id, !task.archivedAt)}
      >
        {task.archivedAt ? <ArchiveRestore size={14} /> : <Archive size={14} />}
      </IconButton>
    )}
  </div>
);
