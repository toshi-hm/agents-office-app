import { isReservationWaiting } from '@agents-office-app/domain';
import type { TaskSchedule } from '@agents-office-app/domain';
import { formatScheduledTime } from '../../domain/schedule/schedule-format.ts';
import { ConfirmButton } from '../atoms/ConfirmButton.tsx';

/** A request reserved for one time, with sending it now and cancelling it. */
export const ReservationListItem = ({
  reservation,
  agentName,
  projectName,
  now,
  busy,
  onSend,
  onCancel,
}: {
  reservation: TaskSchedule;
  /** Null when the agent has left the office. */
  agentName: string | null;
  /** Null when it has no project. */
  projectName: string | null;
  now: Date;
  busy: boolean;
  onSend: () => void;
  onCancel: () => void;
}) => {
  const waiting = isReservationWaiting(reservation);
  return (
    <li className="schedule-item" data-waiting={waiting || undefined}>
      <div className="schedule-item__main">
        <span className="schedule-item__title">{reservation.title}</span>
        <span className="schedule-item__meta">
          {formatScheduledTime(new Date(reservation.runAt ?? ''), now)}・
          {agentName ?? '担当者がいません'}
          {projectName && `・${projectName}`}
        </span>
        {(waiting || reservation.lastError) && (
          <span className="schedule-item__missed">
            {waiting ? '予定の時刻に送れませんでした' : '送れませんでした'}
            {reservation.lastError && `（${reservation.lastError}）`}。{waiting && '送信しますか？'}
          </span>
        )}
      </div>
      <div className="schedule-item__actions">
        <button
          type="button"
          className="button button--quiet"
          disabled={busy || !agentName}
          onClick={onSend}
        >
          {waiting ? '送信する' : '今すぐ依頼'}
        </button>
        <ConfirmButton confirmLabel="取り消す" disabled={busy} onConfirm={onCancel}>
          取り消し
        </ConfirmButton>
      </div>
    </li>
  );
};
