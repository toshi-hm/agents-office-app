import { createArchivedCheck, type Task, type TaskStatus } from '@agents-office-app/domain';

const ACTIVE_TASK_ORDER: Partial<Record<TaskStatus, number>> = {
  running: 0,
  waiting_approval: 1,
  delegated: 2,
  queued: 3,
};

export const isTaskActive = (status: TaskStatus): boolean =>
  ACTIVE_TASK_ORDER[status] !== undefined;

export const canRetryTask = (task: Task): boolean =>
  !task.parentTaskId && (task.status === 'failed' || task.status === 'cancelled');

export const canResumeTask = (task: Task): boolean =>
  !task.parentTaskId &&
  !task.archivedAt &&
  (task.status === 'failed' || task.status === 'cancelled');

/** The task the inspector shows: live work first, otherwise the most recently touched one. */
export const getCurrentTask = (tasks: readonly Task[], agentId: string): Task | null => {
  const mine = tasks.filter((task) => task.agentId === agentId && !task.archivedAt);
  const active = mine
    .filter((task) => isTaskActive(task.status))
    .sort(
      (a, b) =>
        ACTIVE_TASK_ORDER[a.status]! - ACTIVE_TASK_ORDER[b.status]! ||
        a.createdAt.localeCompare(b.createdAt),
    );
  if (active[0]) return active[0];
  return [...mine].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0] ?? null;
};

export type TaskFilter = 'all' | 'active' | 'finished' | 'unread' | 'archived';

export const filterTasks = (
  tasks: readonly Task[],
  filter: TaskFilter,
  isUnread: (task: Task) => boolean = () => false,
): readonly Task[] => {
  const isArchived = createArchivedCheck(tasks);
  return tasks
    .filter((task) =>
      filter === 'archived'
        ? isArchived(task)
        : !isArchived(task) &&
          (filter === 'all' ||
            (filter === 'unread'
              ? isUnread(task)
              : isTaskActive(task.status) === (filter === 'active'))),
    )
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
};
