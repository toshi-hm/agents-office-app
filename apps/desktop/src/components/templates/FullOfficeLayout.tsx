import type { OfficeSnapshot } from '@agents-office-app/domain';
import type { SceneSpeeches } from '@agents-office-app/office-scene';
import type { OfficeSelection } from '../../hooks/useOfficeSelection.ts';
import type { ConnectionState } from '../../lib/api/store-state.ts';
import type { ResolvedTheme, ThemePreference } from '../../lib/theme.ts';
import { getPendingApprovals } from '../../lib/view/summaries.ts';
import type { OfficeActions } from '../actions.ts';
import { AgentInspector } from '../organisms/AgentInspector.tsx';
import { CenterStage } from '../organisms/CenterStage.tsx';
import { Sidebar } from '../organisms/Sidebar.tsx';
import { TitleBar } from '../organisms/TitleBar.tsx';

/** Title bar above the sidebar, the 3D office and the inspector. */
export function FullOfficeLayout(props: {
  snapshot: OfficeSnapshot | null;
  speeches: SceneSpeeches;
  connection: ConnectionState;
  error: string | null;
  theme: ResolvedTheme;
  themePreference: ThemePreference;
  pinned: boolean;
  selection: OfficeSelection;
  actions: OfficeActions;
  onThemeChange: (theme: ThemePreference) => void;
  onTogglePin: () => void;
  onSchedules: () => void;
  onMini: () => void;
  onRetry: () => void;
}) {
  const { snapshot, selection, actions } = props;
  const { selectedId, selected, selectedLogs, tab, setTab } = selection;
  return (
    <>
      <TitleBar
        health={snapshot?.health ?? null}
        pendingApprovals={snapshot ? getPendingApprovals(snapshot.approvals).length : 0}
        ready={snapshot !== null}
        demoBusy={actions.isBusy('demo')}
        pinned={props.pinned}
        theme={props.themePreference}
        onShowApprovals={selection.showNextApproval}
        onDemo={() => actions.runDemo('kickoff')}
        onNewTask={() => actions.openTaskModal()}
        onNewAgent={() => actions.openAgentModal()}
        onSettings={actions.openSettingsModal}
        onSchedules={props.onSchedules}
        onTogglePin={props.onTogglePin}
        onMini={props.onMini}
        onThemeChange={props.onThemeChange}
      />
      <div className="workspace">
        <Sidebar
          snapshot={snapshot}
          selectedId={selectedId}
          tab={tab}
          onTabChange={setTab}
          actions={actions}
        />
        <CenterStage
          snapshot={snapshot}
          speeches={props.speeches}
          connection={props.connection}
          error={props.error}
          selectedId={selectedId}
          theme={props.theme}
          deskVisit={selection.deskVisit}
          onSelect={actions.select}
          onRetry={props.onRetry}
        />
        <AgentInspector
          snapshot={snapshot}
          agent={selected}
          taskId={selection.taskId}
          taskOpens={selection.taskOpens}
          onNavigate={selection.noteNavigation}
          logs={selectedLogs}
          actions={actions}
        />
      </div>
    </>
  );
}
