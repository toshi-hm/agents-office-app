import type { Agent, CreateTaskInput, UpdateSettingsInput } from '@agents-office-app/domain';
import type { ApiClient } from '../lib/api/http-client.ts';
import type { OfficeStore } from '../lib/api/office-store.ts';
import type { AgentForm } from '../lib/view/agent-form.ts';
import { buildCreateAgentInput, buildUpdateAgentInput } from '../lib/view/agent-input.ts';
import type { PushToast } from './useToasts.ts';

export type DialogSubmitContext = Readonly<{
  api: ApiClient;
  store: OfficeStore;
  push: PushToast;
  select: (agentId: string) => void;
  /** Opens the conversation of a request just created. */
  showTask: (agentId: string, taskId: string) => void;
  /** Changes whenever the user navigates; compare before and after awaiting to respect it. */
  navigationMark: () => number;
  close: () => void;
}>;

/** Saves what a form dialog collected, then selects the agent it concerned. */
export function useDialogSubmit({ api, store, push, select, showTask, navigationMark, close }: DialogSubmitContext) {
  return {
    submitSettings: async (changes: UpdateSettingsInput) => {
      if (!Object.keys(changes).length) return close();
      await api.updateSettings(changes);
      await store.refresh();
      close();
      push({ tone: 'success', title: '設定を保存しました' });
    },
    async submitTask(input: CreateTaskInput) {
      const mark = navigationMark();
      const task = await api.createTask(input);
      close();
      push({ tone: 'success', title: '仕事を依頼しました', body: task.title });
      // Open it before the refresh so no older reply box stays usable meanwhile; the inspector shows
      // it as loading until it arrives. A choice made while waiting wins over the new request.
      if (navigationMark() === mark) showTask(task.agentId, task.id);
      await store.refresh();
    },
    async submitAgent(editing: Agent | undefined, form: AgentForm) {
      const saved = editing
        ? await api.updateAgent(editing.id, buildUpdateAgentInput(editing, form))
        : await api.createAgent(buildCreateAgentInput(form));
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
  };
}
