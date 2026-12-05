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
    runOnce(db, task.id, 'succeeded');
    db.addTaskInstruction(task.id, 'もう少し詳しく');
    expect(db.snapshot().agentWork?.['agent-demo']?.succeeded).toBe(1);
    runOnce(db, task.id, 'succeeded');
    const other = db.createTask({ title: '別件', prompt: 'やる', agentId: 'agent-demo' });
    runOnce(db, other.id, 'failed');
    const work = db.snapshot().agentWork?.['agent-demo'];
    expect(work).toBeDefined();
    if (!work) return;
    expect([work.succeeded, work.failed, work.cancelled]).toEqual([2, 1, 0]);
    expect(work.recentCompletions).toHaveLength(2);
    expect(work.lastCompletedAt).toBe(work.recentCompletions.at(-1)!);
    expect(db.snapshot().agentWork?.['agent-president']).toBeUndefined();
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
    expect(db.snapshot().agentWork?.['agent-demo']).toBeUndefined();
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
    runOnce(db, task.id, 'succeeded');
    const stopped = db.createTask({ title: '中止', prompt: 'やめる', agentId: 'agent-demo' });
    db.finishTask(stopped.id, 'cancelled', null);
    db.sql.exec('DROP TABLE task_completions');
    db.close();
    for (let open = 0; open < 2; open++) {
      const reopened = openOfficeDb(path);
      try {
        const work = reopened.snapshot().agentWork?.['agent-demo'];
        expect(work).toBeDefined();
        if (!work) return;
        expect([work.succeeded, work.cancelled]).toEqual([1, 1]);
      } finally {
        reopened.close();
      }
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
