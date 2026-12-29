import type { OfficeSnapshot } from '@agents-office-app/domain';
import type { SceneSpeeches } from '@agents-office-app/office-scene';
import type { OfficeActions } from '../../application/actions/office-actions.ts';
import type { OfficeSelection } from '../../application/hooks/useOfficeSelection.ts';
import { getPendingApprovals } from '../../domain/approval/pending-approvals.ts';
import type { ConnectionState } from '../../domain/office/connection.ts';
import type { ShortcutBindings } from '../../domain/shell/shortcuts.ts';
import type { ResolvedTheme, ThemePreference } from '../../domain/shell/theme.ts';
import { AgentInspector } from '../organisms/AgentInspector.tsx';
import { CenterStage } from '../organisms/CenterStage.tsx';
import { Sidebar } from '../organisms/Sidebar.tsx';
import { TitleBar } from '../organisms/TitleBar.tsx';
import { FullOfficeLayout } from '../templates/FullOfficeLayout.tsx';

/** Full desktop office page wiring live snapshot, selection and actions into the 3-pane template. */
export const FullOfficePage = (props: {
  snapshot: OfficeSnapshot | null;
  speeches: SceneSpeeches;
  avatarUrls?: Readonly<Record<string, string>> | undefined;
  connection: ConnectionState;
  error: string | null;
  theme: ResolvedTheme;
  themePreference: ThemePreference;
  pinned: boolean;
  shortcuts: ShortcutBindings;
  selection: OfficeSelection;
  actions: OfficeActions;
  onThemeChange: (theme: ThemePreference) => void;
  onTogglePin: () => void;
  onSchedules: () => void;
  onProjects: () => void;
  onShortcuts: () => void;
  onMini: () => void;
  onRetry: () => void;
}) => {
  const { snapshot, avatarUrls, selection, actions } = props;
  const { selectedId, selected, selectedLogs, tab, setTab } = selection;
  return (
    <FullOfficeLayout
      titleBar={
        <TitleBar
          health={snapshot?.health ?? null}
          pendingApprovals={snapshot ? getPendingApprovals(snapshot.approvals).length : 0}
          ready={snapshot !== null}
          demoBusy={actions.isBusy('demo')}
          pinned={props.pinned}
          theme={props.themePreference}
          shortcuts={props.shortcuts}
          onShowApprovals={selection.showNextApproval}
          onDemo={() => actions.runDemo('kickoff')}
          onNewTask={() => actions.openTaskModal()}
          onNewAgent={() => actions.openAgentModal()}
          onSettings={actions.openSettingsModal}
          onSchedules={props.onSchedules}
          onProjects={props.onProjects}
          onShortcuts={props.onShortcuts}
          onTogglePin={props.onTogglePin}
          onMini={props.onMini}
          onThemeChange={props.onThemeChange}
        />
      }
      sidebar={
        <Sidebar
          snapshot={snapshot}
          avatarUrls={avatarUrls}
          selectedId={selectedId}
          shownTaskId={selection.shownTaskId}
          tab={tab}
          onTabChange={setTab}
          actions={actions}
        />
      }
      stage={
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
      }
      inspector={
        <AgentInspector
          snapshot={snapshot}
          agent={selected}
          avatarUrls={avatarUrls}
          taskId={selection.taskId}
          taskOpens={selection.taskOpens}
          onNavigate={selection.noteNavigation}
          onHoldTask={selection.holdTask}
          logs={selectedLogs}
          actions={actions}
        />
      }
    />
  );
};
