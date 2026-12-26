import type { ExecutionLog } from '@agents-office-app/domain';

export const LOG_BUFFER_LIMIT = 500;
/** The request on screen keeps more, so its answers do not lose their beginning. */
export const SHOWN_TASK_LOG_LIMIT = 2000;

const compareLogs = (left: ExecutionLog, right: ExecutionLog): number => {
  if (left.timestamp !== right.timestamp) return left.timestamp < right.timestamp ? -1 : 1;
  return left.id - right.id;
};

/**
 * Merges log lines without duplicates, oldest first, keeping only the newest `limit` lines. Lines of
 * `shownTaskId` are counted apart: newer work of the same agent does not push them out.
 */
export const mergeLogs = (
  current: readonly ExecutionLog[],
  incoming: readonly ExecutionLog[],
  limit = LOG_BUFFER_LIMIT,
  shownTaskId: string | null = null,
): readonly ExecutionLog[] => {
  const key = (log: ExecutionLog) => `${log.executionId}:${log.id}`;
  const seen = new Set(current.map(key));
  const fresh = incoming.filter((log) => {
    if (seen.has(key(log))) return false;
    seen.add(key(log));
    return true;
  });
  if (fresh.length === 0) return current;
  const merged = [...current, ...fresh].sort(compareLogs);
  let others = limit;
  let shown = SHOWN_TASK_LOG_LIMIT;
  const kept = [...merged]
    .reverse()
    .filter((log) =>
      shownTaskId !== null && log.taskId === shownTaskId ? shown-- > 0 : others-- > 0,
    );
  return kept.length === merged.length ? merged : kept.reverse();
};
