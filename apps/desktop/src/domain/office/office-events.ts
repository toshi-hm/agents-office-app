import type { ExecutionLog, OfficeSnapshot, OfficeSseEvent } from '@agents-office-app/domain';
import { approvalNotification, taskNotification } from './office-notifications.ts';
import type { OfficeNotification } from './office-notifications.ts';
import { upsert } from './office-state.ts';

export const EVENT_TYPES = [
  'snapshot',
  'log',
  'approval_requested',
  'approval_decided',
  'task_finished',
  'heartbeat',
] as const;

export const parseSseEvent = (data: unknown): OfficeSseEvent | null => {
  if (typeof data !== 'string') return null;
  try {
    const value = JSON.parse(data) as { type?: unknown } | null;
    if (!value || typeof value !== 'object') return null;
    return (EVENT_TYPES as readonly unknown[]).includes(value.type)
      ? (value as OfficeSseEvent)
      : null;
  } catch {
    return null;
  }
};

export type EventContext = Readonly<{
  getSnapshot: () => OfficeSnapshot | null;
  setSnapshot: (snapshot: OfficeSnapshot) => void;
  applySnapshot: (snapshot: OfficeSnapshot) => void;
  queueLog: (log: ExecutionLog) => void;
  notifyOnce: (key: string, notification: OfficeNotification) => void;
  scheduleRefresh: () => void;
}>;

/** Folds one stream event into the office state. */
export const applyEvent = (event: OfficeSseEvent, context: EventContext): void => {
  const snapshot = context.getSnapshot();
  const agentName = (agentId: string) =>
    context.getSnapshot()?.agents.find((agent) => agent.id === agentId)?.displayName ?? '社員';
  switch (event.type) {
    case 'snapshot':
      context.applySnapshot(event.snapshot);
      break;
    case 'log':
      context.queueLog(event.log);
      break;
    case 'approval_requested':
    case 'approval_decided': {
      const { approval } = event;
      // Reflect the decision immediately; the follow-up snapshot settles derived counts.
      if (snapshot) {
        context.setSnapshot({ ...snapshot, approvals: upsert(snapshot.approvals, approval) });
      }
      if (event.type === 'approval_requested' && approval.status === 'pending') {
        context.notifyOnce(
          `approval:${approval.id}`,
          approvalNotification(approval, agentName(approval.agentId)),
        );
      }
      context.scheduleRefresh();
      break;
    }
    case 'task_finished': {
      const { task } = event;
      if (snapshot) {
        const previous = snapshot.tasks.find((item) => item.id === task.id);
        context.setSnapshot({
          ...snapshot,
          tasks: upsert(snapshot.tasks, { ...previous, ...task }),
        });
      }
      // Subtasks report to their parent; the user hears once the whole request is over.
      if (!task.parentTaskId) {
        context.notifyOnce(
          `task:${task.id}:${task.completedAt ?? task.updatedAt}`,
          taskNotification(task, agentName(task.agentId)),
        );
      }
      context.scheduleRefresh();
      break;
    }
    case 'heartbeat':
      break;
  }
};
