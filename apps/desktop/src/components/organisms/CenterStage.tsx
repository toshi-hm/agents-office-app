import { memo } from 'react';
import { OfficeViewport, type SceneSpeeches } from '@agents-office-app/office-scene';
import type { OfficeSnapshot } from '@agents-office-app/domain';
import { getPendingApprovals } from '../../domain/approval/pending-approvals.ts';
import type { ConnectionState } from '../../domain/office/connection.ts';
import { countByActivity } from '../../domain/office/office-summary.ts';
import type { ResolvedTheme } from '../../domain/shell/theme.ts';
import { ConnectionCard } from '../molecules/ConnectionCard.tsx';
import { StatusBar } from '../molecules/StatusBar.tsx';

/**
 * The 3D office. Memoized: it takes no avatar pictures, so their arrival does not redraw it.
 */
export const CenterStage = memo(
  ({
    snapshot,
    speeches,
    connection,
    error,
    selectedId,
    theme,
    deskVisit,
    onSelect,
    onRetry,
  }: {
    snapshot: OfficeSnapshot | null;
    speeches: SceneSpeeches;
    connection: ConnectionState;
    error: string | null;
    selectedId: string | null;
    theme: ResolvedTheme;
    deskVisit?: { agentId: string } | null;
    onSelect: (id: string | null) => void;
    onRetry: () => void;
  }) => {
    const counts = snapshot ? countByActivity(snapshot) : null;
    const statusSummary =
      snapshot && counts
        ? {
            workingCount: counts.working,
            queuedTasks: snapshot.health.queuedTasks,
            pendingApprovals: getPendingApprovals(snapshot.approvals).length,
            errorCount: counts.error,
            externalSessionsCount: snapshot.health.externalSessionsCount,
          }
        : null;

    return (
      <main className="stage">
        {snapshot ? (
          <OfficeViewport
            members={snapshot.agents}
            teams={snapshot.teams}
            activities={snapshot.agentActivities}
            speeches={speeches}
            selectedId={selectedId}
            deskVisit={deskVisit ?? null}
            onSelect={onSelect}
            theme={theme}
          />
        ) : (
          <ConnectionCard connection={connection} error={error} onRetry={onRetry} />
        )}
        <StatusBar connection={connection} summary={statusSummary} onRetry={onRetry} />
      </main>
    );
  },
);
