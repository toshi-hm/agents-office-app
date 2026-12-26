import { WEEKDAYS, sortWeekdays } from '@agents-office-app/domain';
import type { Weekday } from '@agents-office-app/domain';

export const WEEKDAY_NAMES: Readonly<Record<Weekday, string>> = {
  0: '日',
  1: '月',
  2: '火',
  3: '水',
  4: '木',
  5: '金',
  6: '土',
};

/** Monday first, as a Japanese work week reads. */
export const WEEKDAY_ORDER: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 0];

export const WORKDAYS: readonly Weekday[] = [1, 2, 3, 4, 5];
const WEEKEND: readonly Weekday[] = [0, 6];

const sameDays = (a: readonly Weekday[], b: readonly Weekday[]) =>
  a.length === b.length && sortWeekdays(a).every((day, index) => day === sortWeekdays(b)[index]);

export const describeWeekdays = (days: readonly Weekday[]): string => {
  if (sameDays(days, WEEKDAYS)) return '毎日';
  if (sameDays(days, WORKDAYS)) return '平日';
  if (sameDays(days, WEEKEND)) return '土日';
  return WEEKDAY_ORDER.filter((day) => days.includes(day))
    .map((day) => WEEKDAY_NAMES[day])
    .join('・');
};

const clock = (time: Date) => `${time.getHours()}:${String(time.getMinutes()).padStart(2, '0')}`;

const startOfDay = (time: Date) =>
  new Date(time.getFullYear(), time.getMonth(), time.getDate()).getTime();

/** `昨日 9:00`, `今日 9:00`, `明日 9:00`, or `12/4(金) 9:00`. */
export const formatScheduledTime = (time: Date, now: Date): string => {
  const days = Math.round((startOfDay(time) - startOfDay(now)) / 86_400_000);
  if (days === 0) return `今日 ${clock(time)}`;
  if (days === -1) return `昨日 ${clock(time)}`;
  if (days === 1) return `明日 ${clock(time)}`;
  return `${time.getMonth() + 1}/${time.getDate()}(${WEEKDAY_NAMES[time.getDay() as Weekday]}) ${clock(time)}`;
};
