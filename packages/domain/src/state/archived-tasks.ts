import type { Task } from '../types/index.ts';

/**
 * Builds a check for whether a task counts as archived.
 * A subtask follows its parent: archiving a request hides the work it handed over too.
 */
export const createArchivedCheck = (tasks: readonly Task[]): ((task: Task) => boolean) => {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  return (task) => {
    const seen = new Set<string>();
    let current: Task | undefined = task;
    while (current && !seen.has(current.id)) {
      if (current.archivedAt) return true;
      seen.add(current.id);
      current = current.parentTaskId ? byId.get(current.parentTaskId) : undefined;
    }
    return false;
  };
};
