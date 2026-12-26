import { isReservationOverdue, isScheduleDue, newlyMissedRun } from '@agents-office-app/domain';
import type { CreateTaskInput, Task, TaskSchedule } from '@agents-office-app/domain';
import type { OfficeDb } from '../db.ts';
import { OfficeError } from '../db/error.ts';
import { logServerError } from '../log-server-error.ts';

export type SchedulerOptions = Readonly<{
  db: Pick<
    OfficeDb,
    | 'listSchedules'
    | 'requireSchedule'
    | 'markScheduleRun'
    | 'markScheduleMissed'
    | 'markWeeklyRunMissed'
    | 'deleteSchedule'
    | 'requireAgent'
    | 'getBudgetBlockReason'
  >;
  /** Creates the tasks; `record` must be saved in the same transaction. */
  enqueue: (
    inputs: readonly CreateTaskInput[],
    record: (tasks: readonly Task[]) => void,
  ) => readonly Task[];
  changed: () => void;
  now?: () => Date;
  /** How often schedules are checked. Omit or 0 to check only when `tick` is called. */
  intervalMs?: number;
}>;

/** Sends each schedule's request to its agent when its time comes. */
export const createScheduler = ({
  db,
  enqueue,
  changed,
  now = () => new Date(),
  intervalMs = 0,
}: SchedulerOptions) => {
  // A reservation whose time came before this start is never sent without asking.
  const startedAt = now();
  const agentExists = (id: string) => {
    try {
      db.requireAgent(id);
      return true;
    } catch (error) {
      if (error instanceof OfficeError && error.status === 404) return false;
      throw error;
    }
  };
  // Relay steps for agents deleted since the reservation was made are skipped, so the
  // reservation can still be sent (#155, same as retry #135 and relay start #148).
  const withoutDeletedRelaySteps = (settings: TaskSchedule['settings']) =>
    settings?.relay
      ? { ...settings, relay: settings.relay.filter((step) => agentExists(step.agentId)) }
      : settings;
  const send = (schedule: TaskSchedule, at: Date, onTime: boolean): Task => {
    const reason = db.getBudgetBlockReason(schedule.agentId, at);
    if (reason) throw new OfficeError(409, reason);
    try {
      // The run is recorded with the task, so a restart cannot send the same time twice.
      // A reservation is used up by sending it, so it is removed with the same transaction.
      const [task] = enqueue(
        [
          {
            ...withoutDeletedRelaySteps(schedule.settings),
            title: schedule.title,
            prompt: schedule.prompt,
            agentId: schedule.agentId,
          },
        ],
        ([created]) =>
          schedule.runAt !== null
            ? db.deleteSchedule(schedule.id)
            : db.markScheduleRun(schedule.id, at.toISOString(), created!.id, onTime),
      );
      return task!;
    } catch (error) {
      // An agent who has left cannot take it; the schedule waits for its next time.
      db.markScheduleRun(schedule.id, at.toISOString(), null, onTime);
      throw error;
    }
  };

  const tick = () => {
    const at = now();
    let sent = 0;
    let missed = 0;
    for (const schedule of db.listSchedules()) {
      if (isReservationOverdue(schedule, at, startedAt)) {
        db.markScheduleMissed(schedule.id, at.toISOString());
        missed++;
        continue;
      }
      const missedRun = newlyMissedRun(schedule, at);
      if (missedRun) {
        db.markWeeklyRunMissed(schedule.id, missedRun.toISOString(), at.toISOString());
        missed++;
        continue;
      }
      if (!isScheduleDue(schedule, at)) continue;
      if (db.getBudgetBlockReason(schedule.agentId, at)) continue;
      try {
        send(schedule, at, true);
      } catch (error) {
        logServerError('Could not send a scheduled request', error);
      }
      sent++;
    }
    if (sent || missed) changed();
    return sent;
  };

  /** Sends the request right away, whatever the time. */
  const runNow = (id: string) => {
    const task = send(db.requireSchedule(id), now(), false);
    changed();
    return task;
  };

  /** A failed check must not take the backend down with it; the next one tries again. */
  const check = () => {
    try {
      tick();
    } catch (error) {
      logServerError('Schedules could not be checked', error);
    }
  };
  const timer = intervalMs > 0 ? setInterval(check, intervalMs) : undefined;
  // A time missed while the app was closed may still be within its grace period.
  const first = intervalMs > 0 ? setTimeout(check, 0) : undefined;
  return {
    tick,
    runNow,
    close: () => {
      clearTimeout(first);
      clearInterval(timer);
    },
  };
};

export type Scheduler = ReturnType<typeof createScheduler>;
