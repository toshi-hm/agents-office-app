import type { OfficeSnapshot } from '@agents-office-app/domain';
import { useDialogSubmit } from '../../application/hooks/useDialogSubmit.ts';
import type { DialogSubmitContext } from '../../application/hooks/useDialogSubmit.ts';
import { getDefaultTargetAgentId } from '../../domain/agent/group-agents.ts';
import type { TauriBridge } from '../../domain/ports/desktop-bridge.ts';
import type { ModalState } from '../../domain/shell/ui-state.ts';
import { DailyReportModal } from './DailyReportModal.tsx';
import { AgentModal } from './AgentModal.tsx';
import { ProjectModal } from './ProjectModal.tsx';
import { ScheduleModal } from './ScheduleModal.tsx';
import { SettingsModal } from './SettingsModal.tsx';
import { TaskModal } from './TaskModal.tsx';
import { WorktreeModal } from './WorktreeModal.tsx';

/** The form dialog that is currently open, wired to the backend. */
export const OfficeDialogs = ({
  snapshot,
  avatarUrls,
  modal,
  bridge,
  openTask,
  openWorktreesModal,
  ...context
}: DialogSubmitContext & {
  snapshot: OfficeSnapshot;
  avatarUrls?: Readonly<Record<string, string>> | undefined;
  /** The shortcuts dialog and the palette are shown by the page on their own. */
  modal: Exclude<NonNullable<ModalState>, { type: 'shortcuts' | 'palette' }>;
  bridge: TauriBridge;
  openTask: (taskId: string) => void;
  openWorktreesModal: (projectId: string, focusTarget?: string) => void;
}) => {
  const {
    submitTask,
    reserveTask,
    submitAgent,
    submitSettings,
    createSchedule,
    updateSchedule,
    deleteSchedule,
    runScheduleNow,
    createProject,
    updateProject,
    deleteProject,
  } = useDialogSubmit(context);
  const pickDirectory = (current: string) => bridge.pickWorkspaceDirectory(current || undefined);

  if (modal.type === 'task') {
    return (
      <TaskModal
        snapshot={snapshot}
        // Merely looking at an agent does not address it: only an explicit choice does.
        agentId={getDefaultTargetAgentId(snapshot.agents, modal.agentId ?? null)}
        initialForm={modal.initialForm}
        quick={modal.quick}
        canBrowse={bridge.isNative}
        onPickDirectory={pickDirectory}
        onClose={context.close}
        onSubmit={async (input) => {
          await submitTask(input);
          modal.quick?.onSent();
        }}
        onReserve={async (input) => {
          await reserveTask(input);
          modal.quick?.onSent();
        }}
      />
    );
  }
  if (modal.type === 'daily-report') {
    return <DailyReportModal snapshot={snapshot} onClose={context.close} />;
  }
  if (modal.type === 'schedules') {
    return (
      <ScheduleModal
        // Reservations are listed with the work, not with the weekly schedules.
        schedules={(snapshot.schedules ?? []).filter((schedule) => schedule.runAt === null)}
        agents={snapshot.agents}
        teams={snapshot.teams}
        projects={snapshot.projects ?? []}
        defaultAgentId={getDefaultTargetAgentId(snapshot.agents, null)}
        onClose={context.close}
        onCreate={createSchedule}
        onUpdate={updateSchedule}
        onDelete={deleteSchedule}
        onRunNow={runScheduleNow}
      />
    );
  }
  if (modal.type === 'projects') {
    return (
      <ProjectModal
        projects={snapshot.projects ?? []}
        canBrowse={bridge.isNative}
        onPickDirectory={pickDirectory}
        onCreate={createProject}
        onUpdate={updateProject}
        onDelete={deleteProject}
        onOpenWorktrees={(projectId) => openWorktreesModal(projectId)}
        onClose={context.close}
      />
    );
  }
  if (modal.type === 'worktrees') {
    return (
      <WorktreeModal
        projects={snapshot.projects ?? []}
        initialProjectId={modal.projectId}
        focusTarget={modal.focusTarget}
        api={context.api}
        onRefreshSnapshot={() => context.store.refresh()}
        onOpenPr={bridge.isNative ? bridge.openPullRequest : undefined}
        onOpenTask={openTask}
        onNotify={(title, body) => context.push({ tone: 'success', title, body })}
        onClose={context.close}
      />
    );
  }
  if (modal.type === 'settings') {
    return (
      <SettingsModal
        settings={snapshot.settings}
        git={snapshot.git}
        agents={snapshot.agents}
        canOpenSystemSettings={bridge.isNative}
        onCheckFileAccess={context.api.getFileAccess}
        onOpenSystemSettings={() => bridge.openFullDiskAccessSettings()}
        onLoadIntegrations={context.api.getIntegrations}
        onCheckIntegrations={context.api.checkIntegrations}
        onClose={context.close}
        onSubmit={submitSettings}
      />
    );
  }
  const editing = snapshot.agents.find((agent) => agent.id === modal.agentId);
  // The agent being edited may have been removed meanwhile.
  if (modal.agentId && !editing) return null;
  return (
    <AgentModal
      agent={editing}
      savedAvatarUrl={editing ? avatarUrls?.[editing.id] : undefined}
      teams={snapshot.teams}
      canBrowse={bridge.isNative}
      onPickDirectory={pickDirectory}
      onClose={context.close}
      onSubmit={(form, created) => submitAgent(editing, form, created)}
    />
  );
};
