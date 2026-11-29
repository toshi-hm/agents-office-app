import type { Execution, ExecutionLog, Task } from '@agents-office-app/domain';
import { useNow } from '../../hooks/useNow.ts';
import { isTaskActive } from '../../lib/view/task-helpers.ts';
import { describeTaskTiming } from '../../lib/view/task-timing.ts';

export const TaskTiming = ({
  task,
  execution,
  logs,
}: {
  task: Task;
  execution: Execution | undefined;
  logs: readonly ExecutionLog[];
}) => {
  const now = useNow(isTaskActive(task.status));
  const text = describeTaskTiming(task, execution, logs, now);
  return text ? <p className="row__meta task-timing">{text}</p> : null;
};
