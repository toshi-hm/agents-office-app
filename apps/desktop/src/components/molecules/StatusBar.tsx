import { CONNECTION_LABELS } from '../../domain/office/connection.ts';
import type { ConnectionState } from '../../domain/office/connection.ts';

/** Floating summary of the connection and what the office is doing. */
export const StatusBar = ({
  connection,
  summary,
  onRetry,
}: {
  connection: ConnectionState;
  summary: Readonly<{
    workingCount: number;
    queuedTasks: number;
    pendingApprovals: number;
    errorCount: number;
    externalSessionsCount: number;
  }> | null;
  onRetry: () => void;
}) => (
  <div className="status-bar" role="status">
    <span className="status-bar__connection" data-connection={connection}>
      {CONNECTION_LABELS[connection]}
    </span>
    {summary && (
      <>
        <span>作業中 {summary.workingCount}</span>
        <span>順番待ち {summary.queuedTasks}</span>
        {summary.pendingApprovals > 0 && (
          <span data-tone="warning">承認待ち {summary.pendingApprovals}</span>
        )}
        {summary.errorCount > 0 && <span data-tone="error">エラー {summary.errorCount}</span>}
        {summary.externalSessionsCount > 0 && (
          <span>外部CLI {summary.externalSessionsCount}</span>
        )}
      </>
    )}
    {connection !== 'live' && summary && (
      <button type="button" className="link" onClick={onRetry}>
        再接続
      </button>
    )}
  </div>
);
