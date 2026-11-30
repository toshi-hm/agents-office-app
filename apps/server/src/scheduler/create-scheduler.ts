import { isScheduleDue } from '@agents-office-app/domain';
import type { CreateTaskInput, Task, TaskSchedule } from '@agents-office-app/domain';
import type { OfficeDb } from '../db.ts';

export type SchedulerOptions = Readonly<{
  db: Pick<OfficeDb, 'listSchedules' | 'requireSchedule' | 'markScheduleRun'>;
  enqueue: (inputs: readonly CreateTaskInput[]) => readonly Task[];
  changed: () => void;
  now?: () => Date;
  /** How often schedules are checked. Omit or 0 to check only when `tick` is called. */
  intervalMs?: number;
}>;

/** Sends each schedule's request to its agent when its time comes. */
export const createScheduler = ({ db, enqueue, changed, now = () => new Date(), intervalMs = 0 }: SchedulerOptions) => {
  const send = (schedule: TaskSchedule, at: Date): Task => {
    try {
      const [task] = enqueue([{ title: schedule.title, prompt: schedule.prompt, agentId: schedule.agentId }]);
      db.markScheduleRun(schedule.id, at.toISOString(), task!.id);
      return task!;
    } catch (error) {
      // An agent who has left cannot take it; the schedule waits for its next time.
      db.markScheduleRun(schedule.id, at.toISOString(), null);
      throw error;
    }
  };

  const tick = () => {
    const at = now();
    let sent = 0;
    for (const schedule of db.listSchedules()) {
      if (!isScheduleDue(schedule, at)) continue;
      try {
        send(schedule, at);
      } catch (error) {
        console.error(`Schedule ${schedule.id} could not send its request`, error);
      }
      sent++;
    }
    if (sent) changed();
    return sent;
  };

  /** Sends the request right away, whatever the time. */
  const runNow = (id: string) => {
    const task = send(db.requireSchedule(id), now());
    changed();
    return task;
  };

  const timer = intervalMs > 0 ? setInterval(tick, intervalMs) : undefined;
  return {
    tick,
    runNow,
    close: () => clearInterval(timer),
  };
};

export type Scheduler = ReturnType<typeof createScheduler>;
