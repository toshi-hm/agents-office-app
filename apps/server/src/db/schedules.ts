import type { Database } from 'bun:sqlite';
import { sortWeekdays } from '@agents-office-app/domain';
import type {
  Agent,
  CreateScheduleInput,
  TaskSchedule,
  UpdateScheduleInput,
  Weekday,
} from '@agents-office-app/domain';
import { OfficeError, now } from './error.ts';

type ScheduleRow = Omit<TaskSchedule, 'weekdays' | 'enabled'> & {
  weekdays: string;
  enabled: number;
};

const toSchedule = ({ weekdays, enabled, ...row }: ScheduleRow): TaskSchedule => ({
  ...row,
  weekdays: weekdays.split(',').filter(Boolean).map(Number) as Weekday[],
  enabled: enabled === 1,
});

/** Every schedule, earliest time of day first. */
export const readSchedules = (sql: Database): TaskSchedule[] =>
  sql
    .query<ScheduleRow, []>('SELECT * FROM schedules ORDER BY time, createdAt, rowid')
    .all()
    .map(toSchedule);

export const createScheduleQueries = (sql: Database, requireAgent: (id: string) => Agent) => {
  const getSchedule = (id: string) => {
    const row = sql.query<ScheduleRow, [string]>('SELECT * FROM schedules WHERE id = ?').get(id);
    return row ? toSchedule(row) : null;
  };
  const requireSchedule = (id: string) => {
    const schedule = getSchedule(id);
    if (!schedule) throw new OfficeError(404, 'Schedule not found');
    return schedule;
  };
  const listSchedules = () => readSchedules(sql);

  const createSchedule = (input: CreateScheduleInput): TaskSchedule => {
    requireAgent(input.agentId);
    const id = crypto.randomUUID();
    const timestamp = now();
    sql.run(
      `INSERT INTO schedules (id, title, prompt, agentId, time, weekdays, enabled, createdAt, updatedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.title.trim(),
        input.prompt.trim(),
        input.agentId,
        input.time,
        sortWeekdays(input.weekdays).join(','),
        input.enabled === false ? 0 : 1,
        timestamp,
        timestamp,
      ],
    );
    return requireSchedule(id);
  };

  const updateSchedule = sql.transaction((id: string, input: UpdateScheduleInput): TaskSchedule => {
    const current = requireSchedule(id);
    if (input.agentId !== undefined) requireAgent(input.agentId);
    const next = { ...current, ...input };
    sql.run(
      `UPDATE schedules SET title = ?, prompt = ?, agentId = ?, time = ?, weekdays = ?, enabled = ?,
      updatedAt = ? WHERE id = ?`,
      [
        next.title.trim(),
        next.prompt.trim(),
        next.agentId,
        next.time,
        sortWeekdays(next.weekdays).join(','),
        next.enabled ? 1 : 0,
        now(),
        id,
      ],
    );
    return requireSchedule(id);
  });

  const deleteSchedule = (id: string) => {
    requireSchedule(id);
    sql.run('DELETE FROM schedules WHERE id = ?', [id]);
  };

  /**
   * Records a run. `taskId` is null when the request could not be sent. Only an on-time run
   * (`onTime`) uses up the scheduled time.
   */
  const markScheduleRun = (id: string, at: string, taskId: string | null, onTime: boolean) => {
    sql.run(
      `UPDATE schedules SET lastRunAt = ?, lastTaskId = ?,
      lastScheduledAt = CASE WHEN ? THEN ? ELSE lastScheduledAt END WHERE id = ?`,
      [at, taskId, onTime ? 1 : 0, at, id],
    );
  };

  return {
    listSchedules,
    requireSchedule,
    createSchedule,
    updateSchedule,
    deleteSchedule,
    markScheduleRun,
  };
};
