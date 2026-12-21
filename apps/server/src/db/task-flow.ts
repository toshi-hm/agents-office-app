import type { Database } from 'bun:sqlite';
import type { ProviderKind, Task } from '@agents-office-app/domain';
import { now } from './error.ts';

const RESULT_LIMIT = 100_000;

/** What orchestration needs beyond a task itself: its family, rounds, results and history. */
export const createTaskFlowQueries = (sql: Database) => ({
  listChildren: (taskId: string) =>
    sql
      .query<Task, [string]>('SELECT * FROM tasks WHERE parentTaskId = ? ORDER BY createdAt, rowid')
      .all(taskId),
  /** Waiting tasks whose subtasks have all ended. */
  listReadyToResume: () =>
    sql
      .query<Task, []>(
        `SELECT * FROM tasks AS parent WHERE status = 'delegated' AND NOT EXISTS (
      SELECT 1 FROM tasks AS child WHERE child.parentTaskId = parent.id
      AND child.status IN ('queued', 'running', 'waiting_approval', 'delegated'))`,
      )
      .all(),
  listDelegated: () => sql.query<Task, []>("SELECT * FROM tasks WHERE status = 'delegated'").all(),
  getRounds: (taskId: string) =>
    sql.query<{ rounds: number }, [string]>('SELECT rounds FROM tasks WHERE id = ?').get(taskId)
      ?.rounds ?? 0,
  addRound: (taskId: string) => {
    sql.run('UPDATE tasks SET rounds = rounds + 1 WHERE id = ?', [taskId]);
  },
  switchModel: (taskId: string, provider: ProviderKind, model: string) => {
    sql.run('UPDATE tasks SET provider = ?, model = ?, updatedAt = ? WHERE id = ?', [
      provider,
      model,
      now(),
      taskId,
    ]);
  },
  saveResult: (taskId: string, text: string) => {
    sql.run(
      `INSERT INTO task_results (taskId, text) VALUES (?, ?)
      ON CONFLICT (taskId) DO UPDATE SET text = excluded.text`,
      [taskId, text.slice(-RESULT_LIMIT)],
    );
  },
  getResult: (taskId: string) =>
    sql
      .query<{ text: string }, [string]>('SELECT text FROM task_results WHERE taskId = ?')
      .get(taskId)?.text ?? '',
  addContext: (taskId: string, text: string) => {
    sql.run('INSERT INTO task_context (taskId, text) VALUES (?, ?)', [taskId, text]);
  },
  listContext: (taskId: string) =>
    sql
      .query<{ heading: string; text: string }, [string]>(
        `SELECT CASE kind WHEN 'instruction' THEN '利用者からの追加指示:'
      WHEN 'reply' THEN '前回の返答:' ELSE '' END AS heading, text FROM task_context WHERE taskId = ? ORDER BY id`,
      )
      .all(taskId)
      .map(({ heading, text }) => (heading ? `${heading}\n${text}` : text)),
  getLatestInstruction: (taskId: string) =>
    sql
      .query<{ text: string }, [string]>(
        "SELECT text FROM task_context WHERE taskId = ? AND kind = 'instruction' ORDER BY id DESC LIMIT 1",
      )
      .get(taskId)?.text ?? '',
  listRecentInstructions: (taskId: string, limit: number) =>
    limit <= 0
      ? []
      : sql
          .query<{ text: string }, [string, number]>(
            `SELECT text FROM (
              SELECT id, text FROM task_context
              WHERE taskId = ? AND kind = 'instruction'
              ORDER BY id DESC LIMIT ?
            ) ORDER BY id ASC`,
          )
          .all(taskId, limit)
          .map((row) => row.text),
  getLatestOrchestrationNote: (taskId: string) =>
    sql
      .query<{ text: string }, [string]>(
        'SELECT text FROM task_context WHERE taskId = ? AND kind IS NULL ORDER BY id DESC LIMIT 1',
      )
      .get(taskId)?.text ?? '',
  markUnavailable: (executionId: string) => {
    sql.run("UPDATE executions SET failureReason = 'unavailable' WHERE id = ?", [executionId]);
  },
  /** Models that could not run this task. */
  listUnavailable: (taskId: string) =>
    sql
      .query<{ provider: ProviderKind; model: string }, [string]>(
        "SELECT provider, model FROM executions WHERE taskId = ? AND failureReason = 'unavailable'",
      )
      .all(taskId),
});
