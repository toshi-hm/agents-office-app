import { lstat, readdir, rm } from 'node:fs/promises';
import { join, sep } from 'node:path';
import type { OfficeDb } from './db.ts';
import { logServerError } from './log-server-error.ts';

const dayMs = 24 * 60 * 60 * 1000;
const isMissing = (error: unknown) =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT';

export const startAttachmentRetention = (
  db: Pick<OfficeDb, 'sql' | 'getSettings'>,
  directory: string,
  intervalMs = dayMs,
) => {
  let closed = false;
  let running: Promise<void> | undefined;

  const prune = async () => {
    const startedAt = Date.now();
    if (db.getSettings().logRetentionDays === 0) return;
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (isMissing(error)) return;
      throw error;
    }
    for (const entry of entries) {
      if (closed) return;
      if (!entry.isDirectory()) continue;
      const folder = join(directory, entry.name);
      let mtimeMs: number;
      try {
        ({ mtimeMs } = await lstat(folder));
      } catch (error) {
        if (isMissing(error)) continue;
        throw error;
      }
      if (closed) return;
      const { logRetentionDays } = db.getSettings();
      if (logRetentionDays === 0) return;
      if (mtimeMs >= startedAt - logRetentionDays * dayMs) continue;
      // Check free text too: paths need not be in the app's trailing attachment list.
      const reference = folder + sep;
      const jsonReference = JSON.stringify(reference).slice(1, -1);
      const inUse = db.sql
        .query<{ present: number }, [string, string, string, string, string]>(
          `SELECT 1 AS present FROM tasks AS task
          WHERE task.completedAt IS NULL AND (
            instr(task.prompt, ?) > 0
            OR EXISTS (
              SELECT 1 FROM task_context AS context
              WHERE context.taskId = task.id AND instr(context.text, ?) > 0
            )
            OR EXISTS (
              SELECT 1 FROM task_relays AS relay
              WHERE relay.taskId = task.id AND relay.nextTaskId IS NULL
                AND instr(relay.steps, ?) > 0
            )
          )
          UNION ALL
          SELECT 1 AS present FROM schedules AS schedule
          WHERE (schedule.runAt IS NOT NULL OR schedule.enabled = 1) AND (
            instr(schedule.prompt, ?) > 0
            OR instr(COALESCE(schedule.settings, ''), ?) > 0
          )
          LIMIT 1`,
        )
        .get(reference, reference, jsonReference, reference, jsonReference);
      if (!inUse) await rm(folder, { recursive: true, force: true });
    }
  };

  const sweep = () => {
    if (closed || running) return;
    running = prune()
      .catch((error: unknown) => logServerError('Attachments could not be pruned', error))
      .finally(() => {
        running = undefined;
      });
  };
  sweep();
  const timer = setInterval(sweep, intervalMs);
  return async () => {
    closed = true;
    clearInterval(timer);
    await running;
  };
};
