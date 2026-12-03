import type { Execution, ExecutionLog, Task } from '@agents-office-app/domain';
import { useNow } from '../../application/hooks/useNow.ts';
import { isTaskActive } from '../../domain/task/task-filter.ts';
import { TaskTiming } from '../molecules/TaskTiming.tsx';

/**
 * The timing readout with its own one-second clock while the request runs. Keeping the clock here
 * means each tick redraws this line only, not the conversation beside it.
 */
export const LiveTaskTiming = ({
  task,
  execution,
  logs,
  now: fixedNow,
}: {
  task: Task;
  execution: Execution | undefined;
  logs: readonly ExecutionLog[];
  /** For deterministic tests; otherwise follows the clock. */
  now?: number | undefined;
}) => {
  const clock = useNow(fixedNow === undefined && isTaskActive(task.status), 1000);
  return <TaskTiming task={task} execution={execution} logs={logs} now={fixedNow ?? clock} />;
};
