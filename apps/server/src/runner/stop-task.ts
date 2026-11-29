import type { Task } from '@agents-office-app/domain';
import { terminateChildProcess } from './terminate-child.ts';
import type { Run, RunContext } from './types.ts';

export async function stopTask(
  id: string, running: ReadonlyMap<string, Run>, context: RunContext, dispatch: () => void,
): Promise<Task> {
  const { db, publish, changed } = context;
  const task = db.requireTask(id);
  const run = running.get(id);
  const stopSubtasks = () =>
    Promise.all(db.listChildren(id).map((child) => stopTask(child.id, running, context, dispatch)));
  if (!run) {
    if (task.status !== 'queued' && task.status !== 'delegated') return task;
    // The parent ends first, so that its stopped subtasks do not wake it again.
    const cancelled = db.finishTask(id, 'cancelled', null);
    publish({ type: 'task_finished', task: cancelled });
    await stopSubtasks();
    changed();
    dispatch();
    return cancelled;
  }
  if (!run.abort.signal.aborted) {
    db.setExecutionStatus(run.execution.id, 'stopping');
    run.abort.abort();
    changed();
    if (run.child && run.child.exitCode === null && run.child.signalCode === null) {
      await terminateChildProcess(run.child);
    }
  }
  await run.done;
  // A parent running again may still have subtasks from an earlier round.
  await stopSubtasks();
  return db.requireTask(id);
}
