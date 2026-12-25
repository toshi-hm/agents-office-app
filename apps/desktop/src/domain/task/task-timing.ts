import type { Execution, ExecutionLog, Task } from '@agents-office-app/domain';
import { formatDuration } from '../shared/format-utils.ts';
import { isTaskActive } from './task-filter.ts';

const between = (from: string, to: number): string => formatDuration(to - Date.parse(from));

/** How long a task has waited, run or taken. `execution` is its latest run. */
export const describeTaskTiming = (
  task: Task,
  execution: Execution | undefined,
  logs: readonly ExecutionLog[],
  now: number,
): string => {
  // `updatedAt` is when it was queued: a reopened request has not waited since it was made (#198).
  if (task.status === 'queued') return `順番待ち ${between(task.updatedAt, now)}`;
  if (task.status === 'delegated') return `依頼から ${between(task.createdAt, now)}`;
  if (!execution) return '';
  if (!isTaskActive(task.status)) {
    return execution.finishedAt
      ? `所要 ${between(execution.startedAt, Date.parse(execution.finishedAt))}`
      : '';
  }
  const elapsed = `経過 ${between(execution.startedAt, now)}`;
  const latest = logs.filter((log) => log.executionId === execution.id).at(-1);
  return latest ? `${elapsed}・最後の出力から ${between(latest.timestamp, now)}` : elapsed;
};
