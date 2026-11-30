import type { Task, TaskStatus } from '@agents-office-app/domain';

const ACTIVE_TASK_ORDER: Partial<Record<TaskStatus, number>> = {
  running: 0,
  waiting_approval: 1,
  delegated: 2,
  queued: 3,
};

export function isTaskActive(status: TaskStatus): boolean {
  return ACTIVE_TASK_ORDER[status] !== undefined;
}

/** The task the inspector shows: live work first, otherwise the most recently touched one. */
export function getCurrentTask(tasks: readonly Task[], agentId: string): Task | null {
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
}

export type TaskFilter = 'all' | 'active' | 'finished' | 'archived';

export function filterTasks(tasks: readonly Task[], filter: TaskFilter): readonly Task[] {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const isArchived = (task: Task): boolean => {
    if (task.archivedAt) return true;
    const parent = task.parentTaskId ? byId.get(task.parentTaskId) : undefined;
    return parent ? isArchived(parent) : false;
  };
  return tasks
    .filter((task) => filter === 'archived'
      ? isArchived(task)
      : !isArchived(task) && (filter === 'all' || isTaskActive(task.status) === (filter === 'active')))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Full-width letters, case and extra spaces do not change what a search finds. */
const normalizeForSearch = (text: string): string => text.normalize('NFKC').toLowerCase();

/** Splits a search into words; every word must be found. */
export const parseTaskQuery = (query: string): readonly string[] =>
  normalizeForSearch(query).split(/\s+/).filter(Boolean);

/**
 * Keeps the tasks whose title, request, result, error or assignee contains every word of the
 * query. An empty query keeps them all.
 */
export const searchTasks = (
  tasks: readonly Task[],
  query: string,
  agentNames: ReadonlyMap<string, string>,
): readonly Task[] => {
  const words = parseTaskQuery(query);
  if (words.length === 0) return tasks;
  return tasks.filter((task) => {
    const text = normalizeForSearch([
      task.title,
      task.prompt,
      task.resultSummary ?? '',
      task.errorMessage ?? '',
      agentNames.get(task.agentId) ?? '',
    ].join('\n'));
    return words.every((word) => text.includes(word));
  });
};
