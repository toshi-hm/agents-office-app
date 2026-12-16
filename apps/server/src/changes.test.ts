import { test, expect, afterAll } from 'bun:test';
import { mkdtemp, realpath, rm, writeFile, readFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkoutWorktrees, gitAsync } from './projects/git.ts';
import { reviewChanges } from './projects/changes.ts';
import { openOfficeDb } from './db/open-db.ts';
import { taskChanges } from './http/routes/changes.ts';

const root = await realpath(await mkdtemp(join(tmpdir(), 'changes-test-')));
afterAll(() => rm(root, { recursive: true, force: true }));
const git = async (cwd: string, ...args: string[]) => {
  const result = await gitAsync(['-C', cwd, ...args]);
  if (!result.success) throw new Error(result.stderr);
  return result.stdout;
};
const setup = async () => {
  const repo = join(root, crypto.randomUUID());
  await mkdir(repo);
  await git(repo, 'init', '-b', 'main');
  await git(repo, 'config', 'user.name', 'tester');
  await git(repo, 'config', 'user.email', 'test@example.com');
  await writeFile(join(repo, 'a'), 'before\n');
  await git(repo, 'add', 'a');
  await git(repo, 'commit', '-m', 'start');
  const { worktrees } = await checkoutWorktrees([repo], join(root, 'trees'));
  return worktrees[0]!;
};

test('review includes commits, staged edits and new files without changing the index', async () => {
  const tree = await setup();
  const { target, top } = tree;
  await writeFile(join(target, 'a'), 'after\n');
  await git(target, 'commit', '-am', 'edit');
  await writeFile(join(target, 'b'), 'staged\n');
  await git(target, 'add', 'b');
  await writeFile(join(target, 'a\tb'), 'new\n');
  const before = await git(target, 'status', '--porcelain');
  const card = await reviewChanges(tree);
  expect(card).toMatchObject({
    files: ['a', 'a\tb', 'b'],
    additions: 3,
    deletions: 1,
    original: 'main',
  });
  expect(await git(target, 'status', '--porcelain')).toBe(before);
  await expect(reviewChanges(tree, { ...card, action: 'open', file: '../a' })).rejects.toThrow(
    '対象外',
  );
  await writeFile(join(top, 'a'), 'dirty');
  await expect(reviewChanges(tree, { ...card, action: 'merge' })).rejects.toThrow('未コミット');
  await git(top, 'restore', 'a');
  await reviewChanges(tree, { ...card, action: 'merge' });
  expect(await readFile(join(top, 'a\tb'), 'utf8')).toBe('new\n');
  expect(await readFile(join(top, 'a'), 'utf8')).toBe('after\n');
  await writeFile(join(target, 'a'), 'follow up\n');
  const next = await reviewChanges(tree);
  await reviewChanges(tree, { ...next, action: 'merge' });
  expect(await readFile(join(top, 'a'), 'utf8')).toBe('follow up\n');
});

test('conflict leaves the original checkout clean', async () => {
  const tree = await setup();
  await writeFile(join(tree.target, 'a'), 'one\n');
  await writeFile(join(tree.top, 'a'), 'two\n');
  await git(tree.top, 'commit', '-am', 'other');
  const card = await reviewChanges(tree);
  await expect(reviewChanges(tree, { ...card, action: 'merge' })).rejects.toThrow();
  expect(await git(tree.top, 'status', '--porcelain')).toBe('');
});

test('only a completed request with its own unchanged snapshot can discard a worktree', async () => {
  const db = openOfficeDb();
  try {
    const tree = await setup();
    const { id } = db.createTask({ title: 't', prompt: 'p', agentId: 'agent-demo' });
    const services = { db, requireOpen: () => {} };
    const get = () => taskChanges(id, new Request('http://localhost'), services);
    await expect(get()).rejects.toThrow('完了');
    db.finishTask(id, 'succeeded', 'done');
    expect(await get()).toEqual([]);
    db.saveWorktrees(id, [tree]);
    const discard = async () => {
      const [card] = await get();
      const { branch, version } = card!;
      return () =>
        taskChanges(
          id,
          new Request('http://localhost', {
            method: 'POST',
            body: JSON.stringify({ action: 'discard', branch, version }),
          }),
          services,
        );
    };
    const stale = await discard();
    await writeFile(join(tree.target, 'new'), 'new');
    await expect(stale()).rejects.toThrow('更新');
    const confirmed = await discard();
    const retry = db.createTask({ title: 'retry', prompt: 'p', agentId: 'agent-demo' });
    db.saveWorktrees(retry.id, [tree]);
    await expect(confirmed()).rejects.toThrow('使用中');
    db.finishTask(retry.id, 'failed', 'stop');
    await confirmed();
    expect(await git(tree.top, 'branch', '--list', tree.branch)).toBe('');
    expect((await get())[0]?.resolved).toBe('discard');
    expect(() => db.addTaskInstruction(id, 'more')).toThrow();
  } finally {
    db.close();
  }
});
