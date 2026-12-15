import type { Task } from '@agents-office-app/domain';

/** Full-width letters, case and extra spaces do not change what a search finds. */
export const normalizeForSearch = (text: string): string => text.normalize('NFKC').toLowerCase();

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
    const text = normalizeForSearch(
      [
        task.title,
        task.prompt,
        task.resultSummary ?? '',
        task.errorMessage ?? '',
        agentNames.get(task.agentId) ?? '',
      ].join('\n'),
    );
    return words.every((word) => text.includes(word));
  });
};
