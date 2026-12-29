import type { Task } from '@agents-office-app/domain';

/** The end time of the result last seen, for each request. A request that ends again is news again. */
export type ReadResults = Readonly<Record<string, string>>;

/** What was stored, or null when there is nothing usable. */
export const parseReadResults = (value: unknown): ReadResults | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(
        Object.entries(value).filter(
          (entry): entry is [string, string] => typeof entry[1] === 'string',
        ),
      )
    : null;

export const markResultsRead = (read: ReadResults, tasks: readonly Task[]): ReadResults => ({
  ...read,
  ...Object.fromEntries(
    tasks.flatMap(({ id, completedAt }) => (completedAt ? [[id, completedAt]] : [])),
  ),
});

/**
 * Fits the record to the tasks that exist: without one yet, everything already over counts as read;
 * otherwise entries of missing tasks go. Returns the same record when nothing changes.
 */
export const syncReadResults = (read: ReadResults | null, tasks: readonly Task[]): ReadResults => {
  if (!read) return markResultsRead({}, tasks);
  // An empty list says nothing about which requests are gone.
  if (tasks.length === 0) return read;
  const ids = new Set(tasks.map((task) => task.id));
  const entries = Object.entries(read);
  const kept = entries.filter(([id]) => ids.has(id));
  return kept.length === entries.length ? read : Object.fromEntries(kept);
};

/** Results of the user's own requests (not of subtasks) that were not opened since they ended. */
export const getUnreadIds = (tasks: readonly Task[], read: ReadResults): ReadonlySet<string> =>
  new Set(
    tasks
      .filter(
        (task) =>
          !task.parentTaskId &&
          !task.archivedAt &&
          task.completedAt !== null &&
          read[task.id] !== task.completedAt,
      )
      .map((task) => task.id),
  );
