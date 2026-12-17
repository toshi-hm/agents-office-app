import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openOfficeDb } from './db.ts';

type Db = ReturnType<typeof openOfficeDb>;

const runOnce = (db: Db, taskId: string, status: 'succeeded' | 'failed' | 'cancelled') => {
  const execution = db.beginExecution(crypto.randomUUID(), db.requireTask(taskId), 1);
  return db.finishExecution(execution, status, status === 'failed' ? 'boom' : 'done', 0).task;
};

test('records every ending, so reopening a request keeps the earlier success', () => {
  const db = openOfficeDb();
  try {
    const task = db.createTask({ title: '調査', prompt: '調べる', agentId: 'agent-demo' });
    const first = runOnce(db, task.id, 'succeeded');
    const firstExec = db.snapshot().executions.find((run) => run.taskId === task.id);
    const firstCompletion = db.snapshot().taskCompletions?.[0];
    expect(firstCompletion).toMatchObject({
      taskId: task.id,
      agentId: 'agent-demo',
      status: 'succeeded',
      completedAt: first.completedAt,
    });
    expect(firstExec?.finishedAt).toBe(firstCompletion?.completedAt);

    db.addTaskInstruction(task.id, 'もう少し詳しく');
    const reopenedSnap = db.snapshot();
    expect(reopenedSnap.agentWork?.['agent-demo']?.succeeded).toBe(1);
    expect(reopenedSnap.taskCompletions).toEqual([firstCompletion!]);

    const second = runOnce(db, task.id, 'succeeded');
    const other = db.createTask({ title: '別件', prompt: 'やる', agentId: 'agent-demo' });
    const third = runOnce(db, other.id, 'failed');
    const snap = db.snapshot();
    const work = snap.agentWork?.['agent-demo'];
    expect(work).toBeDefined();
    if (!work) return;
    expect([work.succeeded, work.failed, work.cancelled]).toEqual([2, 1, 0]);
    expect(work.recentCompletions).toHaveLength(2);
    expect(work.lastCompletedAt).toBe(work.recentCompletions.at(-1)!);
    expect(snap.agentWork?.['agent-president']).toBeUndefined();
    expect(
      snap.taskCompletions?.map(({ taskId, status, completedAt }) => ({
        taskId,
        status,
        completedAt,
      })),
    ).toEqual([
      { taskId: task.id, status: 'succeeded', completedAt: first.completedAt! },
      { taskId: task.id, status: 'succeeded', completedAt: second.completedAt! },
      { taskId: other.id, status: 'failed', completedAt: third.completedAt! },
    ]);
    for (const completion of snap.taskCompletions ?? []) {
      expect(
        snap.executions.some(
          (run) => run.taskId === completion.taskId && run.finishedAt === completion.completedAt,
        ),
      ).toBe(true);
    }
  } finally {
    db.close();
  }
});

test('an ending that a mid-run instruction supersedes is taken back', () => {
  const db = openOfficeDb();
  try {
    const task = db.createTask({ title: '調査', prompt: '調べる', agentId: 'agent-demo' });
    runOnce(db, task.id, 'succeeded');
    db.retractCompletion(task.id);
    const snap = db.snapshot();
    expect(snap.agentWork?.['agent-demo']).toBeUndefined();
    expect(snap.taskCompletions).toEqual([]);
  } finally {
    db.close();
  }
});

test('requests finished before the record existed are counted once on upgrade', () => {
  const directory = mkdtempSync(join(tmpdir(), 'agents-office-work-'));
  const path = join(directory, 'office.sqlite');
  try {
    const db = openOfficeDb(path);
    const task = db.createTask({ title: '調査', prompt: '調べる', agentId: 'agent-demo' });
    const done = runOnce(db, task.id, 'succeeded');
    const stopped = db.createTask({ title: '中止', prompt: 'やめる', agentId: 'agent-demo' });
    const cancelledAt = new Date(Date.parse(done.completedAt!) + 1000).toISOString();
    const cancelled = db.finishTask(stopped.id, 'cancelled', null, cancelledAt);
    db.sql.exec('DROP TABLE task_completions');
    db.close();
    for (let open = 0; open < 2; open++) {
      const reopened = openOfficeDb(path);
      try {
        const snap = reopened.snapshot();
        const work = snap.agentWork?.['agent-demo'];
        expect(work).toBeDefined();
        if (!work) return;
        expect([work.succeeded, work.cancelled]).toEqual([1, 1]);
        expect(
          snap.taskCompletions?.map(({ taskId, status, completedAt }) => ({
            taskId,
            status,
            completedAt,
          })),
        ).toEqual([
          { taskId: task.id, status: 'succeeded', completedAt: done.completedAt! },
          { taskId: stopped.id, status: 'cancelled', completedAt: cancelled.completedAt! },
        ]);
      } finally {
        reopened.close();
      }
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
