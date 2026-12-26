import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'bun:test';
import { isMissedRunOpen } from '@agents-office-app/domain';
import type { OfficeSnapshot, Task, TaskSchedule } from '@agents-office-app/domain';
import { openOfficeDb } from './db.ts';
import { createScheduler } from './scheduler/create-scheduler.ts';
import { createOfficeServer } from './server.ts';

// Tuesday 1 December 2026, local time.
const at = (day: number, hours: number, minutes = 0) => new Date(2026, 11, day, hours, minutes);

const setupScheduler = (start: Date, db = openOfficeDb()) => {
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

test('sends the request once when its time comes, and again on the next chosen day', () => {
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

    expect(office.scheduler.tick()).toBe(0);
    office.setClock(at(1, 9, 0));
    expect(office.scheduler.tick()).toBe(1);
    expect(office.scheduler.tick()).toBe(0);
    office.setClock(at(1, 9, 10));
    expect(office.scheduler.tick()).toBe(0);
    office.setClock(at(2, 9, 1));
    expect(office.scheduler.tick()).toBe(1);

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

test('sending by hand before the check does not skip the time it came for', () => {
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
    office.scheduler.runNow(schedule.id);
    expect(office.db.requireSchedule(schedule.id).lastScheduledAt).toBeNull();
    expect(office.scheduler.tick()).toBe(1);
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

test('the task and the record of its run are saved together', () => {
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
      changed: () => {},
      now: () => at(1, 9, 1),
    });
    scheduler.tick();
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
      requireAgent: () => {
        throw new Error('unused');
      },
      getBudgetBlockReason: () => null,
    },
    enqueue: () => [],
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

test('a schedule whose agent has left records the miss and keeps the others going', () => {
  const office = setupScheduler(at(1, 8));
  try {
    const timing = { time: '09:00', weekdays: [2] as const, prompt: 'やる' };
    const gone = office.db.createSchedule({ ...timing, title: '退職者', agentId: 'agent-dev-agy' });
    const kept = office.db.createSchedule({ ...timing, title: '在籍者', agentId: 'agent-demo' });
    office.db.sql.run('UPDATE schedules SET updatedAt = ?', [at(1, 8).toISOString()]);
    office.db.deleteAgent('agent-dev-agy');
    office.setClock(at(1, 9, 2));
    expect(office.scheduler.tick()).toBe(2);
    expect(office.sent.map(({ title }) => title)).toEqual(['在籍者']);
    expect(office.db.requireSchedule(gone.id)).toMatchObject({
      lastRunAt: at(1, 9, 2).toISOString(),
      lastTaskId: null,
    });
    expect(office.db.requireSchedule(kept.id).lastTaskId).toBe(office.sent[0]!.id);
    expect(office.scheduler.tick()).toBe(0);
  } finally {
    office.scheduler.close();
    office.db.close();
  }
});

test('a weekly run skipped while asleep is recorded once and settled by sending it (#192)', () => {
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
    expect(office.scheduler.tick()).toBe(0);
    expect(office.sent).toHaveLength(0);
    const missed = office.db.requireSchedule(id);
    expect(missed.missedAt).toBe(at(1, 9).toISOString());
    expect(missed.missedNoticedAt).toBe(at(1, 12).toISOString());
    expect(isMissedRunOpen(missed)).toBe(true);
    office.setClock(at(1, 12, 1));
    office.scheduler.tick();
    expect(office.changes()).toBe(1);

    office.scheduler.runNow(id);
    office.scheduler.tick();
    expect(isMissedRunOpen(office.db.requireSchedule(id))).toBe(false);
    // The next day still runs on time.
    office.setClock(at(2, 9));
    expect(office.scheduler.tick()).toBe(1);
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

test('only outstanding reservations run at the specified time', () => {
  const office = setupScheduler(at(1, 8));
  try {
    const prompt = '確認する\n\n添付ファイル:\n- /work/report.md';
    const relay = [{ agentId: 'agent-dev-agy', prompt: '要約する' }];
    const due = office.db.createReservation({ ...reservation, prompt, relay });
    const early = office.db.createReservation(reservation);
    const cancelled = office.db.createReservation(reservation);
    office.db.deleteSchedule(cancelled.id);
    office.scheduler.runNow(early.id);
    expect(office.scheduler.tick()).toBe(0);
    office.setClock(at(1, 9));
    expect(office.scheduler.tick()).toBe(1);
    expect(office.scheduler.tick()).toBe(0);
    expect(() => office.scheduler.runNow(due.id)).toThrow();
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

test('a reservation missed while closed survives restart and waits for an explicit send', () => {
  const dir = mkdtempSync(join(tmpdir(), 'office-reservation-'));
  const path = join(dir, 'office.sqlite');
  try {
    const db = openOfficeDb(path);
    const { id } = db.createReservation(reservation);
    db.close();
    const office = setupScheduler(at(1, 9, 1), openOfficeDb(path));
    try {
      expect(office.scheduler.tick()).toBe(0);
      expect(office.db.requireSchedule(id).lastScheduledAt).toBe(at(1, 9, 1).toISOString());
      expect(office.scheduler.tick()).toBe(0);
      expect(office.sent).toHaveLength(0);
      office.scheduler.runNow(id);
      expect(office.sent).toHaveLength(1);
      expect(office.scheduler.tick()).toBe(0);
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

test('a reservation whose relay agent has left is still sent without that step (#155)', () => {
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
    office.scheduler.runNow(byHand.id);
    office.setClock(at(1, 9));
    expect(office.scheduler.tick()).toBe(1);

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
