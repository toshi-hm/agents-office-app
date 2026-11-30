import type { OfficeSnapshot } from '@agents-office-app/domain';
import { useDialogSubmit } from '../../hooks/useDialogSubmit.ts';
import type { DialogSubmitContext } from '../../hooks/useDialogSubmit.ts';
import type { ModalState } from '../../hooks/useModal.ts';
import type { TauriBridge } from '../../lib/tauri/types.ts';
import { getDefaultTargetAgentId } from '../../lib/view/group-agents.ts';
import { AgentModal } from './AgentModal.tsx';
import { ScheduleModal } from './ScheduleModal.tsx';
import { SettingsModal } from './SettingsModal.tsx';
import { TaskModal } from './TaskModal.tsx';

/** The form dialog that is currently open, wired to the backend. */
export function OfficeDialogs({
  snapshot,
  modal,
  bridge,
  visitDesk,
  ...context
}: DialogSubmitContext & {
  snapshot: OfficeSnapshot;
  modal: NonNullable<ModalState>;
  bridge: TauriBridge;
  visitDesk: (agentId: string) => void;
}) {
  const { submitTask, submitAgent, submitSettings } = useDialogSubmit(context);
  const pickDirectory = (current: string) =>
    bridge.pickWorkspaceDirectory(current || undefined);

  if (modal.type === 'task') {
    return (
      <TaskModal
        snapshot={snapshot}
        // Merely looking at an agent does not address it: only an explicit choice does.
        agentId={getDefaultTargetAgentId(snapshot.agents, modal.agentId ?? null)}
        canBrowse={bridge.isNative}
        onPickDirectory={pickDirectory}
        onClose={context.close}
        onSubmit={submitTask}
        onVisitDesk={visitDesk}
      />
    );
  }
  if (modal.type === 'schedules') {
    const { api, store, push } = context;
    const saved = async (title: string, body?: string) => {
      await store.refresh();
      push({ tone: 'success', title, body });
    };
    return (
      <ScheduleModal
        schedules={snapshot.schedules ?? []}
        agents={snapshot.agents}
        teams={snapshot.teams}
        defaultAgentId={getDefaultTargetAgentId(snapshot.agents, null)}
        onClose={context.close}
        onCreate={async (input) => saved('定期依頼を追加しました', (await api.createSchedule(input)).title)}
        onUpdate={async (scheduleId, input) =>
          saved('定期依頼を更新しました', (await api.updateSchedule(scheduleId, input)).title)}
        onDelete={async (scheduleId) => {
          await api.deleteSchedule(scheduleId);
          await saved('定期依頼を削除しました');
        }}
        onRunNow={async (scheduleId) => saved('仕事を依頼しました', (await api.runSchedule(scheduleId)).title)}
      />
    );
  }
  if (modal.type === 'settings') {
    return (
      <SettingsModal
        settings={snapshot.settings}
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
      teams={snapshot.teams}
      canBrowse={bridge.isNative}
      onPickDirectory={pickDirectory}
      onClose={context.close}
      onSubmit={(form) => submitAgent(editing, form)}
    />
  );
}
