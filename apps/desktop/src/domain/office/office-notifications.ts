import { isMissedRunOpen } from '@agents-office-app/domain';
import type { ApprovalRequest, Task, OfficeSnapshot } from '@agents-office-app/domain';

export type OfficeNotification = Readonly<{
  kind: 'approval' | 'task' | 'budget' | 'schedule';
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

export const approvalKey = (approval: ApprovalRequest): string => `approval:${approval.id}`;

export const taskKey = (task: Task): string =>
  `task:${task.id}:${task.completedAt ?? task.updatedAt}`;

/** On the first snapshot, a skipped or failed run is news only if it is this recent: on launch. */
const MISSED_NEWS_MS = 5 * 60_000;

const newsSince = (previous: OfficeSnapshot | null, { observedAt }: OfficeSnapshot): string =>
  previous?.observedAt ?? new Date(Date.parse(observedAt) - MISSED_NEWS_MS).toISOString();

/**
 * Requests that failed at their time. One sent by hand has already told the user why. Compared with
 * the previous snapshot, not its time: a run can fail in the very millisecond that one was made.
 */
const failedSchedules = (
  previous: OfficeSnapshot | null,
  snapshot: OfficeSnapshot,
): readonly (readonly [key: string, notification: OfficeNotification])[] => {
  const lastRuns = new Map(previous?.schedules?.map(({ id, lastRunAt }) => [id, lastRunAt]));
  const isNews = (id: string, failedAt: string) =>
    previous ? lastRuns.get(id) !== failedAt : failedAt > newsSince(null, snapshot);
  return (snapshot.schedules ?? []).flatMap(
    ({ id, title, runAt, lastError, lastRunAt, lastScheduledAt }) =>
      lastError && lastRunAt && lastRunAt === lastScheduledAt && isNews(id, lastRunAt)
        ? [
            [
              `failed:${id}@${lastRunAt}`,
              {
                kind: 'schedule',
                title: `${runAt ? '予約した依頼' : '定期依頼'}を送れませんでした`,
                body: `「${title}」: ${lastError}`,
              },
            ] as const,
          ]
        : [],
  );
};

/** One notification for every weekly request found skipped since the `previous` snapshot. */
const missedSchedules = (
  previous: OfficeSnapshot | null,
  snapshot: OfficeSnapshot,
): readonly (readonly [key: string, notification: OfficeNotification])[] => {
  const since = newsSince(previous, snapshot);
  const missed = (snapshot.schedules ?? []).filter(
    (schedule) =>
      schedule.missedNoticedAt !== null &&
      schedule.missedNoticedAt > since &&
      isMissedRunOpen(schedule),
  );
  const [first, ...others] = missed;
  if (!first) return [];
  return [
    [
      `missed:${missed.map(({ id, missedAt }) => `${id}@${missedAt}`).join()}`,
      {
        kind: 'schedule',
        title: `定期依頼を${missed.length}件送れませんでした`,
        body: `「${first.title}」${others.length ? `ほか${others.length}件` : ''}。「定期依頼」の一覧から今すぐ依頼できます。`,
      },
    ],
  ];
};

/**
 * What a snapshot shows that its event may never have told, because the stream was down (#188):
 * approvals still waiting, requests that ended since the `previous` snapshot, and weekly requests
 * that were skipped or could not be sent (these have no event). The keys are the events' own, so nothing is told twice.
 */
export const snapshotNotifications = (
  previous: OfficeSnapshot | null,
  snapshot: OfficeSnapshot,
): readonly (readonly [key: string, notification: OfficeNotification])[] => {
  const names = new Map(snapshot.agents.map((agent) => [agent.id, agent.displayName]));
  const nameOf = (agentId: string) => names.get(agentId) ?? '社員';
  const approvals = snapshot.approvals.filter((approval) => approval.status === 'pending');
  const ended = snapshot.tasks.filter(
    (task) =>
      previous !== null &&
      !task.parentTaskId &&
      task.completedAt !== null &&
      task.completedAt > previous.observedAt,
  );
  return [
    ...approvals.map(
      (approval) =>
        [approvalKey(approval), approvalNotification(approval, nameOf(approval.agentId))] as const,
    ),
    ...missedSchedules(previous, snapshot),
    ...failedSchedules(previous, snapshot),
    ...ended.map((task) => [taskKey(task), taskNotification(task, nameOf(task.agentId))] as const),
  ];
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
