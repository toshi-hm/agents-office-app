import { SCHEDULE_PROMPT_LIMIT, WEEKDAYS, isScheduleTime, sortWeekdays } from '@agents-office-app/domain';
import type { CreateScheduleInput, TaskSchedule, Weekday } from '@agents-office-app/domain';
import { deriveTaskTitle } from './task-form.ts';

export const WEEKDAY_NAMES: Readonly<Record<Weekday, string>> = {
  0: '日', 1: '月', 2: '火', 3: '水', 4: '木', 5: '金', 6: '土',
};

/** Monday first, as a Japanese work week reads. */
export const WEEKDAY_ORDER: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 0];

const WORKDAYS: readonly Weekday[] = [1, 2, 3, 4, 5];
const WEEKEND: readonly Weekday[] = [0, 6];

const sameDays = (a: readonly Weekday[], b: readonly Weekday[]) =>
  a.length === b.length && sortWeekdays(a).every((day, index) => day === sortWeekdays(b)[index]);

export const describeWeekdays = (days: readonly Weekday[]): string => {
  if (sameDays(days, WEEKDAYS)) return '毎日';
  if (sameDays(days, WORKDAYS)) return '平日';
  if (sameDays(days, WEEKEND)) return '土日';
  return WEEKDAY_ORDER.filter((day) => days.includes(day)).map((day) => WEEKDAY_NAMES[day]).join('・');
};

const clock = (time: Date) => `${time.getHours()}:${String(time.getMinutes()).padStart(2, '0')}`;

const startOfDay = (time: Date) => new Date(time.getFullYear(), time.getMonth(), time.getDate()).getTime();

/** `今日 9:00`, `明日 9:00`, or `12/4(金) 9:00`. */
export const formatScheduledTime = (time: Date, now: Date): string => {
  const days = Math.round((startOfDay(time) - startOfDay(now)) / 86_400_000);
  if (days === 0) return `今日 ${clock(time)}`;
  if (days === 1) return `明日 ${clock(time)}`;
  return `${time.getMonth() + 1}/${time.getDate()}(${WEEKDAY_NAMES[time.getDay() as Weekday]}) ${clock(time)}`;
};

export type ScheduleForm = Readonly<{
  title: string;
  prompt: string;
  agentId: string;
  time: string;
  weekdays: readonly Weekday[];
}>;

/** An assignee who has left the office is cleared, so the user has to choose again. */
export const createScheduleForm = (
  agentId: string,
  schedule?: TaskSchedule,
  agentIds?: ReadonlySet<string>,
): ScheduleForm =>
  schedule
    ? {
        title: schedule.title,
        prompt: schedule.prompt,
        agentId: !agentIds || agentIds.has(schedule.agentId) ? schedule.agentId : '',
        time: schedule.time,
        weekdays: schedule.weekdays,
      }
    : { title: '', prompt: '', agentId, time: '09:00', weekdays: WORKDAYS };

export const toggleWeekday = (days: readonly Weekday[], day: Weekday): readonly Weekday[] =>
  days.includes(day) ? days.filter((item) => item !== day) : sortWeekdays([...days, day]);

/** What still stops the form from being saved, or null. */
export const validateScheduleForm = (form: ScheduleForm, agentIds?: ReadonlySet<string>): string | null => {
  if (!form.prompt.trim()) return '依頼内容を入力してください';
  if (form.prompt.length > SCHEDULE_PROMPT_LIMIT) return `依頼内容は${SCHEDULE_PROMPT_LIMIT}文字までです`;
  if (!form.agentId || (agentIds && !agentIds.has(form.agentId))) return '担当する社員を選んでください';
  if (!isScheduleTime(form.time)) return '時刻を選んでください';
  if (form.weekdays.length === 0) return '曜日を1つ以上選んでください';
  return null;
};

/** A blank title falls back to the request's first line, as for one-off requests. */
export const buildScheduleInput = (form: ScheduleForm): CreateScheduleInput => ({
  title: form.title.trim() || deriveTaskTitle(form.prompt),
  prompt: form.prompt.trim(),
  agentId: form.agentId,
  time: form.time,
  weekdays: sortWeekdays(form.weekdays),
});
