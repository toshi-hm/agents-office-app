import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Task } from '@agents-office-app/domain';
import { getUnreadIds, markResultsRead, syncReadResults } from '../../domain/task/read-results.ts';
import {
  loadReadResults,
  saveReadResults,
} from '../../infrastructure/storage/read-results-storage.ts';

const NO_TASKS: readonly Task[] = [];

/**
 * Which results the user has not opened yet, remembered on this Mac. `covered` tells that a dialog
 * lies over the page, so a conversation behind it is not being read.
 */
export const useReadResults = (tasks: readonly Task[] | undefined, covered: boolean) => {
  const [stored, setRead] = useState(loadReadResults);
  // Until the first snapshot arrives there is nothing to compare with, so the record stays as it is.
  const read = useMemo(() => (tasks ? syncReadResults(stored, tasks) : stored), [stored, tasks]);
  if (read !== stored) setRead(read);
  useEffect(() => {
    if (read) saveReadResults(read);
  }, [read]);

  const unreadIds = useMemo(
    () => getUnreadIds(read && tasks ? tasks : NO_TASKS, read ?? {}),
    [read, tasks],
  );
  const markRead = useCallback(
    (taskId: string) =>
      setRead(
        (current) =>
          current && markResultsRead(current, tasks?.filter((task) => task.id === taskId) ?? []),
      ),
    [tasks],
  );
  const markAllRead = useCallback(
    () => setRead((current) => current && markResultsRead(current, tasks ?? [])),
    [tasks],
  );
  return useMemo(
    () => ({ unreadIds, covered, markRead, markAllRead }),
    [unreadIds, covered, markRead, markAllRead],
  );
};
