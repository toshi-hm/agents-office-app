import type { Agent, Execution, ExecutionLog, Task } from '@agents-office-app/domain';
import { getTaskLogs } from '../../lib/view/log-segments.ts';
import { isTaskActive } from '../../lib/view/task-helpers.ts';
import type { OfficeActions } from '../actions.ts';
import { Markdown } from '../atoms/Markdown.tsx';
import { LogView } from './LogView.tsx';
import { SubtaskList } from './SubtaskList.tsx';
import { TaskMessages } from './TaskMessages.tsx';
import { TaskInstructionForm } from './TaskInstructionForm.tsx';
import { TaskSummary } from './TaskSummary.tsx';
import { TaskTiming } from './TaskTiming.tsx';

/** The agent's live task, or the latest one, with its output. */
export function CurrentTaskCard({
  task,
  execution,
  subtasks,
  agents,
  queuedCount,
  logs,
  actions,
}: {
  task: Task | null;
  /** The latest run of `task`. */
  execution: Execution | undefined;
  subtasks: readonly Task[];
  agents: readonly Agent[];
  queuedCount: number;
  logs: readonly ExecutionLog[];
  actions: OfficeActions;
}) {
  const taskLogs = task ? getTaskLogs(logs, task.id) : [];
  const answers = taskLogs.filter((log) => log.stream === 'stdout').map((log) => log.text);
  // The summary is only the tail of the answer, so it stands in when the output lacks it.
  const summary = answers.join('').includes(task?.resultSummary ?? '') ? null : task?.resultSummary;
  return (
    <section className="card">
      <h3 className="section-title">
        {task && isTaskActive(task.status) ? '進行中の仕事' : '直近の仕事'}
      </h3>
      {task ? (
        <>
          <TaskSummary task={task} queuedCount={queuedCount} actions={actions} />
          <TaskTiming task={task} execution={execution} logs={taskLogs} />
          <SubtaskList subtasks={subtasks} agents={agents} actions={actions} />
          <TaskMessages task={task} />
          {task.errorMessage && <p className="notice notice--error">{task.errorMessage}</p>}
          {summary && <Markdown text={summary} />}
          <LogView key={task.id} logs={taskLogs} live={isTaskActive(task.status)} />
          {!task.parentTaskId && !task.archivedAt && <TaskInstructionForm key={task.id} task={task} actions={actions} />}
        </>
      ) : (
        <p className="empty">まだ仕事はありません</p>
      )}
    </section>
  );
}
