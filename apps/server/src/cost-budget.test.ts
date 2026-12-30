import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { OfficeSnapshot } from '@agents-office-app/domain';
import { createOfficeServer } from './server.ts';
import { openOfficeDb } from './db/open-db.ts';
import { updateSettings } from './http/routes/update-settings.ts';
import { createRunner } from './runner/create-runner.ts';
import { createScheduler } from './scheduler/create-scheduler.ts';

const recordExecution = (
  db: ReturnType<typeof openOfficeDb>,
  agentId: string,
  costUsd: number,
  finishedAt: Date,
) => {
  const task = db.createTask({ agentId, title: 'costed', prompt: 'run' });
  const at = finishedAt.toISOString();
  db.sql.run(
    `INSERT INTO executions
      (id, taskId, agentId, provider, model, effort, status, workspacePath, startedAt, finishedAt, inputTokens, outputTokens, costUsd)
     VALUES (?, ?, ?, 'claude', 'sonnet', 'medium', 'succeeded', '/tmp', ?, ?, 100, 50, ?)`,
    [crypto.randomUUID(), task.id, agentId, at, at, costUsd],
  );
  db.setTaskStatus(task.id, 'succeeded');
};

const json = (value: unknown, status = 200) => Response.json(value, { status });

describe('cost budget', () => {
  test('computes daily, monthly, and per-agent limits across calendar boundaries', () => {
    const db = openOfficeDb();
    try {
      const day1 = new Date(2026, 4, 10, 12, 0, 0);
      const day2 = new Date(2026, 4, 11, 9, 0, 0);
      const nextMonth = new Date(2026, 5, 1, 9, 0, 0);

      recordExecution(db, 'agent-demo', 3.5, day1);
      recordExecution(db, 'agent-dev-agy', 2.0, day1);

      db.updateSettings({
        costLimits: {
          dailyUsd: 5,
          monthlyUsd: 5,
          agentDailyUsd: { 'agent-demo': 3 },
        },
      });

      const onDay1 = db.getCostBudget(day1);
      expect(onDay1.todayUsage.costUsd).toBeCloseTo(5.5);
      expect(onDay1.monthlyCostUsd).toBeCloseTo(5.5);
      expect(onDay1.officeReason).toContain('1 日の費用上限 $5');
      expect(onDay1.blockedAgents['agent-demo']).toContain('社員の 1 日の費用上限 $3');
      expect(onDay1.blockedAgents['agent-dev-agy']).toBeUndefined();
      expect(db.getBudgetBlockReason('agent-dev-agy', day1)).toContain('1 日の費用上限 $5');

      // Next day: daily and per-agent limits reset, monthly limit still blocks.
      const onDay2 = db.getCostBudget(day2);
      expect(onDay2.todayUsage.costUsd).toBeNull();
      expect(onDay2.monthlyCostUsd).toBeCloseTo(5.5);
      expect(onDay2.officeReason).toContain('月の費用上限 $5');
      expect(onDay2.blockedAgents).toEqual({});

      // Next month: monthly limit resets too.
      const onNextMonth = db.getCostBudget(nextMonth);
      expect(onNextMonth.monthlyCostUsd).toBe(0);
      expect(onNextMonth.officeReason).toBeNull();
      expect(db.getBudgetBlockReason('agent-demo', nextMonth)).toBeNull();
    } finally {
      db.close();
    }
  });

  test('updateSettings validates costLimits and rejects invalid values', async () => {
    const db = openOfficeDb();
    try {
      const services = { db, changed: () => {}, requireOpen: () => {} };
      const ok = await updateSettings(
        new Request('http://localhost/api/settings', {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            costLimits: { dailyUsd: 10, monthlyUsd: null, agentDailyUsd: { 'agent-demo': 2.5 } },
          }),
        }),
        json,
        services,
      );
      expect(ok.status).toBe(200);
      expect(db.getSettings().costLimits).toEqual({
        dailyUsd: 10,
        monthlyUsd: null,
        agentDailyUsd: { 'agent-demo': 2.5 },
      });

      await expect(
        updateSettings(
          new Request('http://localhost/api/settings', {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              costLimits: { dailyUsd: -1, monthlyUsd: null, agentDailyUsd: {} },
            }),
          }),
          json,
          services,
        ),
      ).rejects.toThrow();
    } finally {
      db.close();
    }
  });

  test('scheduler skips due schedules and reservations when over budget, and rejects manual send', async () => {
    const db = openOfficeDb();
    try {
      const at = new Date(2026, 4, 11, 9, 1, 0); // Monday
      recordExecution(db, 'agent-demo', 4, at);
      db.updateSettings({
        costLimits: { dailyUsd: null, monthlyUsd: null, agentDailyUsd: { 'agent-demo': 4 } },
      });

      const weekly = db.createSchedule({
        title: '定期タスク',
        agentId: 'agent-demo',
        time: '09:00',
        weekdays: [1],
        prompt: '実行する',
      });
      db.sql.run('UPDATE schedules SET updatedAt = ?', [
        new Date(2026, 4, 11, 8, 0, 0).toISOString(),
      ]);

      const reservation = db.createReservation({
        title: '予約タスク',
        agentId: 'agent-demo',
        runAt: new Date(2026, 4, 11, 9, 0, 0).toISOString(),
        prompt: '予約実行',
      });

      const enqueued: string[] = [];
      const scheduler = createScheduler({
        db,
        enqueue: (inputs, record) => {
          const tasks = inputs.map((input) => db.createTask(input));
          record(tasks);
          enqueued.push(...tasks.map((t) => t.title));
          return tasks;
        },
        prepare: async (input) => ({ input, worktrees: [], undo: async () => {} }),
        changed: () => {},
        now: () => at,
      });

      try {
        await scheduler.tick();
        expect(enqueued).toEqual([]);
        expect(db.requireSchedule(weekly.id).lastRunAt).toBeNull();
        expect(db.requireSchedule(reservation.id).lastRunAt).toBeNull();

        await expect(scheduler.runNow(weekly.id)).rejects.toThrow('社員の 1 日の費用上限 $4');
        await expect(scheduler.runNow(reservation.id)).rejects.toThrow('社員の 1 日の費用上限 $4');
      } finally {
        scheduler.close();
      }
    } finally {
      db.close();
    }
  });

  test('failed manual sends over budget record their reason through the HTTP API', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'budget-scheduler-'));
    const dbPath = join(dir, 'office.sqlite');
    const at = new Date();
    const db = openOfficeDb(dbPath);
    recordExecution(db, 'agent-demo', 4, at);
    db.updateSettings({
      costLimits: { dailyUsd: null, monthlyUsd: null, agentDailyUsd: { 'agent-demo': 4 } },
    });
    const weekly = db.createSchedule({
      title: '定期',
      prompt: '確認する',
      agentId: 'agent-demo',
      time: '09:00',
      weekdays: [1],
    });
    const reservation = db.createReservation({
      title: '予約',
      prompt: '確認する',
      agentId: 'agent-demo',
      runAt: new Date(at.getTime() + 60_000).toISOString(),
    });
    db.close();
    const server = createOfficeServer({
      port: 0,
      token: 'test',
      dbPath,
      demoStepMs: 5,
      observer: { readProcesses: async () => '' },
      schedules: { intervalMs: 0, now: () => at },
    });
    const api = (path: string, method = 'GET', body?: unknown) =>
      fetch(server.baseUrl + '/api' + path, {
        method,
        headers: { Authorization: 'Bearer test', 'Content-Type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    try {
      for (const schedule of [weekly, reservation]) {
        const blocked = await api(`/schedules/${schedule.id}/run`, 'POST');
        expect(blocked.status).toBe(409);
        const { error } = (await blocked.json()) as { error: string };
        expect(error).toContain('社員の 1 日の費用上限 $4');
        const snapshot = (await (await api('/snapshot')).json()) as OfficeSnapshot;
        expect(snapshot.schedules?.find(({ id }) => id === schedule.id)).toMatchObject({
          lastError: error,
          lastRunAt: at.toISOString(),
          lastScheduledAt: null,
          lastTaskId: null,
        });
        expect(snapshot.tasks).toHaveLength(1);
      }
      expect(
        (
          await api('/settings', 'PATCH', {
            costLimits: { dailyUsd: null, monthlyUsd: null, agentDailyUsd: { 'agent-demo': 10 } },
          })
        ).status,
      ).toBe(200);
      expect((await api(`/schedules/${weekly.id}/run`, 'POST')).status).toBe(201);
      expect((await api(`/schedules/${reservation.id}/run`, 'POST')).status).toBe(201);
      const snapshot = (await (await api('/snapshot')).json()) as OfficeSnapshot;
      expect(snapshot.schedules).toMatchObject([
        { id: weekly.id, lastError: null, lastScheduledAt: null },
      ]);
      expect(snapshot.tasks).toHaveLength(3);
    } finally {
      await server.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('runner holds queued tasks while over budget and dispatches once limit is raised', async () => {
    const db = openOfficeDb();
    const runner = createRunner(
      db,
      () => {},
      () => {},
      10,
    );
    try {
      recordExecution(db, 'agent-demo', 5, new Date());
      db.updateSettings({
        costLimits: { dailyUsd: 5, monthlyUsd: null, agentDailyUsd: {} },
      });

      const task = db.createTask({
        agentId: 'agent-demo',
        title: 'リレー次工程',
        prompt: '待機する',
      });
      runner.dispatch();
      expect(db.requireTask(task.id).status).toBe('queued');

      db.updateSettings({
        costLimits: { dailyUsd: 10, monthlyUsd: null, agentDailyUsd: {} },
      });
      runner.dispatch();
      expect(db.requireTask(task.id).status).toBe('running');
    } finally {
      await runner.close();
      db.close();
    }
  });

  test('ignores per-agent limits for deleted agents', () => {
    const db = openOfficeDb();
    try {
      const at = new Date(2026, 4, 10, 12, 0, 0);
      recordExecution(db, 'agent-demo', 5, at);
      db.updateSettings({
        costLimits: {
          dailyUsd: null,
          monthlyUsd: null,
          agentDailyUsd: { 'agent-demo': 3 },
        },
      });
      expect(db.getCostBudget(at).blockedAgents['agent-demo']).toContain(
        '社員の 1 日の費用上限 $3',
      );

      db.deleteAgent('agent-demo');
      expect(db.getCostBudget(at).blockedAgents['agent-demo']).toBeUndefined();
      expect(db.getCostBudget(at).blockedAgents).toEqual({});
    } finally {
      db.close();
    }
  });

  test('rounds floating-point sums so 0.1 * 8 triggers a 0.8 limit', () => {
    const db = openOfficeDb();
    try {
      const at = new Date(2026, 4, 10, 12, 0, 0);
      for (let i = 0; i < 8; i++) {
        recordExecution(db, 'agent-demo', 0.1, at);
      }
      db.updateSettings({
        costLimits: {
          dailyUsd: 0.8,
          monthlyUsd: 0.8,
          agentDailyUsd: { 'agent-demo': 0.8 },
        },
      });

      const budget = db.getCostBudget(at);
      expect(budget.todayUsage.costUsd).toBe(0.8);
      expect(budget.monthlyCostUsd).toBe(0.8);
      expect(budget.officeReason).toContain('1 日の費用上限 $0.8');
      expect(budget.blockedAgents['agent-demo']).toContain('社員の 1 日の費用上限 $0.8');
    } finally {
      db.close();
    }
  });

  test('computes todayPartial only from finished executions with mixed known and unknown metrics', () => {
    const db = openOfficeDb();
    try {
      const at = new Date(2026, 4, 10, 12, 0, 0);
      const iso = at.toISOString();
      const insertExec = (opts: {
        finished: boolean;
        inputTokens: number | null;
        outputTokens: number | null;
        costUsd: number | null;
      }) => {
        const task = db.createTask({ agentId: 'agent-demo', title: 'partial-test', prompt: 'run' });
        db.sql.run(
          `INSERT INTO executions
            (id, taskId, agentId, provider, model, effort, status, workspacePath, startedAt, finishedAt, inputTokens, outputTokens, costUsd)
           VALUES (?, ?, 'agent-demo', 'claude', 'sonnet', 'medium', ?, '/tmp', ?, ?, ?, ?, ?)`,
          [
            crypto.randomUUID(),
            task.id,
            opts.finished ? 'succeeded' : 'running',
            iso,
            opts.finished ? iso : null,
            opts.inputTokens,
            opts.outputTokens,
            opts.costUsd,
          ],
        );
      };

      // All-unknown finished execution alone is not partial.
      insertExec({ finished: true, inputTokens: null, outputTokens: null, costUsd: null });
      expect(db.getCostBudget(at).todayPartial).toBe(false);

      // Adding an unfinished (running) execution with unknown metrics does not make it partial.
      insertExec({ finished: false, inputTokens: null, outputTokens: null, costUsd: null });
      expect(db.getCostBudget(at).todayPartial).toBe(false);

      // Adding a finished execution with known metrics creates mixed known/unknown -> partial.
      insertExec({ finished: true, inputTokens: 100, outputTokens: 50, costUsd: 0.5 });
      expect(db.getCostBudget(at).todayPartial).toBe(true);
    } finally {
      db.close();
    }
  });

  test('todayPartial is false when finished execution has known metrics and another execution is still running', () => {
    const db = openOfficeDb();
    try {
      const at = new Date(2026, 4, 10, 12, 0, 0);
      const iso = at.toISOString();
      recordExecution(db, 'agent-demo', 1.0, at);

      const runningTask = db.createTask({ agentId: 'agent-demo', title: 'running', prompt: 'run' });
      db.sql.run(
        `INSERT INTO executions
          (id, taskId, agentId, provider, model, effort, status, workspacePath, startedAt, finishedAt, inputTokens, outputTokens, costUsd)
         VALUES (?, ?, 'agent-demo', 'claude', 'sonnet', 'medium', 'running', '/tmp', ?, NULL, NULL, NULL, NULL)`,
        [crypto.randomUUID(), runningTask.id, iso],
      );

      expect(db.getCostBudget(at).todayPartial).toBe(false);
    } finally {
      db.close();
    }
  });
});
