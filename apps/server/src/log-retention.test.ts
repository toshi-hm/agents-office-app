import { expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openOfficeDb } from './db.ts';
import type { OfficeDb } from './db.ts';
import { startLogRetention } from './db/log-retention.ts';
import { createOfficeServer } from './server.ts';

const old = '2000-01-01T00:00:00.000Z';

const logRun = (db: OfficeDb, title: string) => {
  const task = db.createTask({ title, prompt: title, agentId: 'agent-demo' });
  const execution = db.beginExecution(crypto.randomUUID(), task, 1);
  db.appendLog(execution, 'stdout', title);
  return { task, execution };
};

test('prunes old execution logs in multiple batches at startup and keeps results and completion records', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'agents-office-retention-'));
  const dbPath = join(directory, 'office.sqlite');
  try {
    const db = openOfficeDb(dbPath);
    try {
      const { task, execution } = logRun(db, 'old run');
      db.finishExecution(execution, 'succeeded', 'summary', 0);
      db.saveResult(task.id, 'saved result');
      db.sql.run('UPDATE executions SET finishedAt = ? WHERE id = ?', [old, execution.id]);
      db.sql.run(
        `
        WITH RECURSIVE rows(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM rows WHERE n < 1000)
        INSERT INTO execution_logs (executionId, taskId, agentId, stream, text, timestamp)
        SELECT ?, ?, ?, 'stdout', 'old run', ? FROM rows
      `,
        [execution.id, task.id, task.agentId, old],
      );

      const recent = logRun(db, 'recent run');
      db.finishExecution(recent.execution, 'succeeded', null, 0);
      db.sql.run('UPDATE execution_logs SET timestamp = ? WHERE executionId = ?', [
        old,
        recent.execution.id,
      ]);

      const delegated = logRun(db, 'waiting for subtasks');
      db.continueTask(delegated.execution, 'succeeded', 'delegated', null, 0);
      db.sql.run('UPDATE executions SET finishedAt = ? WHERE id = ?', [
        old,
        delegated.execution.id,
      ]);
      const child = db.createTask(
        { title: 'child', prompt: 'child', agentId: 'agent-dev-claude' },
        delegated.task.id,
      );
      db.setTaskStatus(child.id, 'waiting_approval');
    } finally {
      db.close();
    }

    const office = createOfficeServer({
      token: 'secret',
      port: 0,
      dbPath,
      schedules: { intervalMs: 0 },
    });
    try {
      const check = new Database(dbPath, { readonly: true });
      try {
        const logs = () =>
          check
            .query<{ text: string }, []>('SELECT text FROM execution_logs ORDER BY id')
            .all()
            .map(({ text }) => text);
        expect(logs().filter((log) => log === 'old run')).toHaveLength(1);
        for (let attempts = 0; logs().includes('old run') && attempts < 100; attempts++)
          await Bun.sleep(5);
        expect(logs()).toEqual(['recent run', 'waiting for subtasks']);
        expect(check.query('SELECT text FROM task_results').all()).toEqual([
          { text: 'saved result' },
        ]);
        expect(check.query('SELECT status FROM task_completions ORDER BY id').all()).toEqual([
          { status: 'succeeded' },
          { status: 'succeeded' },
        ]);
      } finally {
        check.close();
      }
    } finally {
      await office.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('reads the retention setting again on the next sweep and ignores unfinished executions', async () => {
  const db = openOfficeDb();
  try {
    const { task, execution } = logRun(db, 'old run');
    db.finishExecution(execution, 'succeeded', null, 0);
    db.sql.run('UPDATE executions SET finishedAt = ? WHERE id = ?', [old, execution.id]);
    const unfinished = logRun(db, 'unfinished run');
    db.sql.run('UPDATE execution_logs SET timestamp = ? WHERE executionId = ?', [
      old,
      unfinished.execution.id,
    ]);
    db.updateSettings({ logRetentionDays: 0 });

    const stop = startLogRetention(db, 10);
    try {
      expect(db.listLogs('task', task.id)).toHaveLength(1);
      db.updateSettings({ logRetentionDays: 1 });
      for (let attempts = 0; db.listLogs('task', task.id).length && attempts < 100; attempts++)
        await Bun.sleep(5);
      expect(db.listLogs('task', task.id)).toEqual([]);
      expect(db.listLogs('task', unfinished.task.id)).toHaveLength(1);
    } finally {
      stop();
    }
  } finally {
    db.close();
  }
});
