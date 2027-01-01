import { SCHEDULE_PROMPT_LIMIT, isScheduleTime, sortWeekdays } from '@agents-office-app/domain';
import type { CreateScheduleInput, TaskSchedule, Weekday } from '@agents-office-app/domain';
import { deriveTaskTitle } from '../task/task-form.ts';
import { WORKDAYS } from './schedule-format.ts';

export type ScheduleForm = Readonly<{
  title: string;
  prompt: string;
  agentId: string;
  /** Empty for none. */
  projectId: string;
  time: string;
  weekdays: readonly Weekday[];
}>;

/**
 * An assignee who has left the office is cleared, so the user has to choose again. A deleted
 * project is kept: cleared, it would pass for none and the request would run elsewhere.
 */
export const createScheduleForm = (
  agentId: string,
  schedule?: TaskSchedule,
  agentIds?: ReadonlySet<string>,
): ScheduleForm =>
  schedule
    ? {
        // A title taken from the first line follows a changed request (#283).
        title: schedule.title === deriveTaskTitle(schedule.prompt) ? '' : schedule.title,
        prompt: schedule.prompt,
        agentId: !agentIds || agentIds.has(schedule.agentId) ? schedule.agentId : '',
        projectId: schedule.projectId ?? '',
        time: schedule.time,
        weekdays: schedule.weekdays,
      }
    : { title: '', prompt: '', agentId, projectId: '', time: '09:00', weekdays: WORKDAYS };

export const toggleWeekday = (days: readonly Weekday[], day: Weekday): readonly Weekday[] =>
  days.includes(day) ? days.filter((item) => item !== day) : sortWeekdays([...days, day]);

/** What still stops the form from being saved, or null. */
export const validateScheduleForm = (
  form: ScheduleForm,
  agentIds?: ReadonlySet<string>,
  projectIds?: ReadonlySet<string>,
): string | null => {
  if (!form.prompt.trim()) return '依頼内容を入力してください';
  if (form.prompt.length > SCHEDULE_PROMPT_LIMIT) {
    return `依頼内容は${SCHEDULE_PROMPT_LIMIT}文字までです`;
  }
  if (!form.agentId || (agentIds && !agentIds.has(form.agentId))) {
    return '担当する社員を選んでください';
  }
  if (form.projectId && projectIds && !projectIds.has(form.projectId)) {
    return 'プロジェクトが削除されています。選び直してください';
  }
  if (!isScheduleTime(form.time)) return '時刻を選んでください';
  if (form.weekdays.length === 0) return '曜日を1つ以上選んでください';
  return null;
};

/** A blank title falls back to the request's first line, as for one-off requests. */
export const buildScheduleInput = (form: ScheduleForm): CreateScheduleInput => ({
  title: form.title.trim() || deriveTaskTitle(form.prompt),
  prompt: form.prompt.trim(),
  agentId: form.agentId,
  projectId: form.projectId || null,
  time: form.time,
  weekdays: sortWeekdays(form.weekdays),
});
