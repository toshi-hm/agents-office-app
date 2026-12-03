import { useCallback, useMemo } from 'react';
import { useActionRunner } from '../../application/hooks/useActionRunner.ts';
import { useAgentAvatars } from '../../application/hooks/useAgentAvatars.ts';
import { useModal } from '../../application/hooks/useModal.ts';
import { useNotifications } from '../../application/hooks/useNotifications.ts';
import { useOffice } from '../../application/hooks/useOffice.ts';
import { useOfficeActions } from '../../application/hooks/useOfficeActions.ts';
import { useOfficeSelection } from '../../application/hooks/useOfficeSelection.ts';
import { useShortcuts } from '../../application/hooks/useShortcuts.ts';
import { useSpeeches } from '../../application/hooks/useSpeeches.ts';
import { useTheme } from '../../application/hooks/useTheme.ts';
import { useToasts } from '../../application/hooks/useToasts.ts';
import { useTraySync } from '../../application/hooks/useTraySync.ts';
import { useWindowMode } from '../../application/hooks/useWindowMode.ts';
import type { TauriBridge } from '../../domain/ports/desktop-bridge.ts';
import { runCommand } from '../../domain/shell/commands.ts';
import { createAvatarSource } from '../../infrastructure/avatar/avatar-cache.ts';
import { ToastStack } from '../molecules/ToastStack.tsx';
import { OfficeDialogs } from '../organisms/OfficeDialogs.tsx';
import { FullOfficePage } from './FullOfficePage.tsx';
import { MiniOfficePage } from './MiniOfficePage.tsx';

const NO_AGENTS: readonly never[] = [];

/** Top-level page orchestrating the store, application hooks, dialogs and full/mini office views. */
export const OfficePage = ({ bridge }: { bridge: TauriBridge }) => {
  const { preference, setPreference, theme } = useTheme();
  const { toasts, push, dismiss } = useToasts();
  const notify = useNotifications(bridge, push);
  const { api, store, state } = useOffice(bridge, notify);
  const { snapshot, connection, error } = state;
  const speeches = useSpeeches(snapshot, state.logs);
  const { busy, run, fail } = useActionRunner(push);
  const {
    modal,
    openTaskModal,
    openAgentModal,
    openSettingsModal,
    openSchedulesModal,
    closeModal,
  } = useModal(snapshot);
  const { mode, pinned, togglePin, changeMode } = useWindowMode({
    bridge,
    run,
    fail,
    closeModal,
  });
  const selection = useOfficeSelection(store, state);
  const { selectedId, setSelectedId: select, visitDesk, showTask, navigationMark } = selection;
  const avatarSource = useMemo(() => createAvatarSource(api.getAgentAvatar), [api]);
  // The mini office shows a picture only in the selected agent's popover (dialogs open in the full
  // office only), so it loads that one alone.
  const shownAgents = useMemo(() => {
    const agents = snapshot?.agents ?? NO_AGENTS;
    return mode === 'mini' ? agents.filter((agent) => agent.id === selectedId) : agents;
  }, [snapshot?.agents, mode, selectedId]);
  // Asked again when the connection is live once more; pictures already loaded come from the cache.
  const avatarUrls = useAgentAvatars(shownAgents, avatarSource, connection === 'live');
  const refresh = useCallback(() => void store.refresh(), [store]);

  useShortcuts(bridge, (command) =>
    runCommand(command, {
      mode,
      modalOpen: modal !== null,
      ready: snapshot !== null,
      closeModal,
      clearSelection: () => select(null),
      refresh,
      changeMode,
      openTaskModal: () => openTaskModal(),
    }),
  );
  useTraySync(bridge, snapshot, connection);

  const context = { api, store, bridge, run, push, select, visitDesk, showTask, navigationMark };
  const actions = useOfficeActions({
    ...context,
    busy,
    openTaskModal,
    openAgentModal,
    openSettingsModal,
    openTask: selection.openTask,
  });
  const office = { snapshot, connection, error, theme, pinned, actions, speeches, avatarUrls };

  return (
    <div className="app" data-mode={mode} data-native={bridge.isNative}>
      {mode === 'mini' ? (
        <MiniOfficePage
          {...office}
          selectedId={selectedId}
          deskVisit={selection.deskVisit}
          native={bridge.isNative}
          onTogglePin={togglePin}
          onExpand={() => changeMode('full', closeModal)}
          onRetry={refresh}
        />
      ) : (
        <FullOfficePage
          {...office}
          selection={selection}
          themePreference={preference}
          onThemeChange={setPreference}
          onTogglePin={togglePin}
          onSchedules={openSchedulesModal}
          onMini={() => changeMode('mini', closeModal)}
          onRetry={refresh}
        />
      )}
      {mode === 'full' && snapshot && modal && (
        <OfficeDialogs
          {...context}
          snapshot={snapshot}
          avatarUrls={avatarUrls}
          modal={modal}
          close={closeModal}
        />
      )}
      <ToastStack toasts={toasts} onSelectAgent={select} onDismiss={dismiss} />
    </div>
  );
};
