/** 0 is Sunday, as in `Date#getDay`. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export const WEEKDAYS: readonly Weekday[] = [0, 1, 2, 3, 4, 5, 6];

export const SCHEDULE_PROMPT_LIMIT = 4000;

/** A request the office sends to an agent by itself at a set local time. */
export type TaskSchedule = Readonly<{
  id: string;
  title: string;
  prompt: string;
  agentId: string;
  /** Local time of day, `HH:MM` on the 24-hour clock. */
  time: string;
  /** The days it runs on, sorted; never empty. */
  weekdays: readonly Weekday[];
  enabled: boolean;
  lastRunAt: string | null;
  /** The request it sent last; null before the first run or when the agent could not take it. */
  lastTaskId: string | null;
  createdAt: string;
  updatedAt: string;
}>;

export type CreateScheduleInput = Readonly<{
  title: string;
  prompt: string;
  agentId: string;
  time: string;
  weekdays: readonly Weekday[];
  enabled?: boolean;
}>;

export type UpdateScheduleInput = Partial<CreateScheduleInput>;
