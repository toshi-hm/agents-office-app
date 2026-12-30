import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'bun:test';
import { isMissedRunOpen } from '@agents-office-app/domain';
import type { OfficeSnapshot, Task, TaskSchedule } from '@agents-office-app/domain';
import { openOfficeDb } from './db.ts';
import { OfficeError } from './db/error.ts';
import { withProject } from './http/routes/create-task.ts';
import { checkoutWorktrees } from './projects/git.ts';
import { createScheduler, type SchedulerOptions } from './scheduler/create-scheduler.ts';
import { createOfficeServer } from './server.ts';

// Tuesday 1 December 2026, local time.
const at = (day: number, hours: number, minutes = 0) => new Date(2026, 11, day, hours, minutes);

type Prepare = SchedulerOptions['prepare'];
const asIs: Prepare = async (input) => ({ input, worktrees: [], undo: async () => {} });

const setupScheduler = (start: Date, db = openOfficeDb(), prepare: Prepare = asIs) => {
  let clock = start;
  const sent: Task[] = [];
  let changes = 0;
  const scheduler = createScheduler({
    db,
    enqueue: (inputs, record) =>
      db.sql.transaction(() => {
        const tasks = inputs.map((input) => db.createTask(input));
        record(tasks);
        sent.push(...tasks);
        return tasks;
      })(),
    prepare,
    changed: () => changes++,
    now: () => clock,
  });
  return {
    db,
    scheduler,
    sent,
    changes: () => changes,
    setClock: (next: Date) => {
      clock = next;
    },
  };
};

test('sends the request once when its time comes, and again on the next chosen day', async () => {
  const office = setupScheduler(at(1, 8));
  try {
    const schedule = office.db.createSchedule({
      title: '朝のメール確認',
      prompt: '未読メールを要約する',
      agentId: 'agent-demo',
      time: '09:00',
      weekdays: [1, 2, 3, 4, 5],
    });
    // The schedule is saved now, so a time earlier today would not count.
    office.db.sql.run('UPDATE schedules SET updatedAt = ? WHERE id = ?', [
      at(1, 8).toISOString(),
      schedule.id,
    ]);

    expect(await office.scheduler.tick()).toBe(0);
    office.setClock(at(1, 9, 0));
    expect(await office.scheduler.tick()).toBe(1);
    expect(await office.scheduler.tick()).toBe(0);
    office.setClock(at(1, 9, 10));
    expect(await office.scheduler.tick()).toBe(0);
    office.setClock(at(2, 9, 1));
    expect(await office.scheduler.tick()).toBe(1);

    expect(office.sent.map(({ title, prompt, agentId }) => ({ title, prompt, agentId }))).toEqual([
      { title: '朝のメール確認', prompt: '未読メールを要約する', agentId: 'agent-demo' },
      { title: '朝のメール確認', prompt: '未読メールを要約する', agentId: 'agent-demo' },
    ]);
    const saved = office.db.requireSchedule(schedule.id);
    expect(saved.lastRunAt).toBe(at(2, 9, 1).toISOString());
    expect(saved.lastScheduledAt).toBe(at(2, 9, 1).toISOString());
    expect(saved.lastTaskId).toBe(office.sent[1]!.id);
    expect(office.changes()).toBe(2);
  } finally {
    office.scheduler.close();
    office.db.close();
  }
});

test('sending by hand before the check does not skip the time it came for', async () => {
  const office = setupScheduler(at(1, 8));
  try {
    const schedule = office.db.createSchedule({
      title: '朝の確認',
      prompt: '確認する',
      agentId: 'agent-demo',
      time: '09:00',
      weekdays: [2],
    });
    office.db.sql.run('UPDATE schedules SET updatedAt = ?', [at(1, 8).toISOString()]);
    office.setClock(at(1, 9, 0));
    await office.scheduler.runNow(schedule.id);
    expect(office.db.requireSchedule(schedule.id).lastScheduledAt).toBeNull();
    expect(await office.scheduler.tick()).toBe(1);
    expect(office.sent).toHaveLength(2);
  } finally {
    office.scheduler.close();
    office.db.close();
  }
});

test('checks once right after starting, so a time missed while closed can still be sent', async () => {
  const db = openOfficeDb();
  const sent: Task[] = [];
  const schedule = db.createSchedule({
    title: '朝',
    prompt: 'やる',
    agentId: 'agent-demo',
    time: '09:00',
    weekdays: [2],
  });
  db.sql.run('UPDATE schedules SET updatedAt = ? WHERE id = ?', [
    at(1, 8).toISOString(),
    schedule.id,
  ]);
  const scheduler = createScheduler({
    db,
    enqueue: (inputs, record) =>
      db.sql.transaction(() => {
        const tasks = inputs.map((input) => db.createTask(input));
        record(tasks);
        sent.push(...tasks);
        return tasks;
      })(),
    prepare: asIs,
    changed: () => {},
    now: () => at(1, 9, 14),
    intervalMs: 60_000,
  });
  try {
    await Bun.sleep(20);
    expect(sent).toHaveLength(1);
  } finally {
    scheduler.close();
    db.close();
  }
});

test('the task and the record of its run are saved together', async () => {
  const db = openOfficeDb();
  try {
    const schedule = db.createSchedule({
      title: '朝',
      prompt: 'やる',
      agentId: 'agent-demo',
      time: '09:00',
      weekdays: [2],
    });
    db.sql.run('UPDATE schedules SET updatedAt = ? WHERE id = ?', [
      at(1, 8).toISOString(),
      schedule.id,
    ]);
    const scheduler = createScheduler({
      db,
      // A crash right after the record: the transaction must take the task back with it.
      enqueue: (inputs, record) =>
        db.sql.transaction(() => {
          record(inputs.map((input) => db.createTask(input)));
          throw new Error('killed');
        })(),
      prepare: asIs,
      changed: () => {},
      now: () => at(1, 9, 1),
    });
    await scheduler.tick();
    expect(db.snapshot().tasks).toHaveLength(0);
    expect(db.requireSchedule(schedule.id)).toMatchObject({
      lastTaskId: null,
      lastRunAt: at(1, 9, 1).toISOString(),
    });
  } finally {
    db.close();
  }
});

test('a failing check is logged and the timer keeps going', async () => {
  let calls = 0;
  const scheduler = createScheduler({
    db: {
      listSchedules: () => {
        calls++;
        throw new Error('database is locked');
      },
      requireSchedule: () => {
        throw new Error('unused');
      },
      markScheduleMissed: () => {},
      markWeeklyRunMissed: () => {},
      deleteSchedule: () => {},
      markScheduleRun: () => {},
      saveWorktrees: () => {
        throw new Error('unused');
      },
      requireAgent: () => {
        throw new Error('unused');
      },
      getBudgetBlockReason: () => null,
    },
    enqueue: () => [],
    prepare: asIs,
    changed: () => {},
    intervalMs: 5,
  });
  try {
    await Bun.sleep(40);
    expect(calls).toBeGreaterThan(1);
  } finally {
    scheduler.close();
  }
});

test('a schedule whose agent has left records the miss and keeps the others going', async () => {
  const office = setupScheduler(at(1, 8));
  try {
    const timing = { time: '09:00', weekdays: [2] as const, prompt: 'やる' };
    const gone = office.db.createSchedule({ ...timing, title: '退職者', agentId: 'agent-dev-agy' });
    const kept = office.db.createSchedule({ ...timing, title: '在籍者', agentId: 'agent-demo' });
    office.db.sql.run('UPDATE schedules SET updatedAt = ?', [at(1, 8).toISOString()]);
    office.db.deleteAgent('agent-dev-agy');
    office.setClock(at(1, 9, 2));
    expect(await office.scheduler.tick()).toBe(2);
    expect(office.sent.map(({ title }) => title)).toEqual(['在籍者']);
    expect(office.db.requireSchedule(gone.id)).toMatchObject({
      lastRunAt: at(1, 9, 2).toISOString(),
      lastTaskId: null,
    });
    expect(office.db.requireSchedule(kept.id).lastTaskId).toBe(office.sent[0]!.id);
    expect(await office.scheduler.tick()).toBe(0);
  } finally {
    office.scheduler.close();
    office.db.close();
  }
});

test('a weekly run skipped while asleep is recorded once and settled by sending it (#192)', async () => {
  const office = setupScheduler(at(1, 8));
  try {
    const { id } = office.db.createSchedule({
      title: '朝の確認',
      prompt: '確認する',
      agentId: 'agent-demo',
      time: '09:00',
      weekdays: [1, 2, 3, 4, 5],
    });
    office.db.sql.run('UPDATE schedules SET updatedAt = ?', [at(1, 8).toISOString()]);
    office.setClock(at(1, 12));
    expect(await office.scheduler.tick()).toBe(0);
    expect(office.sent).toHaveLength(0);
    const missed = office.db.requireSchedule(id);
    expect(missed.missedAt).toBe(at(1, 9).toISOString());
    expect(missed.missedNoticedAt).toBe(at(1, 12).toISOString());
    expect(isMissedRunOpen(missed)).toBe(true);
    office.setClock(at(1, 12, 1));
    await office.scheduler.tick();
    expect(office.changes()).toBe(1);

    await office.scheduler.runNow(id);
    await office.scheduler.tick();
    expect(isMissedRunOpen(office.db.requireSchedule(id))).toBe(false);
    // The next day still runs on time.
    office.setClock(at(2, 9));
    expect(await office.scheduler.tick()).toBe(1);
    expect(office.sent).toHaveLength(2);
  } finally {
    office.scheduler.close();
    office.db.close();
  }
});

test('schedules are managed over HTTP and can be run at once', async () => {
  const token = 'test-secret';
  const office = createOfficeServer({
    port: 0,
    token,
    demoStepMs: 5,
    observer: { readProcesses: async () => '' },
    schedules: { intervalMs: 0 },
  });
  const api = (path: string, method = 'GET', data?: unknown) => {
    const init: RequestInit = {
      method,
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    };
    if (data !== undefined) init.body = JSON.stringify(data);
    return fetch(office.baseUrl + '/api' + path, init);
  };
  const snapshot = async (): Promise<OfficeSnapshot> => (await api('/snapshot')).json();
  try {
    const input = {
      title: '週報',
      prompt: '今週の作業をまとめる',
      agentId: 'agent-demo',
      time: '17:30',
      weekdays: [5],
    };
    for (const invalid of [
      { ...input, time: '25:00' },
      { ...input, weekdays: [] },
      { ...input, weekdays: [8] },
      { ...input, title: '  ' },
      { ...input, extra: true },
    ]) {
      expect((await api('/schedules', 'POST', invalid)).status).toBe(400);
    }
    const longTitle = await api('/schedules', 'POST', { ...input, title: 'あ'.repeat(201) });
    expect(longTitle.status).toBe(400);
    expect(((await longTitle.json()) as { error: string }).error).toContain('200');
    const longSchedulePrompt = await api('/schedules', 'POST', {
      ...input,
      prompt: 'あ'.repeat(4001),
    });
    expect(longSchedulePrompt.status).toBe(400);
    expect(((await longSchedulePrompt.json()) as { error: string }).error).toContain('4000');
    expect((await api('/schedules', 'POST', { ...input, agentId: 'missing' })).status).toBe(404);

    const once = { ...reservation, runAt: new Date(Date.now() + 60000).toISOString() };
    expect(
      (await api('/schedules', 'POST', { ...once, runAt: new Date(0).toISOString() })).status,
    ).toBe(400);
    const longReservation = await api('/schedules', 'POST', {
      ...once,
      prompt: 'あ'.repeat(4001),
    });
    expect(longReservation.status).toBe(400);
    expect(((await longReservation.json()) as { error: string }).error).toContain('4000');
    expect((await api('/schedules', 'POST', once)).status).toBe(201);
    const [pending] = (await snapshot()).schedules ?? [];
    expect(pending?.runAt).toBe(once.runAt);
    expect((await api('/schedules/' + pending?.id, 'DELETE')).status).toBe(200);

    const created = await api('/schedules', 'POST', { ...input, weekdays: [5, 1] });
    expect(created.status).toBe(201);
    const { schedule } = (await created.json()) as { schedule: TaskSchedule };
    expect(schedule).toMatchObject({
      title: '週報',
      time: '17:30',
      weekdays: [1, 5],
      enabled: true,
      lastRunAt: null,
    });
    expect((await snapshot()).schedules).toEqual([schedule]);

    const paused = await api('/schedules/' + schedule.id, 'PATCH', { enabled: false });
    expect(((await paused.json()) as { schedule: TaskSchedule }).schedule.enabled).toBe(false);
    const longPatchPrompt = await api('/schedules/' + schedule.id, 'PATCH', {
      prompt: 'あ'.repeat(4001),
    });
    expect(longPatchPrompt.status).toBe(400);
    expect(((await longPatchPrompt.json()) as { error: string }).error).toContain('4000');
    const longPatchTitle = await api('/schedules/' + schedule.id, 'PATCH', {
      title: 'あ'.repeat(201),
    });
    expect(longPatchTitle.status).toBe(400);
    expect(((await longPatchTitle.json()) as { error: string }).error).toContain('200');
    expect((await api('/schedules/' + schedule.id, 'PATCH', {})).status).toBe(400);
    expect((await api('/schedules/missing', 'PATCH', { enabled: true })).status).toBe(404);

    const run = await api('/schedules/' + schedule.id + '/run', 'POST');
    expect(run.status).toBe(201);
    const { task } = (await run.json()) as { task: Task };
    expect(task).toMatchObject({
      title: '週報',
      prompt: '今週の作業をまとめる',
      agentId: 'agent-demo',
    });
    const after = await snapshot();
    expect(after.schedules?.[0]?.lastTaskId).toBe(task.id);
    expect(after.tasks.some(({ id }) => id === task.id)).toBe(true);

    expect((await api('/schedules/' + schedule.id, 'DELETE')).status).toBe(200);
    expect((await snapshot()).schedules).toEqual([]);
    expect((await api('/schedules/' + schedule.id, 'DELETE')).status).toBe(404);
  } finally {
    await office.close();
  }
});

const reservation = {
  title: '確認',
  prompt: '確認する',
  agentId: 'agent-demo',
  runAt: at(1, 9).toISOString(),
  model: 'test-model',
};

test('only outstanding reservations run at the specified time', async () => {
  const office = setupScheduler(at(1, 8));
  try {
    const prompt = '確認する\n\n添付ファイル:\n- /work/report.md';
    const relay = [{ agentId: 'agent-dev-agy', prompt: '要約する' }];
    const due = office.db.createReservation({ ...reservation, prompt, relay });
    const early = office.db.createReservation(reservation);
    const cancelled = office.db.createReservation(reservation);
    office.db.deleteSchedule(cancelled.id);
    await office.scheduler.runNow(early.id);
    expect(await office.scheduler.tick()).toBe(0);
    office.setClock(at(1, 9));
    expect(await office.scheduler.tick()).toBe(1);
    expect(await office.scheduler.tick()).toBe(0);
    await expect(office.scheduler.runNow(due.id)).rejects.toThrow();
    expect(office.sent).toHaveLength(2);
    expect(office.sent[1]?.model).toBe('test-model');
    const scheduled = office.db.snapshot().tasks.find(({ id }) => id === office.sent[1]?.id);
    expect(scheduled).toMatchObject({ prompt, relay: { steps: relay } });
    expect(office.db.listSchedules()).toEqual([]);
  } finally {
    office.scheduler.close();
    office.db.close();
  }
});

test('a reservation missed while closed survives restart and waits for an explicit send', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'office-reservation-'));
  const path = join(dir, 'office.sqlite');
  try {
    const db = openOfficeDb(path);
    const { id } = db.createReservation(reservation);
    db.close();
    const office = setupScheduler(at(1, 9, 1), openOfficeDb(path));
    try {
      expect(await office.scheduler.tick()).toBe(0);
      expect(office.db.requireSchedule(id).lastScheduledAt).toBe(at(1, 9, 1).toISOString());
      expect(office.db.requireSchedule(id).lastError).toBeNull();
      expect(await office.scheduler.tick()).toBe(0);
      expect(office.sent).toHaveLength(0);
      await office.scheduler.runNow(id);
      expect(office.sent).toHaveLength(1);
      expect(await office.scheduler.tick()).toBe(0);
    } finally {
      office.scheduler.close();
      office.db.close();
    }
    const reopened = openOfficeDb(path);
    try {
      expect(reopened.listSchedules()).toEqual([]);
    } finally {
      reopened.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test.each([
  { cause: 'sleep', blocked: null, reason: '予定の時刻から15分以上たったため' },
  { cause: 'the cost limit', blocked: '費用の上限です。', reason: '費用の上限です。' },
])(
  'a reservation missed while open because of $cause is told with the reason (#252)',
  async ({ blocked, reason }) => {
    const db = openOfficeDb();
    const office = setupScheduler(at(1, 8), { ...db, getBudgetBlockReason: () => blocked });
    try {
      const { id } = db.createReservation(reservation);
      office.setClock(at(1, 9, 16));
      expect(await office.scheduler.tick()).toBe(0);
      const missedAt = at(1, 9, 16).toISOString();
      expect(db.requireSchedule(id)).toMatchObject({
        lastError: reason,
        lastRunAt: missedAt,
        lastScheduledAt: missedAt,
      });
      expect(await office.scheduler.tick()).toBe(0);
      expect(office.sent).toHaveLength(0);
    } finally {
      office.scheduler.close();
      db.close();
    }
  },
);

test('a reservation whose relay agent has left is still sent without that step (#155)', async () => {
  const office = setupScheduler(at(1, 8));
  try {
    const relay = [
      { agentId: 'agent-dev-agy', prompt: '要約する' },
      { agentId: 'agent-demo', prompt: '確認する' },
    ];
    const due = office.db.createReservation({ ...reservation, relay });
    const byHand = office.db.createReservation({
      ...reservation,
      relay: [{ agentId: 'agent-dev-agy', prompt: '要約する' }],
    });
    office.db.deleteAgent('agent-dev-agy');

    // Sending by hand works even when every relay step is gone.
    await office.scheduler.runNow(byHand.id);
    office.setClock(at(1, 9));
    expect(await office.scheduler.tick()).toBe(1);

    expect(office.sent).toHaveLength(2);
    const tasks = office.db.snapshot().tasks;
    const [first, second] = office.sent.map((sent) => tasks.find(({ id }) => id === sent.id));
    expect(first?.relay ?? null).toBeNull();
    expect(second?.relay?.steps).toEqual([{ agentId: 'agent-demo', prompt: '確認する' }]);
    expect(office.db.listSchedules().map(({ id }) => id)).not.toContain(due.id);
  } finally {
    office.scheduler.close();
    office.db.close();
  }
});

describe('schedules under a project (#238)', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'office-schedule-projects-')));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(root, 'repo');
  mkdirSync(repo);
  const git = (...args: string[]) => {
    const result = Bun.spawnSync(['git', '-C', repo, ...args]);
    if (!result.success) throw new Error(result.stderr.toString());
    return result.stdout.toString();
  };
  const commit = (message: string) =>
    git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', message, '--allow-empty');
  git('init', '-q', '-b', 'main');
  commit('init');
  const state = () => [git('worktree', 'list'), git('branch')];

  /** As the server prepares a request, but with the worktrees kept out of the home folder. */
  const checkout: Prepare = async (input) => {
    const { directories, worktrees, undo } = await checkoutWorktrees([repo], join(root, 'trees'));
    return { input: { ...input, workspacePath: directories[0]! }, worktrees, undo };
  };
  const weekly = { title: '更新', prompt: 'やる', agentId: 'agent-demo', time: '09:00' };

  const setup = async (prepare: Prepare = checkout) => {
    const office = setupScheduler(at(1, 8), openOfficeDb(), prepare);
    const project = await office.db.createProject({
      name: 'リポジトリ',
      directories: [repo],
      useWorktree: true,
    });
    const addWeekly = (title = weekly.title) => {
      const { id } = office.db.createSchedule({
        ...weekly,
        title,
        weekdays: [2, 3],
        projectId: project.id,
      });
      office.db.sql.run('UPDATE schedules SET updatedAt = ?', [at(1, 8).toISOString()]);
      return id;
    };
    const close = async () => {
      await office.scheduler.close();
      office.db.close();
    };
    return { ...office, project, addWeekly, close };
  };

  test('each time starts a new worktree from the commit of that moment', async () => {
    const office = await setup();
    try {
      const before = state();
      const id = office.addWeekly();
      expect(state()).toEqual(before);
      const heads: string[] = [];
      for (const day of [1, 2]) {
        commit(`day ${day}`);
        heads.push(git('rev-parse', 'HEAD').trim());
        office.setClock(at(day, 9));
        expect(await office.scheduler.tick()).toBe(1);
      }
      const trees = office.sent.map((task) => office.db.getWorktrees(task.id));
      expect(trees.map(([tree]) => tree?.base)).toEqual(heads);
      expect(new Set(trees.map(([tree]) => tree?.target)).size).toBe(2);
      expect(office.sent.map(({ workspacePath }) => workspacePath)).toEqual(
        trees.map(([tree]) => tree!.target),
      );
      expect(office.sent[0]!.projectId).toBe(office.project.id);
      expect(office.db.requireSchedule(id)).toMatchObject({ lastError: null });
    } finally {
      await office.close();
    }
  });

  test('requests due together are all sent, one checkout at a time', async () => {
    let running = 0;
    let most = 0;
    const office = await setup(async (input) => {
      most = Math.max(most, ++running);
      try {
        return await checkout(input);
      } finally {
        running--;
      }
    });
    try {
      for (const title of ['a', 'b', 'c']) office.addWeekly(title);
      office.setClock(at(1, 9));
      expect(await office.scheduler.tick()).toBe(3);
      expect(office.sent.map(({ title }) => title)).toEqual(['a', 'b', 'c']);
      expect(most).toBe(1);
    } finally {
      await office.close();
    }
  });

  test('a slow checkout holds up no other request and is never started twice', async () => {
    const gate = Promise.withResolvers<void>();
    const office = await setup(async (input) => {
      if (input.projectId) await gate.promise;
      return asIs(input);
    });
    try {
      const id = office.addWeekly('遅い');
      office.db.createSchedule({ ...weekly, title: '速い', weekdays: [2] });
      office.db.sql.run('UPDATE schedules SET updatedAt = ?', [at(1, 8).toISOString()]);
      office.setClock(at(1, 9));
      const first = office.scheduler.tick();
      expect(await office.scheduler.tick()).toBe(0);
      await Bun.sleep(0);
      expect(office.sent.map(({ title }) => title)).toEqual(['速い']);
      await expect(office.scheduler.runNow(id)).rejects.toThrow('送信中');
      // Past the grace period it is still on its way, not missed.
      office.setClock(at(1, 9, 30));
      expect(await office.scheduler.tick()).toBe(0);
      gate.resolve();
      expect(await first).toBe(2);
      expect(await office.scheduler.tick()).toBe(0);
      expect(office.sent.map(({ title }) => title)).toEqual(['速い', '遅い']);
      expect(office.db.requireSchedule(id).missedAt).toBeNull();
    } finally {
      gate.resolve();
      await office.close();
    }
  });

  test('a deleted project or a failed checkout is recorded once and stops nothing else', async () => {
    const office = await setup();
    const failing = setupScheduler(at(1, 9), office.db, async (input) => {
      if (input.title === '衝突') throw new OfficeError(409, 'worktree を作れませんでした');
      return withProject(input, office.db);
    });
    try {
      const gone = office.addWeekly('削除');
      const clash = office.addWeekly('衝突');
      const { id: reserved } = office.db.createReservation({
        ...weekly,
        title: '予約',
        projectId: office.project.id,
        runAt: at(1, 9).toISOString(),
      });
      office.db.createSchedule({ ...weekly, title: '通常', weekdays: [2] });
      office.db.sql.run('UPDATE schedules SET updatedAt = ?', [at(1, 8).toISOString()]);
      office.db.deleteProject(office.project.id);
      const before = state();

      expect(await failing.scheduler.tick()).toBe(4);
      const at9 = at(1, 9).toISOString();
      const record = { lastRunAt: at9, lastScheduledAt: at9, lastTaskId: null };
      const missing = { ...record, lastError: 'プロジェクトが見つかりません' };
      expect(office.db.requireSchedule(gone)).toMatchObject(missing);
      expect(office.db.requireSchedule(reserved)).toMatchObject(missing);
      expect(office.db.requireSchedule(clash)).toMatchObject({
        ...record,
        lastError: 'worktree を作れませんでした',
      });
      failing.setClock(at(1, 9, 1));
      expect(await failing.scheduler.tick()).toBe(0);
      // The reservation waits for the user, and sending it by hand gives the same reason.
      await expect(failing.scheduler.runNow(reserved)).rejects.toThrow('プロジェクトが見つかり');
      expect(failing.sent.map(({ title }) => title)).toEqual(['通常']);
      expect(state()).toEqual(before);

      // Turning it off, or giving it another project, still works.
      expect(office.db.updateSchedule(gone, { enabled: false }).projectId).toBe(office.project.id);
      expect(office.db.updateSchedule(gone, { projectId: null }).projectId).toBeNull();
    } finally {
      await failing.scheduler.close();
      await office.close();
    }
  });

  test('a failure while queuing takes the worktree back', async () => {
    const office = await setup();
    try {
      const before = state();
      const id = office.addWeekly();
      const scheduler = createScheduler({
        db: office.db,
        enqueue: () => {
          throw new Error('disk full');
        },
        prepare: checkout,
        changed: () => {},
        now: () => at(1, 9),
      });
      await scheduler.tick();
      expect(state()).toEqual(before);
      expect(office.db.requireSchedule(id).lastError).toBe('バックエンドでエラーが発生しました');
    } finally {
      await office.close();
    }
  });

  test('cancelling, stopping or closing during the checkout sends nothing and leaves nothing', async () => {
    let meanwhile = () => {};
    const made: string[] = [];
    const office = await setup(async (input) => {
      const prepared = await checkout(input);
      made.push(prepared.worktrees[0]!.target);
      meanwhile();
      return prepared;
    });
    try {
      const before = state();
      const id = office.addWeekly();
      const { id: reserved } = office.db.createReservation({
        ...weekly,
        projectId: office.project.id,
        runAt: at(1, 12).toISOString(),
      });
      office.setClock(at(1, 9));

      meanwhile = () => office.db.updateSchedule(id, { enabled: false });
      await office.scheduler.tick();
      // The user's own doing is not a failure to report.
      expect(office.db.requireSchedule(id)).toMatchObject({ enabled: false, lastError: null });

      meanwhile = () => office.db.deleteSchedule(reserved);
      await expect(office.scheduler.runNow(reserved)).rejects.toThrow('取り消し');

      // Nor is what was there before an edit sent, even by hand.
      meanwhile = () => office.db.updateSchedule(id, { enabled: true, prompt: '新しい内容' });
      await expect(office.scheduler.runNow(id)).rejects.toThrow('変更されたため');

      office.db.sql.run('UPDATE schedules SET updatedAt = ?', [at(1, 8).toISOString()]);
      const started = Promise.withResolvers<void>();
      meanwhile = started.resolve;
      const sending = office.scheduler.tick();
      await started.promise;
      await office.scheduler.close();
      await sending;
      // Left as it was, so that the next start may still send it.
      expect(office.db.requireSchedule(id)).toMatchObject({ lastRunAt: null, lastError: null });

      expect(made).toHaveLength(4);
      expect(made.filter(existsSync)).toEqual([]);
      expect(state()).toEqual(before);
      expect(office.sent).toEqual([]);
    } finally {
      await office.close();
    }
  });

  test('is saved, changed and sent over HTTP; a deleted project shows its reason', async () => {
    const plain = join(root, 'plain');
    mkdirSync(plain);
    const office = createOfficeServer({
      port: 0,
      token: 't',
      demoStepMs: 5,
      observer: { readProcesses: async () => '' },
      schedules: { intervalMs: 0 },
    });
    const api = async (path: string, method = 'GET', data?: unknown) => {
      const response = await fetch(office.baseUrl + '/api' + path, {
        method,
        headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      });
      return { status: response.status, body: await response.json() };
    };
    try {
      const projectId: string = (
        await api('/projects', 'POST', { name: '資料', directories: [plain] })
      ).body.project.id;
      const input = { ...weekly, weekdays: [5] };
      const once = { ...weekly, runAt: new Date(Date.now() + 60_000).toISOString() };
      const { time: _time, ...reservationInput } = once;
      for (const body of [input, reservationInput]) {
        expect((await api('/schedules', 'POST', { ...body, projectId: 'gone' })).status).toBe(404);
      }
      const reserved = await api('/schedules', 'POST', { ...reservationInput, projectId });
      expect(reserved.body.schedule).toMatchObject({ projectId, lastError: null });
      const sent = await api(`/schedules/${reserved.body.schedule.id}/run`, 'POST');
      expect(sent.status).toBe(201);
      expect(sent.body.task).toMatchObject({ projectId, workspacePath: plain });

      // A folder that is gone keeps the reservation, although this project makes no worktrees.
      const kept = (await api('/schedules', 'POST', { ...reservationInput, projectId })).body;
      rmSync(plain, { recursive: true });
      expect((await api(`/schedules/${kept.schedule.id}/run`, 'POST')).status).toBe(400);
      expect(((await api('/snapshot')).body as OfficeSnapshot).schedules).toMatchObject([
        { id: kept.schedule.id, lastError: expect.stringContaining('フォルダが見つかりません') },
      ]);
      await api(`/schedules/${kept.schedule.id}`, 'DELETE');

      const { id } = (await api('/schedules', 'POST', input)).body.schedule;
      const changed = await api(`/schedules/${id}`, 'PATCH', { projectId });
      expect(changed.body.schedule.projectId).toBe(projectId);
      await api(`/projects/${projectId}`, 'DELETE');
      const failed = await api(`/schedules/${id}/run`, 'POST');
      expect(failed).toEqual({ status: 404, body: { error: 'プロジェクトが見つかりません' } });
      const snapshot: OfficeSnapshot = (await api('/snapshot')).body;
      expect(snapshot.schedules).toMatchObject([
        { id, projectId, lastError: 'プロジェクトが見つかりません' },
      ]);
      expect(snapshot.tasks).toHaveLength(1);
    } finally {
      await office.close();
    }
  });

  test('a database from before projects keeps its schedules, which run as they did', async () => {
    const path = join(root, 'old.sqlite');
    const old = openOfficeDb(path);
    const { id } = old.createSchedule({ ...weekly, weekdays: [2] });
    const kept = old.createReservation({ ...reservation, runAt: at(1, 10).toISOString() });
    old.sql.exec('ALTER TABLE schedules DROP COLUMN projectId');
    old.sql.exec('ALTER TABLE schedules DROP COLUMN lastError');
    old.sql.run('UPDATE schedules SET updatedAt = ?', [at(1, 8).toISOString()]);
    old.close();

    const office = setupScheduler(at(1, 8), openOfficeDb(path));
    try {
      expect(office.db.requireSchedule(id)).toMatchObject({
        ...weekly,
        weekdays: [2],
        projectId: null,
        lastError: null,
      });
      expect(office.db.requireSchedule(kept.id).settings).toEqual({ model: 'test-model' });
      office.setClock(at(1, 9));
      expect(await office.scheduler.tick()).toBe(1);
      office.setClock(at(1, 10));
      expect(await office.scheduler.tick()).toBe(1);
      expect(office.sent.map(({ projectId }) => projectId ?? null)).toEqual([null, null]);
    } finally {
      await office.scheduler.close();
      office.db.close();
    }
  });
});
