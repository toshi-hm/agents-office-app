import type { Execution, ExecutionLog, Task } from '@agents-office-app/domain';
import { describeTaskTiming } from '../../domain/task/task-timing.ts';

/** Pure elapsed/wait/duration readout; current clock time arrives via `now` prop. */
export const TaskTiming = ({
  task,
  execution,
  logs,
  now,
}: {
  task: Task;
  execution: Execution | undefined;
  logs: readonly ExecutionLog[];
  now: number;
}) => {
  const text = describeTaskTiming(task, execution, logs, now);
  return text ? <p className="row__meta task-timing">{text}</p> : null;
};
