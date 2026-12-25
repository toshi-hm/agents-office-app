import type {
  Agent,
  CreateProjectInput,
  CreateReservationInput,
  CreateScheduleInput,
  CreateTaskInput,
  UpdateProjectInput,
  UpdateScheduleInput,
  UpdateSettingsInput,
} from '@agents-office-app/domain';
import type { AgentForm } from '../../domain/agent/agent-form.ts';
import { buildCreateAgentInput, buildUpdateAgentInput } from '../../domain/agent/agent-input.ts';
import type { OfficeRepository, OfficeStore } from '../../domain/ports/office-repository.ts';
import type { PushToast } from '../../domain/shell/toast.ts';

export type DialogSubmitContext = Readonly<{
  api: OfficeRepository;
  store: OfficeStore;
  push: PushToast;
  select: (agentId: string) => void;
  visitDesk: (agentId: string) => void;
  /** Opens the conversation of a request just created. */
  showTask: (agentId: string, taskId: string) => void;
  /** Changes whenever the user navigates; compare before and after awaiting to respect it. */
  navigationMark: () => number;
  close: () => void;
}>;

/** Application use cases for form dialogs (tasks, agents, settings, schedules). */
export const createDialogUseCases = ({
  api,
  store,
  push,
  select,
  visitDesk,
  showTask,
  navigationMark,
  close,
}: DialogSubmitContext) => {
  const notifySaved = async (title: string, body?: string) => {
    await store.refresh();
    push({ tone: 'success', title, body });
  };

  return {
    submitSettings: async (changes: UpdateSettingsInput) => {
      if (!Object.keys(changes).length) return close();
      await api.updateSettings(changes);
      await store.refresh();
      close();
      push({ tone: 'success', title: '設定を保存しました' });
    },
    submitTask: async (input: CreateTaskInput) => {
      const mark = navigationMark();
      const task = await api.createTask(input);
      close();
      push({ tone: 'success', title: '仕事を依頼しました', body: task.title });
      // Open it before the refresh so no older reply box stays usable meanwhile; the inspector shows
      // it as loading until it arrives. A choice made while waiting wins over the new request.
      if (navigationMark() === mark) {
        visitDesk(task.agentId);
        showTask(task.agentId, task.id);
      }
      await store.refresh();
    },
    reserveTask: async (input: CreateReservationInput) => {
      const schedule = await api.createSchedule(input);
      close();
      await notifySaved('依頼を予約しました', schedule.title);
    },
    /** `created` keeps an agent whose picture failed to save, so trying again adds no second one. */
    submitAgent: async (
      editing: Agent | undefined,
      form: AgentForm,
      created: { current: Agent | null },
    ) => {
      const existing = editing ?? created.current;
      const saved = existing
        ? await api.updateAgent(existing.id, buildUpdateAgentInput(existing, form))
        : await api.createAgent(buildCreateAgentInput(form));
      if (!editing) created.current = saved;
      if (form.avatar.kind === 'set') await api.setAgentAvatar(saved.id, form.avatar.image);
      if (form.avatar.kind === 'remove') await api.clearAgentAvatar(saved.id);
      await store.refresh();
      close();
      select(saved.id);
      push({
        tone: 'success',
        title: editing ? '社員の設定を保存しました' : '社員を追加しました',
        body: saved.displayName,
      });
    },
    createSchedule: async (input: CreateScheduleInput) =>
      notifySaved('定期依頼を追加しました', (await api.createSchedule(input)).title),
    updateSchedule: async (scheduleId: string, input: UpdateScheduleInput) =>
      notifySaved('定期依頼を更新しました', (await api.updateSchedule(scheduleId, input)).title),
    deleteSchedule: async (scheduleId: string) => {
      await api.deleteSchedule(scheduleId);
      await notifySaved('定期依頼を削除しました');
    },
    createProject: async (input: CreateProjectInput) =>
      notifySaved('プロジェクトを追加しました', (await api.createProject(input)).name),
    updateProject: async (projectId: string, input: UpdateProjectInput) =>
      notifySaved('プロジェクトを更新しました', (await api.updateProject(projectId, input)).name),
    deleteProject: async (projectId: string) => {
      await api.deleteProject(projectId);
      await notifySaved('プロジェクトを削除しました');
    },
    runScheduleNow: async (scheduleId: string) =>
      notifySaved('仕事を依頼しました', (await api.runSchedule(scheduleId)).title),
  };
};
