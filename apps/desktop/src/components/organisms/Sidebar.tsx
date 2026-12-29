import { isReservationWaiting } from '@agents-office-app/domain';
import type { OfficeSnapshot } from '@agents-office-app/domain';
import type { OfficeActions } from '../../application/actions/office-actions.ts';
import type { SidebarTab } from '../../domain/shell/ui-state.ts';
import { isTaskActive } from '../../domain/task/task-filter.ts';
import { ExternalSessionList } from '../molecules/ExternalSessionList.tsx';
import { SidebarTabs } from '../molecules/SidebarTabs.tsx';
import { AgentRosterPanel } from './AgentRosterPanel.tsx';
import { TaskListPanel } from './TaskListPanel.tsx';

/** Names the agent each external session is counted as, keyed by PID. */
const externalAgentNames = (snapshot: OfficeSnapshot): Record<number, string> => {
  const names = new Map(snapshot.agents.map((agent) => [agent.id, agent.displayName]));
  return Object.fromEntries(
    Object.entries(snapshot.agentExternalSessions ?? {}).flatMap(([agentId, session]) => {
      const name = names.get(agentId);
      return name ? [[session.pid, name]] : [];
    }),
  );
};

export const Sidebar = ({
  snapshot,
  avatarUrls,
  selectedId,
  shownTaskId = null,
  tab,
  onTabChange,
  actions,
}: {
  snapshot: OfficeSnapshot | null;
  avatarUrls?: Readonly<Record<string, string>> | undefined;
  selectedId: string | null;
  /** The request whose conversation the inspector holds. */
  shownTaskId?: string | null;
  tab: SidebarTab;
  onTabChange: (tab: SidebarTab) => void;
  actions: OfficeActions;
}) => {
  // A reservation that missed its time waits for an answer, so it is counted to be noticed.
  const activeTasks =
    (snapshot?.tasks.filter((task) => isTaskActive(task.status)).length ?? 0) +
    (snapshot?.schedules?.filter(isReservationWaiting).length ?? 0);
  return (
    <nav className="sidebar panel" aria-label="社員と仕事">
      <SidebarTabs
        tab={tab}
        agentCount={snapshot?.agents.length ?? 0}
        activeTaskCount={activeTasks}
        onChange={onTabChange}
      />
      <div className="sidebar__scroll" role="tabpanel">
        {!snapshot ? (
          <p className="empty">読み込み中…</p>
        ) : tab === 'agents' ? (
          <AgentRosterPanel
            snapshot={snapshot}
            avatarUrls={avatarUrls}
            selectedId={selectedId}
            actions={actions}
          />
        ) : (
          <TaskListPanel snapshot={snapshot} shownTaskId={shownTaskId} actions={actions} />
        )}
        {snapshot && snapshot.externalSessions.length > 0 && (
          <ExternalSessionList
            sessions={snapshot.externalSessions}
            agentNames={externalAgentNames(snapshot)}
          />
        )}
      </div>
    </nav>
  );
};
