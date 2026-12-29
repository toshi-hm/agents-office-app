import type { Database } from 'bun:sqlite';
import { sortWeekdays } from '@agents-office-app/domain';
import type {
  Agent,
  CreateReservationInput,
  CreateScheduleInput,
  Project,
  TaskSchedule,
  UpdateScheduleInput,
  Weekday,
} from '@agents-office-app/domain';
import { OfficeError, now } from './error.ts';

type ScheduleRow = Omit<TaskSchedule, 'weekdays' | 'enabled' | 'settings'> & {
  weekdays: string;
  enabled: number;
  settings: string | null;
};

const toSchedule = ({ weekdays, enabled, settings, ...row }: ScheduleRow): TaskSchedule => ({
  ...row,
  weekdays: weekdays.split(',').filter(Boolean).map(Number) as Weekday[],
  enabled: enabled === 1,
  settings: settings === null ? null : (JSON.parse(settings) as TaskSchedule['settings']),
});

/** Every schedule, earliest time of day first. */
export const readSchedules = (sql: Database): TaskSchedule[] =>
  sql
    .query<ScheduleRow, []>('SELECT * FROM schedules ORDER BY time, createdAt, rowid')
    .all()
    .map(toSchedule);

export const createScheduleQueries = (
  sql: Database,
  requireAgent: (id: string) => Agent,
  requireProject: (id: string) => Project,
) => {
  const getSchedule = (id: string) => {
    const row = sql.query<ScheduleRow, [string]>('SELECT * FROM schedules WHERE id = ?').get(id);
    return row ? toSchedule(row) : null;
  };
  const requireSchedule = (id: string) => {
    const schedule = getSchedule(id);
    if (!schedule) throw new OfficeError(404, 'スケジュールが見つかりません');
    return schedule;
  };
  const listSchedules = () => readSchedules(sql);

  const createSchedule = (input: CreateScheduleInput): TaskSchedule => {
    requireAgent(input.agentId);
    if (input.projectId) requireProject(input.projectId);
    const id = crypto.randomUUID();
    const timestamp = now();
    sql.run(
      `INSERT INTO schedules (id, title, prompt, agentId, projectId, time, weekdays, enabled,
      createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.title.trim(),
        input.prompt.trim(),
        input.agentId,
        input.projectId ?? null,
        input.time,
        sortWeekdays(input.weekdays).join(','),
        input.enabled === false ? 0 : 1,
        timestamp,
        timestamp,
      ],
    );
    return requireSchedule(id);
  };

  /** A request sent once at `runAt`; it has no weekly time. */
  const createReservation = ({
    title,
    prompt,
    agentId,
    projectId,
    runAt,
    ...settings
  }: CreateReservationInput): TaskSchedule => {
    requireAgent(agentId);
    if (projectId) requireProject(projectId);
    for (const step of settings.relay ?? []) requireAgent(step.agentId);
    const id = crypto.randomUUID();
    const timestamp = now();
    sql.run(
      `INSERT INTO schedules (id, title, prompt, agentId, projectId, time, weekdays, enabled, runAt,
      settings, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, '', '', 1, ?, ?, ?, ?)`,
      [
        id,
        title.trim(),
        prompt.trim(),
        agentId,
        projectId ?? null,
        new Date(runAt).toISOString(),
        JSON.stringify(settings),
        timestamp,
        timestamp,
      ],
    );
    return requireSchedule(id);
  };

  const updateSchedule = sql.transaction((id: string, input: UpdateScheduleInput): TaskSchedule => {
    const current = requireSchedule(id);
    if (current.runAt !== null) throw new OfficeError(400, '予約は変更できません');
    if (input.agentId !== undefined) requireAgent(input.agentId);
    if (input.projectId) requireProject(input.projectId);
    const next = { ...current, ...input };
    sql.run(
      `UPDATE schedules SET title = ?, prompt = ?, agentId = ?, projectId = ?, time = ?, weekdays = ?,
      enabled = ?, updatedAt = ? WHERE id = ?`,
      [
        next.title.trim(),
        next.prompt.trim(),
        next.agentId,
        next.projectId,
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
   * Records a run: the task it made, or why the request could not be sent. Only an on-time run
   * (`onTime`) uses up the scheduled time.
   */
  const markScheduleRun = (
    id: string,
    at: string,
    result: Readonly<{ taskId: string } | { error: string }>,
    onTime: boolean,
  ) => {
    sql.run(
      `UPDATE schedules SET lastRunAt = ?, lastTaskId = ?, lastError = ?,
      lastScheduledAt = CASE WHEN ? THEN ? ELSE lastScheduledAt END WHERE id = ?`,
      [
        at,
        'taskId' in result ? result.taskId : null,
        'error' in result ? result.error : null,
        onTime ? 1 : 0,
        at,
        id,
      ],
    );
  };

  /** A reservation's time has passed without sending it; it now waits for the user. */
  const markScheduleMissed = (id: string, at: string) => {
    sql.run('UPDATE schedules SET lastScheduledAt = ? WHERE id = ?', [at, id]);
  };

  /** Records that the weekly time `missedAt` was skipped, noticed at `at`. */
  const markWeeklyRunMissed = (id: string, missedAt: string, at: string) => {
    sql.run('UPDATE schedules SET missedAt = ?, missedNoticedAt = ? WHERE id = ?', [
      missedAt,
      at,
      id,
    ]);
  };

  return {
    listSchedules,
    requireSchedule,
    createSchedule,
    createReservation,
    markScheduleMissed,
    markWeeklyRunMissed,
    updateSchedule,
    deleteSchedule,
    markScheduleRun,
  };
};
