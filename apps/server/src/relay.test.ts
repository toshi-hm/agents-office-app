import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeRelayPrompt, shouldStartRelay, type Task } from '@agents-office-app/domain';
import { openOfficeDb, type OfficeDb } from './db.ts';
import { retryTask } from './http/routes/retry-task.ts';
import { createRunner } from './runner.ts';

const waitUntil = async (predicate: () => boolean) => {
  for (let attempt = 0; attempt < 400; attempt++) {
    if (predicate()) return;
    await Bun.sleep(5);
  }
  throw new Error('Timed out');
};

const finished = (db: OfficeDb) => () =>
  db.snapshot().tasks.every((task) => task.completedAt !== null);

test('starts only after a success, and only once', () => {
  const relay = { steps: [{ agentId: 'b', prompt: '書く' }], nextTaskId: null };
  expect(shouldStartRelay({ status: 'succeeded', relay })).toBe(true);
  expect(shouldStartRelay({ status: 'failed', relay })).toBe(false);
  expect(shouldStartRelay({ status: 'cancelled', relay })).toBe(false);
  expect(shouldStartRelay({ status: 'succeeded', relay: { ...relay, nextTaskId: 'x' } })).toBe(
    false,
  );
  expect(shouldStartRelay({ status: 'succeeded', relay: null })).toBe(false);
});

test('passes the previous result after the next request', () => {
  expect(composeRelayPrompt(' 書いてください ', '調べた結果')).toBe(
    '書いてください\n\n## 前の仕事の結果\n調べた結果',
  );
  expect(composeRelayPrompt('書く', '  ')).toContain('（結果の本文はありません）');
  expect(composeRelayPrompt('書く', 'x'.repeat(30_000)).length).toBeLessThan(21_000);
});

test('hands a success on with its result, once, and keeps going step by step', async () => {
  const db = openOfficeDb();
  const runner = createRunner(
    db,
    () => {},
    () => {},
    0,
  );
  try {
    const [first] = runner.enqueue([
      {
        agentId: 'agent-demo',
        title: '調べる',
        prompt: '調べてください',
        relay: [
          { agentId: 'agent-demo', prompt: '書いてください' },
          { agentId: 'agent-demo', prompt: 'レビューしてください' },
        ],
      },
    ]);
    await waitUntil(() => db.snapshot().tasks.length === 3 && finished(db)());
    const tasks = db.snapshot().tasks;
    const second = tasks.find((task) => task.relayFromTaskId === first!.id)!;
    const third = tasks.find((task) => task.relayFromTaskId === second.id)!;
    expect(second.prompt).toBe(
      '書いてください\n\n## 前の仕事の結果\n調べるのデモ作業が完了しました。',
    );
    expect(second.relay?.steps).toEqual([
      { agentId: 'agent-demo', prompt: 'レビューしてください' },
    ]);
    expect(third.prompt.startsWith('レビューしてください')).toBe(true);
    expect(third.relay).toBeUndefined();

    // A second notice of the same success makes nothing new.
    expect(db.startRelay(db.requireTask(first!.id))).toBeNull();
    expect(db.snapshot().tasks).toHaveLength(3);
  } finally {
    await runner.close();
    db.close();
  }
});

test('makes nothing after a stop', async () => {
  const db = openOfficeDb();
  const runner = createRunner(
    db,
    () => {},
    () => {},
    60_000,
  );
  try {
    const [task] = runner.enqueue([
      {
        agentId: 'agent-demo',
        title: '調べる',
        prompt: '調べてください',
        relay: [{ agentId: 'agent-demo', prompt: '書いてください' }],
      },
    ]);
    await runner.stop(task!.id);
    await waitUntil(finished(db));
    const [only] = db.snapshot().tasks;
    expect(only?.status).toBe('cancelled');
    expect(only?.relay?.nextTaskId).toBeNull();
    expect(db.startRelay(db.requireTask(task!.id))).toBeNull();
    expect(db.snapshot().tasks).toHaveLength(1);
  } finally {
    await runner.close();
    db.close();
  }
});

test('makes nothing after a failure', () => {
  const db = openOfficeDb();
  try {
    const task = db.createTask({
      agentId: 'agent-demo',
      title: '調べる',
      prompt: '調べてください',
      relay: [{ agentId: 'agent-demo', prompt: '書いてください' }],
    });
    const failed = db.finishTask(task.id, 'failed', 'だめでした');
    expect(db.startRelay(failed)).toBeNull();
    expect(db.snapshot().tasks).toHaveLength(1);
  } finally {
    db.close();
  }
});

test('keeps the lined-up request across a restart', () => {
  const directory = mkdtempSync(join(tmpdir(), 'agents-office-relay-'));
  const path = join(directory, 'office.db');
  try {
    const db = openOfficeDb(path);
    const task = db.createTask({
      agentId: 'agent-demo',
      title: '調べる',
      prompt: '調べてください',
      relay: [{ agentId: 'agent-dev-claude', prompt: '書いてください' }],
    });
    db.close();
    const reopened = openOfficeDb(path);
    expect(reopened.snapshot().tasks[0]?.relay).toEqual({
      steps: [{ agentId: 'agent-dev-claude', prompt: '書いてください' }],
      nextTaskId: null,
    });
    const next = reopened.startRelay(reopened.finishTask(task.id, 'succeeded', '結果'))!;
    expect(next.agentId).toBe('agent-dev-claude');
    expect(next.prompt).toContain('結果');
    reopened.close();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('refuses a relay to someone who does not exist', () => {
  const db = openOfficeDb();
  try {
    expect(() =>
      db.createTask({
        agentId: 'agent-demo',
        title: 'x',
        prompt: 'x',
        relay: [{ agentId: 'nobody', prompt: 'y' }],
      }),
    ).toThrow('Agent not found');
  } finally {
    db.close();
  }
});

test('a retry of a failed request keeps what was lined up after it', async () => {
  const db = openOfficeDb();
  const runner = createRunner(
    db,
    () => {},
    () => {},
    60_000,
  );
  try {
    const task = db.createTask({
      agentId: 'agent-demo',
      title: '調べる',
      prompt: '調べてください',
      relay: [{ agentId: 'agent-demo', prompt: '書いてください' }],
    });
    db.finishTask(task.id, 'failed', 'だめでした');
    const response = retryTask(task.id, (value, status) => Response.json(value, { status }), {
      db,
      runner,
    });
    const { task: retried } = (await response.json()) as { task: Task };
    expect(db.getRelay(retried.id)?.steps).toEqual([
      { agentId: 'agent-demo', prompt: '書いてください' },
    ]);
  } finally {
    await runner.close();
    db.close();
  }
});

test('keeps the shared worktree in use until the next request finishes', () => {
  const db = openOfficeDb();
  try {
    const tree = { top: '/repo', target: '/work', branch: 'topic', original: 'main', base: 'abc' };
    const first = db.createTask({
      agentId: 'agent-demo',
      title: '実装',
      prompt: '実装してください',
      projectId: 'project',
      workspacePath: tree.target,
      relay: [{ agentId: 'agent-demo', prompt: '確認してください' }],
    });
    db.saveWorktrees(first.id, [tree]);
    const next = db.startRelay(db.finishTask(first.id, 'succeeded', '結果'))!;
    expect(next.workspacePath).toBe(tree.target);
    expect(db.getWorktrees(next.id)).toEqual([tree]);
    expect(db.worktreesInUse(tree.target)).toBe(true);
    db.finishTask(next.id, 'succeeded', '確認済み');
    expect(db.worktreesInUse(tree.target)).toBe(false);
  } finally {
    db.close();
  }
});
