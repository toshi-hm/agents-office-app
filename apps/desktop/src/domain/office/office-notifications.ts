import type { ApprovalRequest, Task, OfficeSnapshot } from '@agents-office-app/domain';

export type OfficeNotification = Readonly<{
  kind: 'approval' | 'task' | 'budget';
  title: string;
  body: string;
  agentId?: string | undefined;
  taskId?: string;
}>;

/** Notify once per pause, including a pause first observed after reconnecting. */
export const createBudgetNotifier = (onNotify?: (notification: OfficeNotification) => void) => {
  let previous = new Set<string>();
  return (snapshot: OfficeSnapshot) => {
    const budget = snapshot.costBudget;
    const reasons = [
      ...(budget?.officeReason ? [[null, budget.officeReason] as const] : []),
      ...Object.entries(budget?.blockedAgents ?? {}),
    ];
    const current = new Set<string>();
    for (const [agentId, reason] of reasons) {
      const key = `${agentId}:${reason}`;
      current.add(key);
      if (previous.has(key)) continue;
      const name = agentId
        ? (snapshot.agents.find((agent) => agent.id === agentId)?.displayName ?? '社員')
        : 'オフィス';
      onNotify?.({
        kind: 'budget',
        title: `${name}の費用上限に達しました`,
        body: `${reason} 次の仕事は待機します。`,
        ...(agentId ? { agentId } : {}),
      });
    }
    previous = current;
  };
};

export const approvalNotification = (
  approval: ApprovalRequest,
  agentName: string,
): OfficeNotification => ({
  kind: 'approval',
  title: `${agentName}が承認を待っています`,
  body: `${approval.toolName}: ${approval.summary}`,
  agentId: approval.agentId,
  taskId: approval.taskId,
});

export const taskNotification = (task: Task, agentName: string): OfficeNotification => {
  const outcome = task.status === 'succeeded' ? '完了' : task.status === 'failed' ? '失敗' : '停止';
  return {
    kind: 'task',
    title: `${agentName}の仕事が${outcome}しました`,
    body: task.title,
    agentId: task.agentId,
    taskId: task.id,
  };
};

/** Delivers each keyed notification at most once, even when the stream replays events. */
export const createNotifier = (onNotify?: (notification: OfficeNotification) => void) => {
  const notified = new Set<string>();
  return (key: string, notification: OfficeNotification) => {
    if (notified.has(key)) return;
    notified.add(key);
    onNotify?.(notification);
  };
};
