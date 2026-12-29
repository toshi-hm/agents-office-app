import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composeRelayPrompt, shouldStartRelay, type Task } from '@agents-office-app/domain';
import { openOfficeDb, OfficeError, type OfficeDb } from './db.ts';
import { retryTask } from './http/routes/retry-task.ts';
import { createRunner } from './runner.ts';

const retry = async (db: OfficeDb, runner: ReturnType<typeof createRunner>, id: string) => {
  const response = retryTask(id, (value, status) => Response.json(value, { status }), {
    db,
    runner,
  });
  return ((await response.json()) as { task: Task }).task;
};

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
  expect(shouldStartRelay({ status: 'succeeded', relay: { ...relay, rejected: true } })).toBe(
    false,
  );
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
    // Simulate a database from before the refusal flag was added.
    db.sql.run('ALTER TABLE task_relays DROP COLUMN rejected');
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
    ).toThrow('社員が見つかりません');
  } finally {
    db.close();
  }
});

test('persists a rejected relay across restarts and resumes it only on a later success (#236)', () => {
  const directory = mkdtempSync(join(tmpdir(), 'agents-office-relay-rejected-'));
  const path = join(directory, 'office.db');
  let db = openOfficeDb(path);
  try {
    const task = db.createTask({
      agentId: 'agent-demo',
      title: '調査',
      prompt: '調べる',
      relay: [{ agentId: 'agent-demo', prompt: '書く' }],
    });
    db.setRelayRejected(task.id, true);
    db.finishTask(task.id, 'succeeded', '計画を却下しました');
    db.close();
    db = openOfficeDb(path);
    const snapshot = db.snapshot().tasks[0]!;
    expect(snapshot.relay).toEqual({
      steps: [{ agentId: 'agent-demo', prompt: '書く' }],
      nextTaskId: null,
      rejected: true,
    });
    expect(db.getRelay(task.id)).toEqual(snapshot.relay);
    expect(db.startRelay(snapshot)).toBeNull();
    db.addTaskInstruction(task.id, '別の方法で調べる');
    expect(db.startRelay(db.finishTask(task.id, 'succeeded', '新しい結果'))).toBeNull();
    db.setRelayRejected(task.id, false);
    const next = db.startRelay(db.requireTask(task.id))!;
    expect(next.prompt).toContain('新しい結果');
    db.setRelayRejected(task.id, true);
    expect(db.getRelay(task.id)?.rejected).toBeUndefined();
    expect(db.getRelay(task.id)?.nextTaskId).toBe(next.id);
    expect(db.snapshot().tasks).toHaveLength(2);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('a retry of a failed request moves the pending relay off the original task', async () => {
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
    const retried = await retry(db, runner, task.id);
    expect(db.getRelay(task.id)).toBeNull();
    expect(db.getRelay(retried.id)?.steps).toEqual([
      { agentId: 'agent-demo', prompt: '書いてください' },
    ]);
    const tasks = db.snapshot().tasks;
    expect(tasks.find((item) => item.id === task.id)?.relay).toBeUndefined();
    expect(tasks.find((item) => item.id === retried.id)?.relayFromTaskId).toBeUndefined();
  } finally {
    await runner.close();
    db.close();
  }
});

test('reopening a failed task after retrying it starts the relay only once (#111)', async () => {
  const db = openOfficeDb();
  const runner = createRunner(
    db,
    () => {},
    () => {},
    0,
  );
  try {
    const original = db.createTask({
      agentId: 'agent-demo',
      title: '調べる',
      prompt: '調べてください',
      relay: [{ agentId: 'agent-demo', prompt: '書いてください' }],
    });
    db.finishTask(original.id, 'failed', 'だめでした');
    const retried = await retry(db, runner, original.id);
    runner.instruct(original.id, 'やり直して');
    await waitUntil(
      () =>
        finished(db)() &&
        db.snapshot().tasks.find((task) => task.id === original.id)?.status === 'succeeded' &&
        db.snapshot().tasks.find((task) => task.id === retried.id)?.status === 'succeeded',
    );
    const tasks = db.snapshot().tasks;
    expect(tasks).toHaveLength(3);
    const relayed = tasks.filter((task) => task.relayFromTaskId);
    expect(relayed).toHaveLength(1);
    expect(relayed[0]?.relayFromTaskId).toBe(retried.id);
    expect(relayed[0]?.status).toBe('succeeded');
    expect(db.getRelay(original.id)).toBeNull();
    expect(db.getRelay(retried.id)?.nextTaskId).toBe(relayed[0]!.id);
  } finally {
    await runner.close();
    db.close();
  }
});

test('a second retry of the same failed task does not duplicate the relay', async () => {
  const db = openOfficeDb();
  const runner = createRunner(
    db,
    () => {},
    () => {},
    60_000,
  );
  try {
    const original = db.createTask({
      agentId: 'agent-demo',
      title: '調べる',
      prompt: '調べてください',
      relay: [{ agentId: 'agent-demo', prompt: '書いてください' }],
    });
    db.finishTask(original.id, 'failed', 'だめでした');
    const firstRetry = await retry(db, runner, original.id);
    const secondRetry = await retry(db, runner, original.id);
    expect(db.getRelay(original.id)).toBeNull();
    expect(db.getRelay(firstRetry.id)?.steps).toEqual([
      { agentId: 'agent-demo', prompt: '書いてください' },
    ]);
    expect(db.getRelay(secondRetry.id)).toBeNull();
  } finally {
    await runner.close();
    db.close();
  }
});

test('chained retries carry the pending relay forward to the newest attempt', async () => {
  const db = openOfficeDb();
  const runner = createRunner(
    db,
    () => {},
    () => {},
    60_000,
  );
  try {
    const first = db.createTask({
      agentId: 'agent-demo',
      title: '調べる',
      prompt: '調べてください',
      relay: [{ agentId: 'agent-demo', prompt: '書いてください' }],
    });
    db.finishTask(first.id, 'failed', 'だめでした');
    const second = await retry(db, runner, first.id);
    await runner.stop(second.id);
    await waitUntil(finished(db));
    const third = await retry(db, runner, second.id);
    expect(db.getRelay(first.id)).toBeNull();
    expect(db.getRelay(second.id)).toBeNull();
    expect(db.getRelay(third.id)?.steps).toEqual([
      { agentId: 'agent-demo', prompt: '書いてください' },
    ]);
  } finally {
    await runner.close();
    db.close();
  }
});

test('retrying a task whose relay already started keeps its history and gives the retry no relay', async () => {
  const db = openOfficeDb();
  const runner = createRunner(
    db,
    () => {},
    () => {},
    60_000,
  );
  try {
    const first = db.createTask({
      agentId: 'agent-demo',
      title: '調べる',
      prompt: '調べてください',
      relay: [{ agentId: 'agent-demo', prompt: '書いてください' }],
    });
    const next = db.startRelay(db.finishTask(first.id, 'succeeded', '結果'))!;
    db.finishTask(next.id, 'succeeded', '完了');
    db.addTaskInstruction(first.id, 'もう一度確認して');
    db.finishTask(first.id, 'failed', '失敗');
    const retried = await retry(db, runner, first.id);
    expect(db.getRelay(first.id)?.nextTaskId).toBe(next.id);
    expect(db.getRelay(retried.id)).toBeNull();
  } finally {
    await runner.close();
    db.close();
  }
});

test('retrying skips relay steps whose agent was deleted and keeps the rest (#135)', async () => {
  const db = openOfficeDb();
  const runner = createRunner(
    db,
    () => {},
    () => {},
    60_000,
  );
  try {
    const target = db.createAgent({
      displayName: '離脱した社員',
      role: 'employee',
      provider: 'demo',
      teamId: 'team-dev',
    });
    const original = db.createTask({
      agentId: 'agent-demo',
      title: '調べる',
      prompt: '調べてください',
      relay: [
        { agentId: target.id, prompt: '書いてください' },
        { agentId: 'agent-demo', prompt: '見直してください' },
      ],
    });
    db.finishTask(original.id, 'failed', 'だめでした');
    db.deleteAgent(target.id);
    const response = retryTask(original.id, (value, status) => Response.json(value, { status }), {
      db,
      runner,
    });
    expect(response.status).toBe(201);
    const { task: retried } = (await response.json()) as { task: Task };
    expect(db.getRelay(original.id)).toBeNull();
    expect(db.getRelay(retried.id)).toEqual({
      steps: [{ agentId: 'agent-demo', prompt: '見直してください' }],
      nextTaskId: null,
    });
  } finally {
    await runner.close();
    db.close();
  }
});

test.each([1, 2])(
  'starting skips %i departed leading agents and preserves the rest (#156)',
  (count) => {
    const db = openOfficeDb();
    try {
      const departed = Array.from({ length: count }, () =>
        db.createAgent({
          displayName: '離脱した社員',
          role: 'employee',
          provider: 'demo',
          teamId: 'team-dev',
        }),
      );
      const original = db.createTask({
        agentId: 'agent-demo',
        title: '調べる',
        prompt: '調べてください',
        relay: [
          ...departed.map((agent) => ({ agentId: agent.id, prompt: '省く工程' })),
          { agentId: 'agent-demo', prompt: '書いてください' },
          { agentId: 'agent-demo', prompt: '見直してください' },
        ],
      });
      for (const agent of departed) db.deleteAgent(agent.id);
      const finished = db.finishTask(original.id, 'succeeded', '調べました');
      const next = db.startRelay(finished)!;
      expect(next.agentId).toBe('agent-demo');
      expect(next.prompt).toBe('書いてください\n\n## 前の仕事の結果\n調べました');
      expect(db.snapshot().tasks.find((task) => task.id === next.id)?.relayFromTaskId).toBe(
        original.id,
      );
      expect(db.getRelay(original.id)?.nextTaskId).toBe(next.id);
      expect(db.getRelay(next.id)?.steps).toEqual([
        { agentId: 'agent-demo', prompt: '見直してください' },
      ]);
      expect(db.startRelay(finished)).toBeNull();
      const last = db.startRelay(db.finishTask(next.id, 'succeeded', '書きました'))!;
      expect(last.prompt).toBe('見直してください\n\n## 前の仕事の結果\n書きました');
      expect(db.snapshot().tasks).toHaveLength(3);
    } finally {
      db.close();
    }
  },
);

test('starting drops a relay with no surviving agents and keeps the original success (#156)', () => {
  const db = openOfficeDb();
  try {
    const departed = db.createAgent({
      displayName: '離脱した社員',
      role: 'employee',
      provider: 'demo',
      teamId: 'team-dev',
    });
    const original = db.createTask({
      agentId: 'agent-demo',
      title: '調べる',
      prompt: '調べてください',
      relay: [{ agentId: departed.id, prompt: '書いてください' }],
    });
    db.deleteAgent(departed.id);
    const finished = db.finishTask(original.id, 'succeeded', '調べました');
    expect(db.startRelay(finished)).toBeNull();
    expect(db.getRelay(original.id)).toBeNull();
    expect(db.requireTask(original.id).status).toBe('succeeded');
    expect(db.startRelay(finished)).toBeNull();
    expect(db.snapshot().tasks).toHaveLength(1);
  } finally {
    db.close();
  }
});

test('starting the next step skips later steps whose agent was deleted (#148)', () => {
  const db = openOfficeDb();
  try {
    const writer = db.createAgent({
      displayName: '書く社員',
      role: 'employee',
      provider: 'demo',
      teamId: 'team-dev',
    });
    const reviewer = db.createAgent({
      displayName: '退職した社員',
      role: 'employee',
      provider: 'demo',
      teamId: 'team-dev',
    });
    const original = db.createTask({
      agentId: 'agent-demo',
      title: '調べる',
      prompt: '調べてください',
      relay: [
        { agentId: writer.id, prompt: '書いてください' },
        { agentId: reviewer.id, prompt: 'レビューしてください' },
        { agentId: 'agent-demo', prompt: '見直してください' },
      ],
    });
    db.deleteAgent(reviewer.id);
    const finished = db.finishTask(original.id, 'succeeded', '調べました');

    const next = db.startRelay(finished!);
    expect(next?.agentId).toBe(writer.id);
    expect(db.getRelay(original.id)?.nextTaskId).toBe(next!.id);
    expect(db.getRelay(next!.id)).toEqual({
      steps: [{ agentId: 'agent-demo', prompt: '見直してください' }],
      nextTaskId: null,
    });
  } finally {
    db.close();
  }
});

test('starting the next step leaves no relay when every later agent was deleted (#148)', () => {
  const db = openOfficeDb();
  try {
    const reviewer = db.createAgent({
      displayName: '退職した社員',
      role: 'employee',
      provider: 'demo',
      teamId: 'team-dev',
    });
    const original = db.createTask({
      agentId: 'agent-demo',
      title: '調べる',
      prompt: '調べてください',
      relay: [
        { agentId: 'agent-demo', prompt: '書いてください' },
        { agentId: reviewer.id, prompt: 'レビューしてください' },
      ],
    });
    db.deleteAgent(reviewer.id);
    const finished = db.finishTask(original.id, 'succeeded', '調べました');

    const next = db.startRelay(finished!);
    expect(next?.agentId).toBe('agent-demo');
    expect(db.getRelay(next!.id)).toBeNull();
  } finally {
    db.close();
  }
});

test('retrying drops the relay when every step agent was deleted (#135)', async () => {
  const db = openOfficeDb();
  const runner = createRunner(
    db,
    () => {},
    () => {},
    60_000,
  );
  try {
    const target = db.createAgent({
      displayName: '離脱した社員',
      role: 'employee',
      provider: 'demo',
      teamId: 'team-dev',
    });
    const original = db.createTask({
      agentId: 'agent-demo',
      title: '調べる',
      prompt: '調べてください',
      relay: [{ agentId: target.id, prompt: '書いてください' }],
    });
    db.finishTask(original.id, 'failed', 'だめでした');
    db.deleteAgent(target.id);
    const response = retryTask(original.id, (value, status) => Response.json(value, { status }), {
      db,
      runner,
    });
    expect(response.status).toBe(201);
    const { task: retried } = (await response.json()) as { task: Task };
    expect(db.getRelay(original.id)).toBeNull();
    expect(db.getRelay(retried.id)).toBeNull();
  } finally {
    await runner.close();
    db.close();
  }
});

test('reopening a failed task without retrying still triggers its relay on success', async () => {
  const db = openOfficeDb();
  const runner = createRunner(
    db,
    () => {},
    () => {},
    0,
  );
  try {
    const original = db.createTask({
      agentId: 'agent-demo',
      title: '調べる',
      prompt: '調べてください',
      relay: [{ agentId: 'agent-demo', prompt: '書いてください' }],
    });
    db.finishTask(original.id, 'failed', 'だめでした');
    runner.instruct(original.id, 'やり直して');
    await waitUntil(() => db.snapshot().tasks.length === 2 && finished(db)());
    const tasks = db.snapshot().tasks;
    const relayed = tasks.find((task) => task.relayFromTaskId === original.id);
    expect(relayed?.status).toBe('succeeded');
    expect(db.getRelay(original.id)?.nextTaskId).toBe(relayed!.id);
  } finally {
    await runner.close();
    db.close();
  }
});

test('blocks retrying or reopening a completed task while another active task uses the same worktree', async () => {
  const worktreeDir = mkdtempSync(join(tmpdir(), 'agents-office-relay-tree-'));
  const db = openOfficeDb();
  const runner = createRunner(
    db,
    () => {},
    () => {},
    60_000,
  );
  try {
    const tree = {
      top: '/repo',
      target: worktreeDir,
      branch: 'topic',
      original: 'main',
      base: 'abc',
    };
    const original = db.createTask({
      agentId: 'agent-demo',
      title: '実装',
      prompt: '実装してください',
      projectId: 'project',
      workspacePath: tree.target,
      relay: [{ agentId: 'agent-demo', prompt: '確認してください' }],
    });
    db.saveWorktrees(original.id, [tree]);
    db.finishTask(original.id, 'failed', 'だめでした');

    const retried = await retry(db, runner, original.id);
    expect(db.worktreesInUse(tree.target)).toBe(true);

    // Follow-up instruction to original while retry is active is rejected with 409.
    let instructError: unknown;
    try {
      db.addTaskInstruction(original.id, 'やり直して');
    } catch (error) {
      instructError = error;
    }
    expect(instructError).toBeInstanceOf(OfficeError);
    expect((instructError as OfficeError).status).toBe(409);

    // Retrying original again while first retry is active is also rejected with 409 and leaves DB unchanged.
    let retryError: unknown;
    try {
      retryTask(original.id, (value, status) => Response.json(value, { status }), { db, runner });
    } catch (error) {
      retryError = error;
    }
    expect(retryError).toBeInstanceOf(OfficeError);
    expect((retryError as OfficeError).status).toBe(409);
    expect(db.snapshot().tasks).toHaveLength(2);
    expect(db.getRelay(retried.id)?.steps).toEqual([
      { agentId: 'agent-demo', prompt: '確認してください' },
    ]);
  } finally {
    await runner.close();
    db.close();
    rmSync(worktreeDir, { recursive: true, force: true });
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

test('titles the next request like the request form, without splitting an emoji (#157)', () => {
  const db = openOfficeDb();
  try {
    const prompt = `${'あ'.repeat(39)}😀😀\n続き`;
    const task = db.createTask({
      title: '調べる',
      prompt: '調べる',
      agentId: 'agent-demo',
      relay: [{ agentId: 'agent-demo', prompt }],
    });
    const next = db.startRelay(db.finishTask(task.id, 'succeeded', 'done'))!;
    expect(next.title).toBe(`${'あ'.repeat(39)}…`);
    expect(/\p{Surrogate}/u.test(next.title)).toBe(false);
  } finally {
    db.close();
  }
});
