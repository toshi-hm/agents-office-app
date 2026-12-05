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
 * Sending by hand does not use up a time.
 */
export const isScheduleDue = (
  schedule: TaskSchedule,
  now: Date,
  graceMs = SCHEDULE_GRACE_MS,
): boolean => {
  if (!schedule.enabled) return false;
  const slot = latestScheduledRun(schedule, now);
  if (!slot) return false;
  const since = Math.max(
    Date.parse(schedule.updatedAt),
    schedule.lastScheduledAt ? Date.parse(schedule.lastScheduledAt) : 0,
  );
  return slot.getTime() > since && now.getTime() - slot.getTime() <= graceMs;
};
