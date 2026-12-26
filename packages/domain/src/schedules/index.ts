import type { TaskSchedule, Weekday } from '../types/schedule.ts';

/** How late a run may still start, e.g. after the Mac wakes from sleep. Older ones are skipped. */
export const SCHEDULE_GRACE_MS = 15 * 60_000;

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

export const isScheduleTime = (value: unknown): value is string =>
  typeof value === 'string' && TIME.test(value);

export const isWeekdayList = (value: unknown): value is readonly Weekday[] =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.length <= 7 &&
  value.every((day) => Number.isInteger(day) && day >= 0 && day <= 6) &&
  new Set(value).size === value.length;

export const sortWeekdays = (days: readonly Weekday[]): readonly Weekday[] =>
  [...new Set(days)].sort();

type Timing = Pick<TaskSchedule, 'time' | 'weekdays'>;

/** The schedule's time on the local day `offset` days from `from`. */
const slotOn = ({ time }: Timing, from: Date, offset: number): Date => {
  const [hours, minutes] = time.split(':').map(Number);
  return new Date(from.getFullYear(), from.getMonth(), from.getDate() + offset, hours, minutes);
};

/** The latest time the schedule was meant to run, at or before `now`. */
export const latestScheduledRun = (schedule: Timing, now: Date): Date | null => {
  for (let offset = 0; offset >= -7; offset--) {
    const slot = slotOn(schedule, now, offset);
    if (slot <= now && schedule.weekdays.includes(slot.getDay() as Weekday)) return slot;
  }
  return null;
};

/** The next time the schedule will run, after `now`. */
export const nextScheduledRun = (schedule: Timing, now: Date): Date | null => {
  for (let offset = 0; offset <= 7; offset++) {
    const slot = slotOn(schedule, now, offset);
    if (slot > now && schedule.weekdays.includes(slot.getDay() as Weekday)) return slot;
  }
  return null;
};

/**
 * Whether the schedule should send its request now. A time that passed before the schedule was
 * last saved or ran on time never counts, and one missed by more than the grace period is skipped.
 * Sending by hand does not use up a time. A reservation is due once, from its time until the grace
 * period ends; `lastScheduledAt` marks that its time has been dealt with.
 */
export const isScheduleDue = (
  schedule: TaskSchedule,
  now: Date,
  graceMs = SCHEDULE_GRACE_MS,
): boolean => {
  if (!schedule.enabled) return false;
  if (schedule.runAt !== null) {
    const late = now.getTime() - Date.parse(schedule.runAt);
    return !schedule.lastScheduledAt && late >= 0 && late <= graceMs;
  }
  const slot = unsentRun(schedule, now);
  return slot !== null && now.getTime() - slot.getTime() <= graceMs;
};

/** The latest weekly time, if it has not run on time and came after the schedule was saved. */
const unsentRun = (schedule: TaskSchedule, now: Date): Date | null => {
  const slot = latestScheduledRun(schedule, now);
  const since = Math.max(
    Date.parse(schedule.updatedAt),
    schedule.lastScheduledAt ? Date.parse(schedule.lastScheduledAt) : 0,
  );
  return slot && slot.getTime() > since ? slot : null;
};

/**
 * The weekly time that was skipped, whatever the reason (asleep, closed, over budget), and is not
 * recorded in `missedAt` yet. Only the latest one: older ones are not worth catching up on.
 */
export const newlyMissedRun = (
  schedule: TaskSchedule,
  now: Date,
  graceMs = SCHEDULE_GRACE_MS,
): Date | null => {
  if (!schedule.enabled || schedule.runAt !== null) return null;
  const slot = unsentRun(schedule, now);
  if (!slot || now.getTime() - slot.getTime() <= graceMs) return null;
  return schedule.missedAt && Date.parse(schedule.missedAt) >= slot.getTime() ? null : slot;
};

/** Whether a skipped run still needs the user: nothing was sent since, on time or by hand. */
export const isMissedRunOpen = (schedule: TaskSchedule): boolean =>
  schedule.missedAt !== null &&
  !(schedule.lastTaskId && schedule.lastRunAt && schedule.lastRunAt > schedule.missedAt);

/**
 * Whether a reservation's time passed while it could not be sent on time: before the office
 * started (`startedAt`), or by more than the grace period. The user decides whether to send it.
 */
export const isReservationOverdue = (
  schedule: TaskSchedule,
  now: Date,
  startedAt: Date,
  graceMs = SCHEDULE_GRACE_MS,
): boolean => {
  if (schedule.runAt === null || schedule.lastScheduledAt) return false;
  const runAt = Date.parse(schedule.runAt);
  return runAt <= now.getTime() && (runAt < startedAt.getTime() || now.getTime() - runAt > graceMs);
};

/** A reservation whose time has been dealt with but which was not sent: it waits for the user. */
export const isReservationWaiting = (schedule: TaskSchedule): boolean =>
  schedule.runAt !== null && schedule.lastScheduledAt !== null;
