import { TemplateContext } from '../organisms/TemplatePicker.tsx';
import type { OfficeSnapshot } from '@agents-office-app/domain';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAppUpdate } from '../../application/hooks/useAppUpdate.ts';
import { useActionRunner } from '../../application/hooks/useActionRunner.ts';
import { useAgentAvatars } from '../../application/hooks/useAgentAvatars.ts';
import { useModal } from '../../application/hooks/useModal.ts';
import { useNotifications } from '../../application/hooks/useNotifications.ts';
import { useOffice } from '../../application/hooks/useOffice.ts';
import { useOfficeActions } from '../../application/hooks/useOfficeActions.ts';
import { useOfficeSelection } from '../../application/hooks/useOfficeSelection.ts';
import { useReadResults } from '../../application/hooks/useReadResults.ts';
import { useShortcutBindings } from '../../application/hooks/useShortcutBindings.ts';
import { useShortcuts } from '../../application/hooks/useShortcuts.ts';
import { useSpeeches } from '../../application/hooks/useSpeeches.ts';
import { useTheme } from '../../application/hooks/useTheme.ts';
import { useToasts } from '../../application/hooks/useToasts.ts';
import { useTraySync } from '../../application/hooks/useTraySync.ts';
import { useVoiceSetup } from '../../application/hooks/useVoiceSetup.ts';
import { useWindowMode } from '../../application/hooks/useWindowMode.ts';
import { createDraftStore } from '../../application/store/draft-store.ts';
import { stepAgentId } from '../../domain/agent/group-agents.ts';
import { dropSettledDrafts } from '../../domain/approval/delegation-plan.ts';
import type { PlanDrafts } from '../../domain/approval/delegation-plan.ts';
import { getPendingApprovals } from '../../domain/approval/pending-approvals.ts';
import type { TauriBridge } from '../../domain/ports/desktop-bridge.ts';
import type { PaletteItem } from '../../domain/shell/command-palette.ts';
import { runCommand } from '../../domain/shell/commands.ts';
import type { CommandContext } from '../../domain/shell/commands.ts';
import { nextTheme } from '../../domain/shell/theme.ts';
import { isDraftReachable } from '../../domain/task/quick-draft.ts';
import type { Toast } from '../../domain/shell/toast.ts';
import { createAvatarSource } from '../../infrastructure/avatar/avatar-cache.ts';
import { focusTaskSearch, isSidebarVisible } from '../../infrastructure/dom/focus-trap.ts';
import { hasUnsentInput } from '../../infrastructure/dom/unsent-input.ts';
import { ToastStack } from '../molecules/ToastStack.tsx';
import { CostBudgetNotice } from '../molecules/CostBudgetNotice.tsx';
import { UpdateNotice } from '../molecules/UpdateNotice.tsx';
import { CommandPalette } from '../organisms/CommandPalette.tsx';
import { AttachmentContext } from '../organisms/AttachmentBar.tsx';
import { OfficeDialogs } from '../organisms/OfficeDialogs.tsx';
import { PlanDraftsContext } from '../organisms/plan-drafts.ts';
import { DraftsContext } from '../organisms/KeptDraft.tsx';
import { ReadResultsContext } from '../organisms/read-results.ts';
import { ShortcutsModal } from '../organisms/ShortcutsModal.tsx';
import { VoiceContext } from '../organisms/VoiceButton.tsx';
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
  const [drafts] = useState(createDraftStore);
  const [planDrafts] = useState<PlanDrafts>(() => new Map());
  useEffect(() => {
    if (snapshot) dropSettledDrafts(planDrafts, snapshot.approvals);
  }, [planDrafts, snapshot]);
  const speeches = useSpeeches(snapshot, state.logs);
  const { busy, run, fail } = useActionRunner(push);
  const {
    modal,
    openTaskModal,
    openAgentModal,
    openSettingsModal,
    openSchedulesModal,
    openDailyReportModal,
    openProjectsModal,
    openWorktreesModal,
    openShortcutsModal,
    openPalette,
    closeModal,
  } = useModal(snapshot);
  const readResults = useReadResults(snapshot?.tasks, modal !== null);
  const shortcuts = useShortcutBindings();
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

  const commandContext: CommandContext = {
    mode,
    modalOpen: modal !== null,
    ready: snapshot !== null,
    closeModal,
    clearSelection: () => select(null),
    refresh,
    changeMode,
    openTaskModal: () => openTaskModal(),
    askPresident: () =>
      openTaskModal(snapshot?.agents.find((agent) => agent.role === 'president')?.id),
    openAgentModal: () => openAgentModal(),
    openSettingsModal,
    openSchedulesModal,
    openDailyReportModal,
    openShortcutsModal,
    openPalette,
    showAgents: () => selection.setTab('agents'),
    showTasks: () => selection.setTab('tasks'),
    searchTasks: () => {
      // A narrow window hides the sidebar, so there is no search box to show.
      if (!isSidebarVisible()) return;
      selection.setTab('tasks');
      focusTaskSearch();
    },
    // Without a pending approval there is nothing to show; keep the current selection.
    showApproval: () => {
      if (snapshot && getPendingApprovals(snapshot.approvals).length > 0) {
        selection.showNextApproval();
      }
    },
    selectAgent: (step) => {
      if (!snapshot) return;
      const next = stepAgentId(snapshot.teams, snapshot.agents, selectedId, step);
      if (next) select(next);
    },
    togglePin,
    cycleTheme: () => setPreference(nextTheme(preference)),
  };
  useShortcuts(bridge, shortcuts.bindings, (command) => runCommand(command, commandContext));
  const runPaletteItem = (item: PaletteItem) => {
    closeModal();
    if (item.kind === 'command') runCommand(item.id, { ...commandContext, modalOpen: false });
    else if (item.kind === 'agent') select(item.id);
    else selection.openTask(item.id);
  };
  const openToast = ({ taskId, agentId }: Toast) => {
    if (taskId && snapshot?.tasks.some((task) => task.id === taskId)) {
      selection.openTask(taskId);
      // The mini office has no conversation to show.
      if (mode === 'mini') changeMode('full', closeModal);
    } else if (agentId) select(agentId);
  };
  useTraySync(bridge, snapshot, connection);

  const context = { api, store, bridge, run, push, select, visitDesk, showTask, navigationMark };
  const actions = useOfficeActions({
    ...context,
    busy,
    openTaskModal,
    openAgentModal,
    openSettingsModal,
    openWorktreesModal,
    openTask: selection.openTask,
  });
  const [voiceSession, setVoiceSession] = useState(0);
  useEffect(() => bridge.onWindowHidden(() => setVoiceSession((current) => current + 1)), [bridge]);
  const voiceReady = useCallback(
    () => push({ tone: 'success', title: '音声入力を使えるようになりました' }),
    [push],
  );
  const { status, install, cancel } = useVoiceSetup(api, connection === 'live', voiceReady, fail);
  const voice = useMemo(
    () => ({
      transcribe: api.transcribe,
      onError: fail,
      session: voiceSession,
      status,
      install,
      cancel,
    }),
    [api, fail, voiceSession, status, install, cancel],
  );
  const macFileAccess = snapshot?.settings.macFileAccess ?? false;
  const attachments = useMemo(
    () => ({
      pickFiles: bridge.isNative ? bridge.pickAttachmentFiles : null,
      save: api.saveAttachment,
      onDrop: bridge.onFileDrop,
      onError: fail,
      macFileAccess,
    }),
    [api, bridge, fail, macFileAccess],
  );
  // Restarting stops running work and drops what is being written. The backend is asked afresh, so
  // only a task started in the moment before it closes can still be caught.
  const canRestart = useCallback(async () => {
    const isBusy = (office: OfficeSnapshot) =>
      hasUnsentInput() ||
      // Written in a form that is not on screen now (#280).
      drafts.unsentKeys().some((key) => isDraftReachable(key, office)) ||
      office.tasks.some(({ status: task }) => task === 'running' || task === 'waiting_approval');
    const shown = store.getState().snapshot;
    if (modal !== null || (shown && isBusy(shown))) return false;
    return !isBusy(await api.getSnapshot());
  }, [api, store, modal, drafts]);
  const appUpdate = useAppUpdate(bridge, canRestart, fail);
  const office = { snapshot, connection, error, theme, pinned, actions, speeches, avatarUrls };

  const page = (
    // A dialog covers the page's own voice button, so taking it away ends a recording there.
    <VoiceContext value={modal ? null : voice}>
      <div className="app" data-mode={mode} data-native={bridge.isNative}>
        <CostBudgetNotice snapshot={snapshot} />
        {mode === 'mini' ? (
          <MiniOfficePage
            {...office}
            selectedId={selectedId}
            deskVisit={selection.deskVisit}
            native={bridge.isNative}
            onTogglePin={togglePin}
            onExpand={() => changeMode('full', closeModal)}
            expandShortcut={shortcuts.bindings['toggle-mini']}
            onRetry={refresh}
          />
        ) : (
          <FullOfficePage
            {...office}
            selection={selection}
            themePreference={preference}
            onThemeChange={setPreference}
            onTogglePin={togglePin}
            shortcuts={shortcuts.bindings}
            onSchedules={openSchedulesModal}
            onProjects={openProjectsModal}
            onShortcuts={openShortcutsModal}
            onMini={() => changeMode('mini', closeModal)}
            onRetry={refresh}
          />
        )}
        {mode === 'full' && modal?.type === 'shortcuts' && (
          <ShortcutsModal
            bindings={shortcuts.bindings}
            onSave={shortcuts.save}
            onClose={closeModal}
          />
        )}
        {mode === 'full' && snapshot && modal?.type === 'palette' && (
          <CommandPalette
            agents={snapshot.agents}
            tasks={snapshot.tasks}
            bindings={shortcuts.bindings}
            onRun={runPaletteItem}
          />
        )}
        {mode === 'full' &&
          snapshot &&
          modal &&
          modal.type !== 'shortcuts' &&
          modal.type !== 'palette' && (
            <VoiceContext value={voice}>
              <OfficeDialogs
                {...context}
                snapshot={snapshot}
                avatarUrls={avatarUrls}
                modal={modal}
                openTask={selection.openTask}
                openWorktreesModal={openWorktreesModal}
                close={closeModal}
              />
            </VoiceContext>
          )}
        {appUpdate.update && (
          <UpdateNotice
            {...appUpdate.update}
            onInstall={() => void appUpdate.install()}
            onRestart={appUpdate.restart}
            onDismiss={appUpdate.dismiss}
          />
        )}
        <ToastStack toasts={toasts} onOpen={openToast} onDismiss={dismiss} />
      </div>
    </VoiceContext>
  );
  return (
    <TemplateContext value={{ api, agents: snapshot?.agents ?? [], teams: snapshot?.teams ?? [] }}>
      <AttachmentContext value={attachments}>
        <PlanDraftsContext value={planDrafts}>
          <ReadResultsContext value={readResults}>
            <DraftsContext value={drafts}>{page}</DraftsContext>
          </ReadResultsContext>
        </PlanDraftsContext>
      </AttachmentContext>
    </TemplateContext>
  );
};
