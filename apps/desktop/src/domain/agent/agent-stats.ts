import type { AgentWorkRecord, Execution } from '@agents-office-app/domain';

export const STATS_DAYS = 7;

export type DailyCount = Readonly<{ date: string; label: string; count: number }>;

export type AgentWorkStats = Readonly<{
  usage: readonly Execution[];
  succeeded: number;
  failed: number;
  cancelled: number;
  /** Percentage of finished work that succeeded, stopped work aside. Null before any finishes. */
  successRate: number | null;
  /** Mean length of the agent's successful runs, in milliseconds. */
  averageRunMs: number | null;
  lastCompletedAt: string | null;
  /** Successes per local day, oldest first, ending today. */
  daily: readonly DailyCount[];
}>;

const WEEKDAY_LABELS = ['日', '月', '火', '水', '木', '金', '土'] as const;

export const localDateKey = (time: Date): string => {
  const month = String(time.getMonth() + 1).padStart(2, '0');
  const day = String(time.getDate()).padStart(2, '0');
  return `${time.getFullYear()}-${month}-${day}`;
};

/** The last `days` local days ending today, each with an empty count. */
const recentDays = (now: number, days: number): DailyCount[] => {
  const today = new Date(now);
  return Array.from({ length: days }, (_, index) => {
    const day = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate() - (days - 1 - index),
    );
    return {
      date: localDateKey(day),
      label: index === days - 1 ? '今日' : WEEKDAY_LABELS[day.getDay()]!,
      count: 0,
    };
  });
};

const NO_WORK: AgentWorkRecord = {
  succeeded: 0,
  failed: 0,
  cancelled: 0,
  lastCompletedAt: null,
  recentCompletions: [],
};

/** What an agent has finished so far. `work` is the agent's entry in the snapshot. */
export const summarizeAgentWork = (
  work: AgentWorkRecord | undefined,
  executions: readonly Execution[],
  agentId: string,
  now: number = Date.now(),
): AgentWorkStats => {
  const { succeeded, failed, cancelled, lastCompletedAt, recentCompletions } = work ?? NO_WORK;
  const decided = succeeded + failed;

  const durations = executions
    .filter((run) => run.agentId === agentId && run.status === 'succeeded' && run.finishedAt)
    .map((run) => Date.parse(run.finishedAt!) - Date.parse(run.startedAt))
    .filter((ms) => Number.isFinite(ms) && ms >= 0);

  const daily = recentDays(now, STATS_DAYS);
  const byDate = new Map(daily.map((day) => [day.date, day]));
  for (const completedAt of recentCompletions) {
    const time = Date.parse(completedAt);
    if (!Number.isFinite(time)) continue;
    const day = byDate.get(localDateKey(new Date(time)));
    if (day) byDate.set(day.date, { ...day, count: day.count + 1 });
  }

  return {
    usage: executions.filter(
      (run) =>
        run.agentId === agentId &&
        run.finishedAt &&
        byDate.has(localDateKey(new Date(run.finishedAt))),
    ),
    succeeded,
    failed,
    cancelled,
    successRate: decided ? Math.round((succeeded / decided) * 100) : null,
    averageRunMs: durations.length
      ? durations.reduce((sum, ms) => sum + ms, 0) / durations.length
      : null,
    lastCompletedAt,
    daily: daily.map((day) => byDate.get(day.date)!),
  };
};
