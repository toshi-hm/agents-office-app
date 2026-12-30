import {
  SCHEDULE_GRACE_MS,
  isReservationOverdue,
  isScheduleDue,
  newlyMissedRun,
  truncateText,
} from '@agents-office-app/domain';
import type { CreateTaskInput, Task, TaskSchedule } from '@agents-office-app/domain';
import type { OfficeDb } from '../db.ts';
import { OfficeError } from '../db/error.ts';
import { logServerError } from '../log-server-error.ts';
import type { TaskWorktree } from '../projects/git.ts';

/** git may explain a failure at any length; the list and the notification need only the start. */
const ERROR_LIMIT = 300;

const closing = () => new OfficeError(503, 'バックエンドを終了しています');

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
    | 'saveWorktrees'
  >;
  /** Creates the tasks; `record` must be saved in the same transaction. */
  enqueue: (
    inputs: readonly CreateTaskInput[],
    record: (tasks: readonly Task[]) => void,
  ) => readonly Task[];
  /** Resolves the request's project and makes its worktrees; `undo` removes them again. */
  prepare: (input: CreateTaskInput) => Promise<
    Readonly<{
      input: CreateTaskInput;
      worktrees: TaskWorktree[];
      undo: () => Promise<void>;
    }>
  >;
  changed: () => void;
  now?: () => Date;
  /** How often schedules are checked. Omit or 0 to check only when `tick` is called. */
  intervalMs?: number;
}>;

/** Sends each schedule's request to its agent when its time comes. */
export const createScheduler = ({
  db,
  enqueue,
  prepare,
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
  const withoutDeletedRelaySteps = (input: CreateTaskInput): CreateTaskInput =>
    input.relay
      ? { ...input, relay: input.relay.filter((step) => agentExists(step.agentId)) }
      : input;

  let closed = false;
  /** Requests on their way, by schedule. Making worktrees outlasts a check, so they are not due again. */
  const sending = new Map<string, Promise<Task>>();

  // One checkout at a time: schedules often share both the time and the project, and git does not
  // promise that worktrees can be added to one repository side by side.
  let checkouts: Promise<unknown> = Promise.resolve();
  const prepareInTurn = (input: CreateTaskInput) => {
    if (!input.projectId) return prepare(input);
    const turn = checkouts.then(() => {
      if (closed) throw closing();
      return prepare(input);
    });
    checkouts = turn.catch(() => {});
    return turn;
  };

  /** The user may cancel, stop or change a schedule while its worktrees are being made. */
  const isUnchanged = ({ id, updatedAt }: TaskSchedule) =>
    db.listSchedules().some((current) => current.id === id && current.updatedAt === updatedAt);

  const deliver = async (schedule: TaskSchedule, at: Date, onTime: boolean): Promise<Task> => {
    let undo = async () => {};
    try {
      // Manual sends rejected by the budget must record their reason like other send failures.
      const reason = db.getBudgetBlockReason(schedule.agentId, at);
      if (reason) throw new OfficeError(409, reason);
      const prepared = await prepareInTurn({
        ...schedule.settings,
        title: schedule.title,
        prompt: schedule.prompt,
        agentId: schedule.agentId,
        projectId: schedule.projectId,
      });
      undo = prepared.undo;
      if (closed) throw closing();
      if (!isUnchanged(schedule)) {
        throw new OfficeError(409, '送る前に取り消しまたは変更されたため、依頼しませんでした');
      }
      // The run is recorded with the task, so a restart cannot send the same time twice.
      // A reservation is used up by sending it, so it is removed with the same transaction.
      const [task] = enqueue([withoutDeletedRelaySteps(prepared.input)], ([created]) => {
        if (prepared.worktrees.length) db.saveWorktrees(created!.id, prepared.worktrees);
        if (schedule.runAt !== null) db.deleteSchedule(schedule.id);
        else db.markScheduleRun(schedule.id, at.toISOString(), { taskId: created!.id }, onTime);
      });
      return task!;
    } catch (error) {
      // Even if this fails the run must be recorded, or the next check would start over.
      await undo().catch((cause: unknown) => logServerError('Could not undo a checkout', cause));
      // It waits for its next time, or for the user. One cut off by closing is left as it was.
      if (!closed && isUnchanged(schedule)) {
        const message =
          error instanceof OfficeError ? error.message : 'バックエンドでエラーが発生しました';
        // Recorded as of now, not `at`: snapshots sent meanwhile must not hide it as old news.
        db.markScheduleRun(
          schedule.id,
          now().toISOString(),
          { error: truncateText(message, ERROR_LIMIT) },
          onTime,
        );
      }
      throw error;
    }
  };

  const send = (schedule: TaskSchedule, at: Date, onTime: boolean): Promise<Task> => {
    const work = deliver(schedule, at, onTime).finally(() => sending.delete(schedule.id));
    sending.set(schedule.id, work);
    return work;
  };

  /** Resolves once everything due has been sent or has failed, with how many there were. */
  const tick = async () => {
    const at = now();
    const due: Promise<unknown>[] = [];
    let missed = 0;
    for (const schedule of db.listSchedules()) {
      if (sending.has(schedule.id)) continue;
      if (isReservationOverdue(schedule, at, startedAt)) {
        if (Date.parse(schedule.runAt!) < startedAt.getTime()) {
          db.markScheduleMissed(schedule.id, at.toISOString());
        } else {
          // It passed while the office was open, so the user is told why, like a failed send (#252).
          const error =
            db.getBudgetBlockReason(schedule.agentId, at) ??
            `予定の時刻から${SCHEDULE_GRACE_MS / 60_000}分以上たったため`;
          db.markScheduleRun(
            schedule.id,
            at.toISOString(),
            { error: truncateText(error, ERROR_LIMIT) },
            true,
          );
        }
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
      due.push(
        send(schedule, at, true).catch((error: unknown) =>
          logServerError('Could not send a scheduled request', error),
        ),
      );
    }
    if (missed) changed();
    await Promise.all(due);
    if (due.length && !closed) changed();
    return due.length;
  };

  /** Sends the request right away, whatever the time. */
  const runNow = async (id: string) => {
    const schedule = db.requireSchedule(id);
    if (sending.has(id)) throw new OfficeError(409, 'この依頼は送信中です');
    try {
      return await send(schedule, now(), false);
    } finally {
      // A failure shows its reason in the list too.
      if (!closed) changed();
    }
  };

  /** A failed check must not take the backend down with it; the next one tries again. */
  const check = () =>
    void tick().catch((error: unknown) => logServerError('Schedules could not be checked', error));
  const timer = intervalMs > 0 ? setInterval(check, intervalMs) : undefined;
  // A time missed while the app was closed may still be within its grace period.
  const first = intervalMs > 0 ? setTimeout(check, 0) : undefined;
  return {
    tick,
    runNow,
    /** Resolves once requests on their way have been given up and their worktrees removed. */
    close: async () => {
      closed = true;
      clearTimeout(first);
      clearInterval(timer);
      await Promise.allSettled(sending.values());
    },
  };
};

export type Scheduler = ReturnType<typeof createScheduler>;
