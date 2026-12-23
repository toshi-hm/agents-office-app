import { deriveTaskTitle } from '../../domain/task/task-form.ts';
import type { ActionContext } from './action-context.ts';
import type { OfficeActions } from './office-actions.ts';

export const createTaskUseCases = ({
  api,
  store,
  run,
  push,
  visitDesk,
  showTask,
  navigationMark,
}: ActionContext): Pick<
  OfficeActions,
  | 'taskChanges'
  | 'decide'
  | 'stopTask'
  | 'retryTask'
  | 'resumeTask'
  | 'sendReservation'
  | 'cancelReservation'
  | 'assign'
  | 'archiveTask'
  | 'instructTask'
> => ({
  taskChanges: api.taskChanges,
  decide: (approvalId, decision, delegations) =>
    void run(`approval:${approvalId}`, async () => {
      await api.decideApproval(approvalId, decision, delegations);
      await store.refresh();
    }),
  stopTask: (taskId) =>
    void run(`stop:${taskId}`, async () => {
      await api.stopTask(taskId);
      await store.refresh();
    }),
  retryTask: (taskId) =>
    void run(`retry:${taskId}`, async () => {
      const mark = navigationMark();
      const task = await api.retryTask(taskId);
      push({
        tone: 'success',
        title: '仕事をもう一度依頼しました',
        body: task.title,
        agentId: task.agentId,
      });
      if (navigationMark() === mark) showTask(task.agentId, task.id);
      await store.refresh();
    }),
  resumeTask: (taskId) =>
    void run(`resume:${taskId}`, async () => {
      const task = await api.resumeTask(taskId);
      push({
        tone: 'success',
        title: '仕事を続きから再開しました',
        body: task.title,
        agentId: task.agentId,
      });
      await store.refresh();
    }),
  sendReservation: (scheduleId) =>
    void run(`reservation:${scheduleId}`, async () => {
      const task = await api.runSchedule(scheduleId);
      push({
        tone: 'success',
        title: '仕事を依頼しました',
        body: task.title,
        agentId: task.agentId,
      });
      await store.refresh();
    }),
  cancelReservation: (scheduleId) =>
    void run(`reservation:${scheduleId}`, async () => {
      await api.deleteSchedule(scheduleId);
      push({ tone: 'success', title: '予約を取り消しました' });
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
  assign: (agentId, prompt, projectId, relay) =>
    run(`assign:${agentId}`, async () => {
      const mark = navigationMark();
      const text = prompt.trim();
      const title = deriveTaskTitle(text);
      // Only the request itself: every setting follows the agent on the server.
      const task = await api.createTask({
        title,
        prompt: text,
        agentId,
        kind: 'task',
        ...(projectId ? { projectId } : {}),
        ...(relay?.length
          ? { relay: relay.map(({ agentId, prompt }) => ({ agentId, prompt: prompt.trim() })) }
          : {}),
      });
      push({ tone: 'success', title: '仕事を依頼しました', body: title, agentId });
      // A follow-up instruction should go to the request just sent, not to older work, unless the
      // user has moved on to something else meanwhile. It shows as loading until the refresh.
      // Moving there only now keeps the form, with everything typed, when sending fails.
      if (navigationMark() === mark) {
        visitDesk(agentId);
        showTask(agentId, task.id);
      }
      await store.refresh();
    }),
});
