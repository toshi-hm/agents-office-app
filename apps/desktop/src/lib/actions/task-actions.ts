import type { OfficeActions } from '../../components/actions.ts';
import { deriveTaskTitle } from '../view/task-form.ts';
import type { ActionContext } from './context.ts';

export function createTaskActions({
  api,
  store,
  run,
  push,
  visitDesk,
  showTask,
  navigationMark,
}: ActionContext): Pick<OfficeActions, 'decide' | 'stopTask' | 'assign' | 'archiveTask' | 'instructTask'> {
  return {
    decide: (approvalId, decision) =>
      void run(`approval:${approvalId}`, async () => {
        await api.decideApproval(approvalId, decision);
        await store.refresh();
      }),
    stopTask: (taskId) =>
      void run(`stop:${taskId}`, async () => {
        await api.stopTask(taskId);
        await store.refresh();
      }),
    archiveTask: (taskId, archived) =>
      void run(`archive:${taskId}`, async () => {
        await api.archiveTask(taskId, archived);
        await store.refresh();
      }),
    instructTask: (taskId, prompt) =>
      run(`instruct:${taskId}`, async () => {
        await api.instructTask(taskId, prompt.trim());
        await store.refresh();
        push({ tone: 'success', title: '追加指示を送りました' });
      }),
    assign: (agentId, prompt) =>
      run(`assign:${agentId}`, async () => {
        visitDesk(agentId);
        const mark = navigationMark();
        const text = prompt.trim();
        const title = deriveTaskTitle(text);
        // Only the request itself: every setting follows the agent on the server.
        const task = await api.createTask({ title, prompt: text, agentId, kind: 'task' });
        push({ tone: 'success', title: '仕事を依頼しました', body: title, agentId });
        // A follow-up instruction should go to the request just sent, not to older work, unless the
        // user has moved on to something else meanwhile. It shows as loading until the refresh.
        if (navigationMark() === mark) showTask(agentId, task.id);
        await store.refresh();
      }),
  };
}
