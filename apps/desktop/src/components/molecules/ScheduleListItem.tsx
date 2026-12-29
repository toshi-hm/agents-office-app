import { Pencil, Play, Trash2 } from 'lucide-react';
import { isMissedRunOpen, nextScheduledRun } from '@agents-office-app/domain';
import type { TaskSchedule } from '@agents-office-app/domain';
import { describeWeekdays, formatScheduledTime } from '../../domain/schedule/schedule-format.ts';
import { formatRelativeTime } from '../../domain/shared/format-utils.ts';
import { ConfirmButton } from '../atoms/ConfirmButton.tsx';
import { IconButton } from '../atoms/IconButton.tsx';

export const ScheduleListItem = ({
  schedule,
  agentName,
  projectName,
  now,
  editing,
  busy,
  onToggle,
  onRunNow,
  onEdit,
  onDelete,
}: {
  schedule: TaskSchedule;
  /** Null when the agent has left the office. */
  agentName: string | null;
  /** Null when it has no project. */
  projectName: string | null;
  now: Date;
  editing: boolean;
  busy: boolean;
  onToggle: (enabled: boolean) => void;
  onRunNow: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) => {
  const next = schedule.enabled && agentName ? nextScheduledRun(schedule, now) : null;
  const missed = schedule.lastRunAt !== null && schedule.lastTaskId === null;
  return (
    <li
      className="schedule-item"
      data-editing={editing || undefined}
      data-enabled={schedule.enabled}
    >
      <label className="schedule-item__switch" title={schedule.enabled ? '止める' : '再開する'}>
        <input
          type="checkbox"
          checked={schedule.enabled}
          disabled={busy}
          aria-label={`「${schedule.title}」を有効にする`}
          onChange={(event) => onToggle(event.currentTarget.checked)}
        />
      </label>
      <div className="schedule-item__main">
        <span className="schedule-item__title">{schedule.title}</span>
        <span className="schedule-item__meta">
          {describeWeekdays(schedule.weekdays)} {schedule.time}・{agentName ?? '担当者がいません'}
          {projectName && `・${projectName}`}
        </span>
        <span className="schedule-item__meta">
          {next
            ? `次回 ${formatScheduledTime(next, now)}`
            : schedule.enabled
              ? '担当者を選び直してください'
              : '停止中'}
          {schedule.lastRunAt && `・前回 ${formatRelativeTime(schedule.lastRunAt, now.getTime())}`}
          {missed && (
            <span className="schedule-item__missed">
              (依頼できませんでした{schedule.lastError && `: ${schedule.lastError}`})
            </span>
          )}
        </span>
        {schedule.missedAt && isMissedRunOpen(schedule) && (
          <span className="schedule-item__missed">
            {formatScheduledTime(new Date(schedule.missedAt), now)} の回は送れませんでした
          </span>
        )}
      </div>
      <div className="schedule-item__actions">
        <IconButton
          aria-label={`「${schedule.title}」を今すぐ依頼`}
          title="今すぐ依頼"
          disabled={busy || !agentName}
          onClick={onRunNow}
        >
          <Play size={13} aria-hidden="true" />
        </IconButton>
        <IconButton
          aria-label={`「${schedule.title}」を編集`}
          title="編集"
          aria-pressed={editing}
          disabled={busy}
          onClick={onEdit}
        >
          <Pencil size={13} aria-hidden="true" />
        </IconButton>
        <ConfirmButton
          confirmLabel="削除する"
          disabled={busy}
          className="icon-button"
          onConfirm={onDelete}
        >
          <Trash2 size={13} role="img" aria-label={`「${schedule.title}」を削除`} />
        </ConfirmButton>
      </div>
    </li>
  );
};
