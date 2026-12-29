import type { CreateTaskInput } from './inputs.ts';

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
  /** The project it is sent under; null for none. Kept when the project is deleted. */
  projectId: string | null;
  /** Local time of day, `HH:MM` on the 24-hour clock. */
  time: string;
  /** The days it runs on, sorted; empty only for a reservation. */
  weekdays: readonly Weekday[];
  enabled: boolean;
  /** When it last sent its request, on time or by hand. */
  lastRunAt: string | null;
  /** When it last ran on time. Sending by hand leaves it alone, so the next time still counts. */
  lastScheduledAt: string | null;
  /** The request it sent last; null before the first run or when the agent could not take it. */
  lastTaskId: string | null;
  /** Why the last run could not send its request; null when it did. */
  lastError: string | null;
  /** The latest weekly time that passed without sending. Kept after a later run; see `isMissedRunOpen`. */
  missedAt: string | null;
  /** When the office noticed `missedAt`, e.g. on waking up hours later. */
  missedNoticedAt: string | null;
  /** When a reservation sends its request, once. Null for a weekly schedule. */
  runAt: string | null;
  /** How a reservation runs its request; null for a weekly schedule, which follows the agent. */
  settings: ReservationSettings | null;
  createdAt: string;
  updatedAt: string;
}>;

export type ReservationSettings = Pick<
  CreateTaskInput,
  'kind' | 'provider' | 'model' | 'effort' | 'workspacePath' | 'relay'
>;

/** A request sent once at `runAt`. A project's worktrees are made then, not on saving. */
export type CreateReservationInput = Readonly<
  Pick<CreateTaskInput, 'title' | 'prompt' | 'agentId' | 'projectId'> &
    ReservationSettings & { runAt: string }
>;

export type CreateScheduleInput = Readonly<{
  title: string;
  prompt: string;
  agentId: string;
  time: string;
  weekdays: readonly Weekday[];
  projectId?: string | null;
  enabled?: boolean;
}>;

export type UpdateScheduleInput = Partial<CreateScheduleInput>;
