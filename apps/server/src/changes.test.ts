import { test, expect, afterAll } from 'bun:test';
import { existsSync } from 'node:fs';
import { chmod, mkdtemp, realpath, rm, writeFile, readFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ChangeAction, Task } from '@agents-office-app/domain';
import { checkoutWorktrees, detectGitVersion, gitAsync } from './projects/git.ts';
import { reviewChanges, snapshotWorktree } from './projects/changes.ts';
import { OfficeError } from './db/error.ts';
import { openOfficeDb } from './db/open-db.ts';
import { taskChanges } from './http/routes/changes.ts';
import { listProjectWorktrees } from './projects/worktrees.ts';
import { retryTask } from './http/routes/retry-task.ts';
import { createRunner } from './runner.ts';

const root = await realpath(await mkdtemp(join(tmpdir(), 'changes-test-')));
afterAll(() => rm(root, { recursive: true, force: true }));
const git = async (cwd: string, ...args: string[]) => {
  const result = await gitAsync(['-C', cwd, ...args]);
  if (!result.success) throw new Error(result.stderr);
  return result.stdout;
};
const initRepo = async () => {
  const repo = join(root, crypto.randomUUID());
  await mkdir(repo);
  await git(repo, 'init', '-b', 'main');
  await git(repo, 'config', 'user.name', 'tester');
  await git(repo, 'config', 'user.email', 'test@example.com');
  await writeFile(join(repo, 'a'), 'before\n');
  await git(repo, 'add', 'a');
  await git(repo, 'commit', '-m', 'start');
  return repo;
};

const setup = async () => {
  const repo = await initRepo();
  const { worktrees } = await checkoutWorktrees([repo], join(root, 'trees'));
  return worktrees[0]!;
};

const postChange = (
  id: string,
  body: ChangeAction,
  services: { db: ReturnType<typeof openOfficeDb>; requireOpen: () => void },
) =>
  taskChanges(
    id,
    new Request('http://localhost', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
    services,
  );

const expectOfficeError = async (promise: Promise<unknown>, status: number, message: string) => {
  try {
    await promise;
    throw new Error('Expected OfficeError to be thrown');
  } catch (error) {
    expect(error).toBeInstanceOf(OfficeError);
    expect((error as OfficeError).status).toBe(status);
    expect((error as OfficeError).message).toContain(message);
  }
};

test('preview returns literal file paths, additions, deletions, empty files and binary notices', async () => {
  const tree = await setup();
  await rm(join(tree.target, 'a'));
  await writeFile(join(tree.target, '日本語 空白.txt'), '<script>alert(1)</script>\n');
  await writeFile(join(tree.target, '[a].txt'), 'literal wildcard\n');
  await writeFile(join(tree.target, ':(glob)*'), 'literal magic\n');
  await writeFile(join(tree.target, 'empty'), '');
  await writeFile(join(tree.target, 'binary'), Buffer.from([0, 1, 2, 3]));
  const before = await git(tree.target, 'status', '--porcelain');
  const card = await reviewChanges(tree);
  const result = await reviewChanges(tree, { ...card, action: 'preview' });
  expect(result.version).toBe(card.version);
  expect(result.preview?.truncated).toBe(false);
  const files = result.preview!.files;
  expect(files.map(({ file }) => file)).toEqual(card.files);
  expect(files.find(({ file }) => file === 'a')?.patch).toContain('-before');
  expect(files.find(({ file }) => file === '日本語 空白.txt')?.patch).toContain(
    '+<script>alert(1)</script>',
  );
  expect(files.find(({ file }) => file === '[a].txt')?.patch).toContain('+literal wildcard');
  expect(files.find(({ file }) => file === ':(glob)*')?.patch).toContain('+literal magic');
  expect(files.find(({ file }) => file === 'empty')?.patch).toContain('new file mode');
  expect(files.find(({ file }) => file === 'binary')).toMatchObject({ binary: true, patch: '' });
  expect(await git(tree.target, 'status', '--porcelain')).toBe(before);
});

test('preview ignores external diff, textconv and color settings and reviews only follow-up changes', async () => {
  const tree = await setup();
  await writeFile(join(tree.target, 'a'), 'first\n');
  await reviewChanges(tree, { ...(await reviewChanges(tree)), action: 'merge' });
  await writeFile(join(tree.target, 'a'), 'second\n');
  await writeFile(join(tree.target, '.gitattributes'), 'a diff=custom\n');
  await git(tree.target, 'config', 'diff.external', 'false');
  await git(tree.target, 'config', 'diff.custom.textconv', 'false');
  await git(tree.target, 'config', 'color.ui', 'always');
  const card = await reviewChanges(tree);
  const result = await reviewChanges(tree, { ...card, action: 'preview' });
  const patch = result.preview!.files.find(({ file }) => file === 'a')!.patch;
  expect(patch).toContain('-first\n+second');
  expect(patch).not.toContain('before');
  expect(patch).not.toContain('\u001b');
});

test('preview bounds patch bytes without splitting UTF-8 and limits the number of files', async () => {
  const tree = await setup();
  await writeFile(join(tree.target, 'a'), '日本語😀'.repeat(30000));
  const result = await reviewChanges(tree, { ...(await reviewChanges(tree)), action: 'preview' });
  expect(result.preview?.truncated).toBe(true);
  expect(result.preview?.files[0]?.truncated).toBe(true);
  const patch = result.preview!.files[0]!.patch;
  expect(Buffer.byteLength(patch, 'utf8')).toBeLessThanOrEqual(32 * 1024);
  expect(patch).not.toContain('\ufffd');
  await writeFile(join(tree.target, 'a'), 'before\n');
  await Promise.all(
    Array.from({ length: 101 }, (_, index) => writeFile(join(tree.target, `file-${index}`), '')),
  );
  const many = await reviewChanges(tree, { ...(await reviewChanges(tree)), action: 'preview' });
  expect(many.preview?.files).toHaveLength(100);
  expect(many.preview?.truncated).toBe(true);
});

const previewOf = async (tree: Awaited<ReturnType<typeof setup>>) =>
  (await reviewChanges(tree, { ...(await reviewChanges(tree)), action: 'preview' })).preview!;

test('preview keeps showing files after a large one and names those past the total limit', async () => {
  const tree = await setup();
  const large = 'x'.repeat(99).concat('\n').repeat(4000);
  await writeFile(join(tree.target, 'a'), large);
  await writeFile(join(tree.target, 'z'), 'small\n');
  const one = await previewOf(tree);
  expect(one.files.map(({ file, truncated }) => [file, truncated])).toEqual([
    ['a', true],
    ['z', false],
  ]);
  expect(one.files[1]?.patch).toContain('+small');
  expect(one.truncated).toBe(true);

  await Promise.all(
    Array.from({ length: 8 }, (_, index) => writeFile(join(tree.target, `b${index}`), large)),
  );
  await writeFile(join(tree.target, 'y'), Buffer.from([0, 1]));
  const many = await previewOf(tree);
  expect(many.files).toHaveLength(11);
  expect(many.files.at(-1)).toMatchObject({ file: 'z', patch: '', truncated: true });
  expect(many.files.at(-2)).toMatchObject({ file: 'y', binary: true, truncated: false });
  const total = many.files.reduce((sum, { patch }) => sum + Buffer.byteLength(patch), 0);
  expect(total).toBeLessThanOrEqual(256 * 1024);
});

test('preview shows each file once when a file is replaced by a folder of the same name', async () => {
  const tree = await setup();
  await rm(join(tree.target, 'a'));
  await mkdir(join(tree.target, 'a'));
  await writeFile(join(tree.target, 'a', 'b'), 'inside\n');
  const { files } = await previewOf(tree);
  expect(files.map(({ file }) => file)).toEqual(['a', 'a/b']);
  expect(files[0]?.patch).toContain('-before');
  expect(files[0]?.patch).not.toContain('inside');
  expect(files[1]?.patch).toContain('+inside');
});

test('preview finds a deleted NFD name even when git composes arguments', async () => {
  const tree = await setup();
  const name = 'が.txt'.normalize('NFD');
  // Built through the index, so the stored name is NFD on every file system.
  await writeFile(join(tree.top, 'blob'), 'nfd\n');
  const blob = (await git(tree.top, 'hash-object', '-w', 'blob')).trim();
  await git(
    tree.target,
    '-c',
    'core.precomposeunicode=false',
    'update-index',
    '--add',
    '--cacheinfo',
    `100644,${blob},${name}`,
  );
  await git(tree.target, 'commit', '-m', 'nfd');
  tree.base = (await git(tree.target, 'rev-parse', 'HEAD')).trim();
  await git(tree.target, 'config', 'core.precomposeunicode', 'true');
  const { files } = await previewOf(tree);
  expect(files.map(({ file }) => file)).toEqual([name]);
  expect(files[0]?.patch).toContain('-nfd');
});

test('preview does not escape Japanese names in the patch header', async () => {
  const tree = await setup();
  await writeFile(join(tree.target, '日本.txt'), 'text\n');
  expect((await previewOf(tree)).files[0]?.patch).toContain('+++ b/日本.txt');
});

test('preview reports text that is not UTF-8, and the editor gets its original bytes', async () => {
  const tree = await setup();
  const shiftJis = Buffer.from([0x93, 0xfa, 0x96, 0x7b, 0x0a]);
  await writeFile(join(tree.target, 'sjis'), shiftJis);
  await writeFile(join(tree.target, 'utf8'), '日本\ufffd\n');
  const { files } = await previewOf(tree);
  expect(files.map(({ file, undecodable }) => [file, undecodable])).toEqual([
    ['sjis', true],
    ['utf8', false],
  ]);

  const bin = await mkdtemp(join(root, 'bin-'));
  await writeFile(join(bin, 'open'), `#!/bin/sh\ncp "$2" '${bin}/opened'\n`);
  await chmod(join(bin, 'open'), 0o755);
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}:${oldPath}`;
  try {
    await reviewChanges(tree, { ...(await reviewChanges(tree)), action: 'diff' });
  } finally {
    process.env.PATH = oldPath;
  }
  expect((await readFile(join(bin, 'opened'))).includes(shiftJis)).toBe(true);
});

test('preview route requires an idle succeeded task and rejects stale versions with 409', async () => {
  const tree = await setup();
  const db = openOfficeDb();
  try {
    const { id } = db.createTask({ title: 't', prompt: 'p', agentId: 'agent-demo' });
    db.saveWorktrees(id, [tree]);
    await writeFile(join(tree.target, 'a'), 'preview\n');
    const services = { db, requireOpen: () => {} };
    const card = await reviewChanges(tree);
    const send = () =>
      postChange(id, { branch: card.branch, version: card.version, action: 'preview' }, services);
    await expectOfficeError(send(), 409, '完了');
    db.finishTask(id, 'succeeded', 'done');
    expect((await send())[0]?.preview?.files[0]?.patch).toContain('+preview');
    const sibling = db.createTask({ title: 'other', prompt: 'p', agentId: 'agent-demo' });
    db.saveWorktrees(sibling.id, [tree]);
    await expectOfficeError(send(), 409, '使用中');
    db.finishTask(sibling.id, 'succeeded', 'done');
    await writeFile(join(tree.target, 'a'), 'changed\n');
    await expectOfficeError(send(), 409, '更新');
    await expectOfficeError(
      reviewChanges(tree, { ...(await reviewChanges(tree)), branch: 'wrong', action: 'preview' }),
      409,
      '更新',
    );
  } finally {
    db.close();
  }
});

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

test('git < 2.38 fallback merges cleanly and aborts conflicts without dirtying original checkout', async () => {
  const cleanTree = await setup();
  await writeFile(join(cleanTree.target, 'a'), 'fallback edit\n');
  const cleanCard = await reviewChanges(cleanTree);
  const merged = await reviewChanges(
    cleanTree,
    { ...cleanCard, action: 'merge' },
    { useMergeTreeCheck: false },
  );
  expect(merged.resolved).toBe('merge');
  expect(await readFile(join(cleanTree.top, 'a'), 'utf8')).toBe('fallback edit\n');

  const conflictTree = await setup();
  await writeFile(join(conflictTree.target, 'a'), 'one\n');
  await writeFile(join(conflictTree.top, 'a'), 'two\n');
  await git(conflictTree.top, 'commit', '-am', 'other');
  const conflictCard = await reviewChanges(conflictTree);
  await expectOfficeError(
    reviewChanges(conflictTree, { ...conflictCard, action: 'merge' }, { useMergeTreeCheck: false }),
    409,
    '変更が競合しています',
  );
  expect(await git(conflictTree.top, 'status', '--porcelain')).toBe('');
});

test('git < 2.38 fallback does not abort a pre-existing merge in the original checkout', async () => {
  const tree = await setup();
  await writeFile(join(tree.target, 'a'), 'work\n');
  const card = await reviewChanges(tree);
  // A --no-commit merge whose result tree equals HEAD leaves MERGE_HEAD with
  // a clean `status --porcelain`, so the clean-status guard alone is not enough.
  const base = (await git(tree.top, 'rev-parse', 'HEAD')).trim();
  await writeFile(join(tree.top, 'a'), 'same\n');
  await git(tree.top, 'commit', '-am', 'main-same');
  const sideCommit = (
    await git(
      tree.top,
      'commit-tree',
      (await git(tree.top, 'rev-parse', 'HEAD^{tree}')).trim(),
      '-p',
      base,
      '-m',
      'side-same',
    )
  ).trim();
  await git(tree.top, 'update-ref', 'refs/heads/side-same', sideCommit);
  await git(tree.top, 'merge', '--no-commit', '--no-ff', 'side-same');
  expect(await git(tree.top, 'status', '--porcelain')).toBe('');
  expect((await git(tree.top, 'rev-parse', '--verify', 'MERGE_HEAD')).trim()).toBe(sideCommit);
  await expectOfficeError(
    reviewChanges(tree, { ...card, action: 'merge' }, { useMergeTreeCheck: false }),
    409,
    '元のブランチに戻り、未コミットの変更を片付けてください',
  );
  expect((await git(tree.top, 'rev-parse', '--verify', 'MERGE_HEAD')).trim()).toBe(sideCommit);
  expect(await git(tree.top, 'status', '--porcelain')).toBe('');
  await git(tree.top, 'merge', '--abort');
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

test('discarding names the files Git ignores and needs consent to lose them', async () => {
  const tree = await setup();
  await writeFile(join(tree.top, '.git', 'info', 'exclude'), '*.csv\n');
  const before = await reviewChanges(tree);
  expect(before).not.toHaveProperty('ignored');
  await writeFile(join(tree.target, 'result.csv'), 'only copy\n');
  const discard = { branch: tree.branch, action: 'discard' } as const;
  // What the person saw did not include the file.
  await expect(
    reviewChanges(tree, { ...discard, version: before.version, discardIgnored: true }),
  ).rejects.toThrow('変更内容が更新されました');
  const card = await reviewChanges(tree);
  expect(card).toMatchObject({ files: [], ignored: ['result.csv'] });
  await expect(reviewChanges(tree, { ...discard, version: card.version })).rejects.toThrow(
    '管理対象外のファイル',
  );
  expect(existsSync(join(tree.target, 'result.csv'))).toBe(true);
  await reviewChanges(tree, { ...discard, version: card.version, discardIgnored: true });
  expect(existsSync(tree.target)).toBe(false);
});

test('relay tasks sync merge state and block duplicate merge or discard on sibling', async () => {
  const db = openOfficeDb();
  try {
    const tree = await setup();
    const project = await db.createProject({
      name: 'relay-merge',
      directories: [tree.top],
      useWorktree: true,
    });
    const taskA = db.createTask({
      title: 'A',
      prompt: 'implement',
      agentId: 'agent-demo',
      projectId: project.id,
      workspacePath: tree.target,
      relay: [{ agentId: 'agent-demo', prompt: 'review' }],
    });
    db.saveWorktrees(taskA.id, [tree]);
    await writeFile(join(tree.target, 'a'), 'merged from A\n');
    const taskB = db.startRelay(db.finishTask(taskA.id, 'succeeded', 'done A'))!;
    db.finishTask(taskB.id, 'succeeded', 'done B');

    const services = { db, requireOpen: () => {} };
    const [cardA] = await taskChanges(taskA.id, new Request('http://localhost'), services);
    const [cardB] = await taskChanges(taskB.id, new Request('http://localhost'), services);

    const [merged] = await postChange(
      taskA.id,
      { action: 'merge', branch: cardA!.branch, version: cardA!.version },
      services,
    );
    expect(merged?.resolved).toBe('merge');

    const [afterB] = await taskChanges(taskB.id, new Request('http://localhost'), services);
    expect(afterB?.resolved).toBe('merge');

    const savedA = db.getWorktrees(taskA.id)[0]!;
    const savedB = db.getWorktrees(taskB.id)[0]!;
    expect(savedA.resolved).toBe('merge');
    expect(savedB.resolved).toBe('merge');
    expect(savedA.mergedCommit).toBeTruthy();
    expect(savedB.mergedCommit).toBe(savedA.mergedCommit);

    const commitCountBefore = (await git(tree.top, 'rev-list', '--count', 'main')).trim();
    await expectOfficeError(
      postChange(
        taskB.id,
        { action: 'merge', branch: cardB!.branch, version: cardB!.version },
        services,
      ),
      409,
      '操作済みです',
    );
    expect((await git(tree.top, 'rev-list', '--count', 'main')).trim()).toBe(commitCountBefore);

    await expectOfficeError(
      postChange(
        taskB.id,
        { action: 'discard', branch: cardB!.branch, version: cardB!.version },
        services,
      ),
      409,
      '操作済みです',
    );
    expect(existsSync(tree.target)).toBe(true);
    expect(db.getWorktrees(taskA.id)[0]?.resolved).toBe('merge');
    expect(db.getWorktrees(taskB.id)[0]?.resolved).toBe('merge');
  } finally {
    db.close();
  }
});

test('relay tasks sync discard state and block subsequent actions on sibling', async () => {
  const db = openOfficeDb();
  try {
    const tree = await setup();
    const project = await db.createProject({
      name: 'relay-discard',
      directories: [tree.top],
      useWorktree: true,
    });
    const taskA = db.createTask({
      title: 'A',
      prompt: 'implement',
      agentId: 'agent-demo',
      projectId: project.id,
      workspacePath: tree.target,
      relay: [{ agentId: 'agent-demo', prompt: 'review' }],
    });
    db.saveWorktrees(taskA.id, [tree]);
    const taskB = db.startRelay(db.finishTask(taskA.id, 'succeeded', 'done A'))!;
    db.finishTask(taskB.id, 'succeeded', 'done B');

    const services = { db, requireOpen: () => {} };
    const [cardA] = await taskChanges(taskA.id, new Request('http://localhost'), services);
    const [cardB] = await taskChanges(taskB.id, new Request('http://localhost'), services);

    const [discarded] = await postChange(
      taskA.id,
      { action: 'discard', branch: cardA!.branch, version: cardA!.version },
      services,
    );
    expect(discarded?.resolved).toBe('discard');
    expect(db.getWorktrees(taskA.id)[0]?.resolved).toBe('discard');
    expect(db.getWorktrees(taskB.id)[0]?.resolved).toBe('discard');
    expect(
      (await taskChanges(taskB.id, new Request('http://localhost'), services))[0]?.resolved,
    ).toBe('discard');

    await expectOfficeError(
      postChange(
        taskB.id,
        { action: 'discard', branch: cardB!.branch, version: cardB!.version },
        services,
      ),
      409,
      '操作済みです',
    );
    await expectOfficeError(
      postChange(
        taskB.id,
        { action: 'merge', branch: cardB!.branch, version: cardB!.version },
        services,
      ),
      409,
      '操作済みです',
    );
  } finally {
    db.close();
  }
});

test('multi-repo shared worktrees sync merge and discard independently per target', async () => {
  const db = openOfficeDb();
  try {
    const repo1 = await initRepo();
    const repo2 = await initRepo();
    const { worktrees } = await checkoutWorktrees([repo1, repo2], join(root, 'trees'));
    const [tree1, tree2] = worktrees;
    const project = await db.createProject({
      name: 'multi-repo',
      directories: [repo1, repo2],
      useWorktree: true,
    });
    const taskA = db.createTask({
      title: 'A',
      prompt: 'multi',
      agentId: 'agent-demo',
      projectId: project.id,
      workspacePath: tree1!.target,
      directories: [tree2!.target],
      relay: [{ agentId: 'agent-demo', prompt: 'review' }],
    });
    db.saveWorktrees(taskA.id, [tree1!, tree2!]);
    await writeFile(join(tree1!.target, 'a'), 'repo1 change\n');
    await writeFile(join(tree2!.target, 'a'), 'repo2 change\n');
    const taskB = db.startRelay(db.finishTask(taskA.id, 'succeeded', 'done A'))!;
    db.finishTask(taskB.id, 'succeeded', 'done B');

    const services = { db, requireOpen: () => {} };
    const cardsA = await taskChanges(taskA.id, new Request('http://localhost'), services);
    const card1A = cardsA.find((item) => item.branch === tree1!.branch)!;

    await postChange(
      taskA.id,
      { action: 'merge', branch: card1A.branch, version: card1A.version },
      services,
    );

    const treesAAfterMerge = db.getWorktrees(taskA.id);
    const treesBAfterMerge = db.getWorktrees(taskB.id);
    expect(treesAAfterMerge[0]?.resolved).toBe('merge');
    expect(treesBAfterMerge[0]?.resolved).toBe('merge');
    expect(treesAAfterMerge[0]?.mergedCommit).toBeTruthy();
    expect(treesBAfterMerge[0]?.mergedCommit).toBe(treesAAfterMerge[0]?.mergedCommit);
    expect(treesAAfterMerge[1]?.resolved).toBeUndefined();
    expect(treesBAfterMerge[1]?.resolved).toBeUndefined();

    const cardsB = await taskChanges(taskB.id, new Request('http://localhost'), services);
    const card2B = cardsB.find((item) => item.branch === tree2!.branch)!;
    await postChange(
      taskB.id,
      { action: 'discard', branch: card2B.branch, version: card2B.version },
      services,
    );

    const treesAAfterDiscard = db.getWorktrees(taskA.id);
    const treesBAfterDiscard = db.getWorktrees(taskB.id);
    expect(treesAAfterDiscard[0]?.resolved).toBe('merge');
    expect(treesBAfterDiscard[0]?.resolved).toBe('merge');
    expect(treesAAfterDiscard[0]?.mergedCommit).toBe(treesAAfterMerge[0]?.mergedCommit);
    expect(treesBAfterDiscard[0]?.mergedCommit).toBe(treesAAfterMerge[0]?.mergedCommit);
    expect(treesAAfterDiscard[1]?.resolved).toBe('discard');
    expect(treesBAfterDiscard[1]?.resolved).toBe('discard');
  } finally {
    db.close();
  }
});

for (const committed of [true, false]) {
  test(`a follow-up without changes stays merged, and a later one shows only its own (${committed ? 'committed' : 'uncommitted'} work, #220)`, async () => {
    const db = openOfficeDb();
    try {
      const tree = await setup();
      const project = await db.createProject({
        name: 'question',
        directories: [tree.top],
        useWorktree: true,
      });
      const { id } = db.createTask({
        title: 'A',
        prompt: 'implement',
        agentId: 'agent-demo',
        projectId: project.id,
        workspacePath: tree.target,
      });
      db.saveWorktrees(id, [tree]);
      await writeFile(join(tree.target, 'a'), 'first\n');
      if (committed) await git(tree.target, 'commit', '-am', 'work');
      db.finishTask(id, 'succeeded', 'done');
      const services = { db, requireOpen: () => {} };
      const card = async () =>
        (await taskChanges(id, new Request('http://localhost'), services))[0]!;
      const send = async (action: 'merge' | 'cleanup') => {
        const { branch, version } = await card();
        return (await postChange(id, { action, branch, version }, services))[0]!;
      };
      const listed = async () =>
        (await listProjectWorktrees(project, db.listTasksForWorktrees(), db.worktreesInUse))[0];
      await send('merge');

      db.addTaskInstruction(id, '何を変えましたか？');
      expect((await listed())?.resolved).toBeUndefined();
      db.finishTask(id, 'succeeded', 'a を変えました');
      expect(await card()).toMatchObject({ resolved: 'merge', files: [], canCleanup: true });
      expect(await listed()).toMatchObject({ resolved: 'merge', dirty: false, ahead: 0 });

      db.addTaskInstruction(id, 'b も作って');
      await writeFile(join(tree.target, 'b'), 'new\n');
      db.finishTask(id, 'succeeded', 'b を作りました');
      expect(await card()).toMatchObject({ files: ['b'], additions: 1, deletions: 0 });
      expect((await card()).resolved).toBeUndefined();
      await send('merge');
      expect(await readFile(join(tree.top, 'b'), 'utf8')).toBe('new\n');

      db.addTaskInstruction(id, 'ありがとう');
      db.finishTask(id, 'succeeded', 'どういたしまして');
      expect(await send('cleanup')).toMatchObject({ worktreeDeleted: true });
      expect(existsSync(tree.target)).toBe(false);
    } finally {
      db.close();
    }
  });
}

test('follow-up instruction on sibling reopens merged worktree for all shared tasks', async () => {
  const db = openOfficeDb();
  try {
    const tree = await setup();
    const project = await db.createProject({
      name: 'relay-followup',
      directories: [tree.top],
      useWorktree: true,
    });
    const taskA = db.createTask({
      title: 'A',
      prompt: 'implement',
      agentId: 'agent-demo',
      projectId: project.id,
      workspacePath: tree.target,
      relay: [{ agentId: 'agent-demo', prompt: 'review' }],
    });
    db.saveWorktrees(taskA.id, [tree]);
    await writeFile(join(tree.target, 'a'), 'first\n');
    const taskB = db.startRelay(db.finishTask(taskA.id, 'succeeded', 'done A'))!;
    db.finishTask(taskB.id, 'succeeded', 'done B');

    const services = { db, requireOpen: () => {} };
    const [cardA] = await taskChanges(taskA.id, new Request('http://localhost'), services);
    await postChange(
      taskA.id,
      { action: 'merge', branch: cardA!.branch, version: cardA!.version },
      services,
    );
    const firstCommit = db.getWorktrees(taskA.id)[0]?.mergedCommit;
    expect(firstCommit).toBeTruthy();

    db.addTaskInstruction(taskB.id, '追加で修正して');
    expect(db.getWorktrees(taskA.id)[0]?.resolved).toBeUndefined();
    expect(db.getWorktrees(taskB.id)[0]?.resolved).toBeUndefined();
    expect(db.getWorktrees(taskA.id)[0]?.mergedCommit).toBe(firstCommit);
    expect(db.getWorktrees(taskB.id)[0]?.mergedCommit).toBe(firstCommit);

    await writeFile(join(tree.target, 'a'), 'second\n');
    db.finishTask(taskB.id, 'succeeded', 'updated B');

    const [nextCardB] = await taskChanges(taskB.id, new Request('http://localhost'), services);
    expect(nextCardB?.resolved).toBeUndefined();
    await postChange(
      taskB.id,
      { action: 'merge', branch: nextCardB!.branch, version: nextCardB!.version },
      services,
    );

    expect(await readFile(join(tree.top, 'a'), 'utf8')).toBe('second\n');
    const secondCommit = db.getWorktrees(taskB.id)[0]?.mergedCommit;
    expect(secondCommit).toBeTruthy();
    expect(secondCommit).not.toBe(firstCommit);
    expect(db.getWorktrees(taskA.id)[0]?.resolved).toBe('merge');
    expect(db.getWorktrees(taskB.id)[0]?.resolved).toBe('merge');
    expect(db.getWorktrees(taskA.id)[0]?.mergedCommit).toBe(secondCommit);
  } finally {
    db.close();
  }
});

test('retrying a failed relayed task after sibling merge reopens merged state and allows merging new edits', async () => {
  const db = openOfficeDb();
  const runner = createRunner(
    db,
    () => {},
    () => {},
    5,
  );
  try {
    const tree = await setup();
    const project = await db.createProject({
      name: 'relay-retry',
      directories: [tree.top],
      useWorktree: true,
    });
    const taskA = db.createTask({
      title: 'A',
      prompt: 'implement',
      agentId: 'agent-demo',
      projectId: project.id,
      workspacePath: tree.target,
      relay: [{ agentId: 'agent-demo', prompt: 'review' }],
    });
    db.saveWorktrees(taskA.id, [tree]);
    await writeFile(join(tree.target, 'a'), 'from A\n');
    const taskB = db.startRelay(db.finishTask(taskA.id, 'succeeded', 'done A'))!;
    db.finishTask(taskB.id, 'failed', 'failed B');

    const services = { db, requireOpen: () => {} };
    const [cardA] = await taskChanges(taskA.id, new Request('http://localhost'), services);
    await postChange(
      taskA.id,
      { action: 'merge', branch: cardA!.branch, version: cardA!.version },
      services,
    );
    const firstCommit = db.getWorktrees(taskA.id)[0]?.mergedCommit;
    expect(firstCommit).toBeTruthy();
    expect(db.getWorktrees(taskB.id)[0]?.resolved).toBe('merge');

    const response = retryTask(taskB.id, (value, status) => Response.json(value, { status }), {
      db,
      runner,
    });
    expect(response.status).toBe(201);
    const { task: taskB2 } = (await response.json()) as { task: Task };

    expect(db.getWorktrees(taskB2.id)[0]?.resolved).toBeUndefined();
    expect(db.getWorktrees(taskB2.id)[0]?.mergedCommit).toBe(firstCommit);
    expect(db.getWorktrees(taskA.id)[0]?.resolved).toBeUndefined();
    expect(db.getWorktrees(taskA.id)[0]?.mergedCommit).toBe(firstCommit);

    for (let attempt = 0; attempt < 400; attempt++) {
      if (db.requireTask(taskB2.id).completedAt !== null) break;
      await Bun.sleep(5);
    }
    expect(db.requireTask(taskB2.id).status).toBe('succeeded');

    await writeFile(join(tree.target, 'a'), 'from B2\n');
    const [cardB2] = await taskChanges(taskB2.id, new Request('http://localhost'), services);
    expect(cardB2?.resolved).toBeUndefined();
    expect(cardB2?.files).toContain('a');

    await postChange(
      taskB2.id,
      { action: 'merge', branch: cardB2!.branch, version: cardB2!.version },
      services,
    );

    expect(await readFile(join(tree.top, 'a'), 'utf8')).toBe('from B2\n');
    const secondCommit = db.getWorktrees(taskB2.id)[0]?.mergedCommit;
    expect(secondCommit).toBeTruthy();
    expect(secondCommit).not.toBe(firstCommit);
    expect(db.getWorktrees(taskA.id)[0]?.resolved).toBe('merge');
    expect(db.getWorktrees(taskA.id)[0]?.mergedCommit).toBe(secondCommit);
    expect(db.getWorktrees(taskB2.id)[0]?.resolved).toBe('merge');
  } finally {
    await runner.close();
    db.close();
  }
});

test('merged worktree can be deleted in one click only while it matches the merged commit (#146)', async () => {
  const tree = await setup();
  await writeFile(join(tree.target, 'a'), 'merged\n');
  const card = await reviewChanges(tree);
  await reviewChanges(tree, { ...card, action: 'merge' });
  tree.resolved = 'merge'; // The route persists this via markWorktreeMerged.
  const merged = await reviewChanges(tree);
  expect(merged).toMatchObject({ resolved: 'merge', canCleanup: true, worktreeDeleted: false });
  expect(merged.version).not.toBe('');
  await expect(
    reviewChanges(tree, { branch: tree.branch, version: 'stale', action: 'cleanup' }),
  ).rejects.toThrow('更新');
  // A later edit must hide the one-click delete and block cleanup.
  await writeFile(join(tree.target, 'a'), 'later\n');
  expect(await reviewChanges(tree)).toMatchObject({ resolved: 'merge', canCleanup: false });
  await expect(
    reviewChanges(tree, { branch: tree.branch, version: merged.version, action: 'cleanup' }),
  ).rejects.toThrow('未マージの変更');
  expect(existsSync(tree.target)).toBe(true);
  await writeFile(join(tree.target, 'a'), 'merged\n');
  const deleted = await reviewChanges(tree, {
    branch: tree.branch,
    version: merged.version,
    action: 'cleanup',
  });
  expect(deleted).toMatchObject({ resolved: 'merge', worktreeDeleted: true, canCleanup: false });
  expect(existsSync(tree.target)).toBe(false);
  expect(await git(tree.top, 'branch', '--list', tree.branch)).toBe('');
  expect((await reviewChanges(tree)).worktreeDeleted).toBe(true);
});

test('ignored untracked files block merged cleanup like untracked ones (#173)', async () => {
  const repo = await initRepo();
  await writeFile(join(repo, '.gitignore'), 'local.txt\n');
  await git(repo, 'add', '.gitignore');
  await git(repo, 'commit', '-m', 'ignore local');
  const { worktrees } = await checkoutWorktrees([repo], join(root, 'trees'));
  const tree = worktrees[0]!;
  await writeFile(join(tree.target, 'a'), 'merged\n');
  const card = await reviewChanges(tree);
  await reviewChanges(tree, { ...card, action: 'merge' });
  tree.resolved = 'merge';
  const merged = await reviewChanges(tree);
  expect(merged).toMatchObject({ resolved: 'merge', canCleanup: true, worktreeDeleted: false });
  // `git add -A` skips ignored files, so without an explicit check this would pass the hash.
  await writeFile(join(tree.target, 'local.txt'), 'secret\n');
  const blocked = await reviewChanges(tree);
  expect(blocked).toMatchObject({ resolved: 'merge', canCleanup: false, ignored: ['local.txt'] });
  const cleanup = { branch: tree.branch, action: 'cleanup' } as const;
  // What the person saw did not include the ignored file.
  await expect(
    reviewChanges(tree, { ...cleanup, version: merged.version, discardIgnored: true }),
  ).rejects.toThrow('変更内容が更新されました');
  await expect(reviewChanges(tree, { ...cleanup, version: blocked.version })).rejects.toThrow(
    '管理対象外のファイル',
  );
  expect(existsSync(tree.target)).toBe(true);
  expect(existsSync(join(tree.target, 'local.txt'))).toBe(true);
  await rm(join(tree.target, 'local.txt'));
  expect(await reviewChanges(tree)).toMatchObject({ resolved: 'merge', canCleanup: true });
  const deleted = await reviewChanges(tree, {
    branch: tree.branch,
    version: merged.version,
    action: 'cleanup',
  });
  expect(deleted).toMatchObject({ resolved: 'merge', worktreeDeleted: true, canCleanup: false });
  expect(existsSync(tree.target)).toBe(false);
});

test('a merged worktree with ignored folders is deleted once the person agrees', async () => {
  const repo = await initRepo();
  await writeFile(join(repo, '.gitignore'), 'node_modules/\n.env\n');
  await git(repo, 'add', '.gitignore');
  await git(repo, 'commit', '-m', 'ignore');
  const { worktrees } = await checkoutWorktrees([repo], join(root, 'trees'));
  const tree = worktrees[0]!;
  await writeFile(join(tree.target, 'a'), 'merged\n');
  await mkdir(join(tree.target, 'node_modules', 'pkg'), { recursive: true });
  await writeFile(join(tree.target, 'node_modules', 'pkg', 'index.js'), '1\n');
  const card = await reviewChanges(tree);
  // Automatic deletion must not take the ignored files with it.
  const merged = await reviewChanges(tree, { ...card, action: 'merge' }, { autoDelete: true });
  expect(merged).toMatchObject({
    canCleanup: false,
    worktreeDeleted: false,
    ignored: ['node_modules/'],
  });
  tree.resolved = 'merge';
  const cleanup = { branch: tree.branch, action: 'cleanup', discardIgnored: true } as const;
  // Another ignored file after the confirmation was shown needs a new confirmation.
  await writeFile(join(tree.target, '.env'), 'KEY=1\n');
  await expect(reviewChanges(tree, { ...cleanup, version: merged.version })).rejects.toThrow(
    '変更内容が更新されました',
  );
  const listed = await reviewChanges(tree);
  expect(listed.ignored).toEqual(['.env', 'node_modules/']);
  expect(await reviewChanges(tree, { ...cleanup, version: listed.version })).toMatchObject({
    worktreeDeleted: true,
  });
  expect(existsSync(tree.target)).toBe(false);
});

test('staged-only index changes block merged cleanup even when the worktree matches HEAD (#146)', async () => {
  const tree = await setup();
  // Commit the edit so HEAD's tree equals the merged tree: a staged-only change then leaves
  // the working tree matching HEAD (and the merged tree) while the real index diverges.
  await writeFile(join(tree.target, 'a'), 'merged\n');
  await git(tree.target, 'commit', '-am', 'edit');
  const card = await reviewChanges(tree);
  await reviewChanges(tree, { ...card, action: 'merge' });
  tree.resolved = 'merge';
  const merged = await reviewChanges(tree);
  expect(merged).toMatchObject({ resolved: 'merge', canCleanup: true, worktreeDeleted: false });
  await writeFile(join(tree.target, 'a'), 'staged\n');
  await git(tree.target, 'add', 'a');
  await git(tree.target, 'restore', '--source=HEAD', '--worktree', 'a');
  // MM: the index diverges from HEAD and the restored worktree diverges from the index.
  expect(await git(tree.target, 'status', '--porcelain')).toBe('MM a\n');
  expect(await reviewChanges(tree)).toMatchObject({ resolved: 'merge', canCleanup: false });
  await expect(
    reviewChanges(tree, { branch: tree.branch, version: merged.version, action: 'cleanup' }),
  ).rejects.toThrow('未マージの変更');
  expect(existsSync(tree.target)).toBe(true);
  expect(await readFile(join(tree.target, 'a'), 'utf8')).toBe('merged\n');
  await git(tree.target, 'restore', '--staged', 'a');
  expect(await reviewChanges(tree)).toMatchObject({ resolved: 'merge', canCleanup: true });
  const deleted = await reviewChanges(tree, {
    branch: tree.branch,
    version: merged.version,
    action: 'cleanup',
  });
  expect(deleted).toMatchObject({ resolved: 'merge', worktreeDeleted: true, canCleanup: false });
  expect(existsSync(tree.target)).toBe(false);
});

test('a merge that leaves the worktree unsafe to delete does not offer it for ignored files', async () => {
  const tree = await setup();
  await writeFile(join(tree.top, '.git', 'info', 'exclude'), '*.csv\n');
  await writeFile(join(tree.target, 'result.csv'), 'only copy\n');
  await writeFile(join(tree.target, 'a'), 'merged\n');
  await git(tree.target, 'commit', '-am', 'edit');
  await writeFile(join(tree.target, 'a'), 'staged\n');
  await git(tree.target, 'add', 'a');
  await git(tree.target, 'restore', '--source=HEAD', '--worktree', 'a');
  const card = await reviewChanges(tree);
  expect(card.ignored).toEqual(['result.csv']);
  const merged = await reviewChanges(tree, {
    branch: tree.branch,
    version: card.version,
    action: 'merge',
  });
  expect(merged).toMatchObject({ resolved: 'merge', canCleanup: false });
  expect(merged).not.toHaveProperty('ignored');
});

test('autoDelete setting removes a merged worktree right after merge, dirty trees stay (#146)', async () => {
  const db = openOfficeDb();
  try {
    const tree = await setup();
    const { id } = db.createTask({ title: 't', prompt: 'p', agentId: 'agent-demo' });
    db.saveWorktrees(id, [tree]);
    db.finishTask(id, 'succeeded', 'done');
    const services = { db, requireOpen: () => {} };
    await writeFile(join(tree.target, 'a'), 'auto\n');
    const [card] = await taskChanges(id, new Request('http://localhost'), services);
    db.updateSettings({ autoDeleteMergedWorktree: true });
    const [merged] = await postChange(
      id,
      { action: 'merge', branch: card!.branch, version: card!.version },
      services,
    );
    expect(merged).toMatchObject({ resolved: 'merge', worktreeDeleted: true, canCleanup: false });
    expect(existsSync(tree.target)).toBe(false);
  } finally {
    db.close();
  }
});

test.each(['commit-msg', 'pre-merge-commit'])(
  'a merge rejected by the %s hook leaves the original branch as it was',
  async (hook) => {
    const tree = await setup();
    await writeFile(join(tree.target, 'new.txt'), 'agent');
    await writeFile(join(tree.top, 'other'), 'moved on');
    await git(tree.top, 'add', '.');
    await git(tree.top, 'commit', '-m', 'moved on');
    const path = join(tree.top, '.git', 'hooks', hook);
    await mkdir(join(tree.top, '.git', 'hooks'), { recursive: true });
    await writeFile(path, '#!/bin/sh\necho rejected >&2\nexit 1\n', { mode: 0o755 });
    const card = await reviewChanges(tree);
    const merge = () =>
      reviewChanges(tree, { action: 'merge', branch: card.branch, version: card.version });

    await expectOfficeError(merge(), 409, 'rejected');
    expect(await git(tree.top, 'status', '--porcelain')).toBe('');
    expect(existsSync(join(tree.top, '.git', 'MERGE_HEAD'))).toBe(false);

    await rm(path);
    expect((await merge()).resolved).toBe('merge');
  },
);

const commitFile = async (repo: string, name: string, text: string) => {
  await git(repo, 'config', 'user.name', 'tester');
  await git(repo, 'config', 'user.email', 'test@example.com');
  await writeFile(join(repo, name), text);
  await git(repo, 'add', name);
  await git(repo, 'commit', '-m', name);
};

test('a repository made inside the worktree is shown and refuses the merge (#249)', async () => {
  const tree = await setup();
  const tool = join(tree.target, 'tool');
  await mkdir(tool);
  await git(tool, 'init', '-b', 'main');
  await commitFile(tool, 'code.ts', 'export {};\n');
  const card = await reviewChanges(tree);
  expect(card.files).toEqual(['tool']);
  const shown = await reviewChanges(tree, { ...card, action: 'preview' });
  expect(shown.preview?.files[0]?.patch).toContain('+Subproject commit');
  await expect(
    reviewChanges(tree, { ...card, action: 'merge' }, { autoDelete: true }),
  ).rejects.toThrow('tool は別の Git リポジトリ');
  expect(existsSync(join(tool, 'code.ts'))).toBe(true);
  expect(await git(tree.top, 'ls-files')).toBe('a\n');
  // Its files belong to the worktree once it is no longer a repository of its own.
  await rm(join(tool, '.git'), { recursive: true });
  const plain = await reviewChanges(tree);
  await reviewChanges(tree, { ...plain, action: 'merge' });
  expect(await readFile(join(tree.top, 'tool', 'code.ts'), 'utf8')).toBe('export {};\n');
});

/** A merged worktree with its submodule `lib` checked out. */
const setupSubmodule = async () => {
  const lib = await initRepo();
  const repo = await initRepo();
  const allowFile = ['-c', 'protocol.file.allow=always'];
  await git(repo, ...allowFile, 'submodule', 'add', lib, 'lib');
  await git(repo, 'commit', '-m', 'lib');
  const { worktrees } = await checkoutWorktrees([repo], join(root, 'trees'));
  const tree = worktrees[0]!;
  await git(tree.target, ...allowFile, 'submodule', 'update', '--init');
  await commitFile(tree.target, 'a', 'merged\n');
  const card = await reviewChanges(tree);
  const merge = (autoDelete: boolean) =>
    reviewChanges(tree, { ...card, action: 'merge' }, { autoDelete });
  return { tree, merge, sub: join(tree.target, 'lib') };
};

test('a merged worktree with a checked-out submodule can be deleted (#250)', async () => {
  const { tree, merge } = await setupSubmodule();
  expect(await merge(true)).toMatchObject({ resolved: 'merge', worktreeDeleted: true });
  expect(existsSync(tree.target)).toBe(false);
});

test('work held only by a submodule keeps its merged worktree (#249)', async () => {
  const { tree, merge, sub } = await setupSubmodule();
  await writeFile(join(sub, 'draft'), 'x');
  expect(await merge(true)).toMatchObject({ canCleanup: false, worktreeDeleted: false });
  tree.resolved = 'merge';
  await rm(join(sub, 'draft'));
  expect(await reviewChanges(tree)).toMatchObject({ canCleanup: true });
  // A commit on a branch the submodule is not on leaves its pointer and its status unchanged.
  const start = (await git(sub, 'rev-parse', 'HEAD')).trim();
  await git(sub, 'switch', '-c', 'local');
  await commitFile(sub, 'kept', 'x');
  await git(sub, 'switch', '--detach', start);
  expect(await git(tree.target, 'status', '--porcelain')).toBe('');
  expect(await reviewChanges(tree)).toMatchObject({ canCleanup: false });
  await git(sub, 'branch', '-D', 'local');
  expect(await reviewChanges(tree)).toMatchObject({ canCleanup: true });
  // A stash is on no branch and leaves the status unchanged too.
  await writeFile(join(sub, 'a'), 'stashed\n');
  await git(sub, 'stash');
  expect(await git(sub, 'status', '--porcelain')).toBe('');
  expect(await reviewChanges(tree)).toMatchObject({ canCleanup: false });
  expect(existsSync(sub)).toBe(true);
});

test('one repository on another branch does not hide the others, and says where it is', async () => {
  const db = openOfficeDb();
  try {
    const repos = [await initRepo(), await initRepo()];
    const [moved, kept] = (await checkoutWorktrees(repos, join(root, 'trees'))).worktrees;
    const { id } = db.createTask({ title: 't', prompt: 'p', agentId: 'agent-demo' });
    db.saveWorktrees(id, [moved!, kept!]);
    await git(moved!.target, 'switch', '-c', 'feature/x');
    await writeFile(join(kept!.target, 'a'), 'changed\n');
    db.finishTask(id, 'succeeded', 'done');
    const cards = await taskChanges(id, new Request('http://localhost'), {
      db,
      requireOpen: () => {},
    });
    const cardOf = (branch: string) => cards.find((card) => card.branch === branch);
    expect(cardOf(moved!.branch)).toMatchObject({ files: [], version: '' });
    expect(cardOf(moved!.branch)?.error).toContain('feature/x');
    expect(cardOf(kept!.branch)?.files).toEqual(['a']);
    expect(cardOf(kept!.branch)?.error).toBeUndefined();
  } finally {
    db.close();
  }
});

test('what is only staged is reviewed and merged: untracking a file and adding an ignored one', async () => {
  const repo = await initRepo();
  await writeFile(join(repo, 'built.js'), 'built\n');
  await git(repo, 'add', 'built.js');
  await git(repo, 'commit', '-m', 'built');
  const tree = (await checkoutWorktrees([repo], join(root, 'trees'))).worktrees[0]!;
  await writeFile(join(tree.target, '.gitignore'), 'built.js\nforced.js\n');
  await git(tree.target, 'rm', '--cached', 'built.js');
  await writeFile(join(tree.target, 'forced.js'), 'forced\n');
  await git(tree.target, 'add', '-f', 'forced.js');
  const before = await git(tree.target, 'status', '--porcelain');

  const card = await reviewChanges(tree);
  expect(card.files).toEqual(['.gitignore', 'built.js', 'forced.js']);
  expect(await git(tree.target, 'status', '--porcelain')).toBe(before);
  const merged = await reviewChanges(tree, { ...card, action: 'merge' });
  expect((await git(repo, 'ls-files')).trim().split('\n')).toEqual([
    '.gitignore',
    'a',
    'forced.js',
  ]);
  // The untracked file is ignored now, so deleting asks about it.
  expect(merged.ignored).toEqual(['built.js']);
});

test('changes merged in from a newer original branch are not shown as the agent work', async () => {
  const tree = await setup();
  await writeFile(join(tree.top, 'upstream'), 'theirs\n');
  await git(tree.top, 'add', '.');
  await git(tree.top, 'commit', '-m', 'upstream');
  await git(tree.target, 'merge', 'main');
  await writeFile(join(tree.target, 'mine'), 'mine\n');
  expect((await reviewChanges(tree)).files).toEqual(['mine']);
  await git(tree.target, 'add', '.');
  await git(tree.target, 'commit', '-m', 'mine');
  const card = await reviewChanges(tree);
  expect(card).toMatchObject({ files: ['mine'], additions: 1 });
  const { preview } = await reviewChanges(tree, { ...card, action: 'preview' });
  expect(preview?.files.map(({ file }) => file)).toEqual(['mine']);
  await reviewChanges(tree, { ...card, action: 'merge' });
  expect((await git(tree.top, 'ls-files')).trim().split('\n')).toEqual(['a', 'mine', 'upstream']);
});

test('a repository without a commit is named, with what to do about it', async () => {
  const tree = await setup();
  await mkdir(join(tree.target, 'app'));
  await git(join(tree.target, 'app'), 'init');
  await writeFile(join(tree.target, 'app', 'index.js'), 'x\n');
  await expectOfficeError(reviewChanges(tree), 409, 'app は、まだコミットのない Git リポジトリ');
});

test('a snapshot neither waits for nor blocks another git using the same index', async () => {
  const tree = await setup();
  const { stdout } = await gitAsync(['-C', tree.target, 'rev-parse', '--git-path', 'index']);
  const lock = `${stdout.trim()}.lock`;
  await writeFile(join(tree.target, 'a'), 'after!\n');
  await writeFile(lock, '');
  const hash = await snapshotWorktree(tree.target);
  await rm(lock);
  expect(await git(tree.target, 'show', `${hash}:a`)).toBe('after!\n');
});

test('a snapshot sees a change of the same size made right after staging', async () => {
  const tree = await setup();
  for (let index = 0; index < 10; index += 1) {
    await writeFile(join(tree.target, 'a'), `one ${index}\n`);
    await git(tree.target, 'add', 'a');
    await writeFile(join(tree.target, 'a'), `two ${index}\n`);
    const hash = await snapshotWorktree(tree.target);
    expect(await git(tree.target, 'show', `${hash}:a`)).toBe(`two ${index}\n`);
  }
});

const mergedTree = async () => {
  const tree = await setup();
  await writeFile(join(tree.target, 'b'), 'work\n');
  await reviewChanges(tree, { ...(await reviewChanges(tree)), action: 'merge' });
  tree.resolved = 'merge'; // The route persists this via markWorktreeMerged.
  return tree;
};

test('work whose merge was undone is unmerged again: kept, listed and mergeable (#273)', async () => {
  const tree = await mergedTree();
  await git(tree.top, 'reset', '--hard', 'HEAD~1');

  await expect(
    reviewChanges({ ...tree }, { branch: tree.branch, version: '', action: 'cleanup' }),
  ).rejects.toThrow('マージ済みの worktree だけ');
  expect(existsSync(tree.target)).toBe(true);

  const card = await reviewChanges(tree);
  expect(card.resolved).toBeUndefined();
  expect(card.files).toEqual(['b']);
  await reviewChanges(tree, { ...card, action: 'merge' });
  expect(await readFile(join(tree.top, 'b'), 'utf8')).toBe('work\n');
});

test('discarding work whose merge was undone is recorded as discarded (#273)', async () => {
  const db = openOfficeDb();
  try {
    const tree = await setup();
    await writeFile(join(tree.target, 'b'), 'work\n');
    const task = db.createTask({ title: 'A', prompt: 'p', agentId: 'agent-demo' });
    db.saveWorktrees(task.id, [tree]);
    db.finishTask(task.id, 'succeeded', 'done');
    const services = { db, requireOpen: () => {} };
    const read = async () =>
      (await taskChanges(task.id, new Request('http://localhost'), services))[0]!;
    const { branch, version } = await read();
    await postChange(task.id, { action: 'merge', branch, version }, services);
    expect((await read()).resolved).toBe('merge');

    await git(tree.top, 'reset', '--hard', 'HEAD~1');
    const undone = await read();
    await postChange(task.id, { action: 'discard', branch, version: undone.version }, services);
    expect((await read()).resolved).toBe('discard');
  } finally {
    db.close();
  }
});

test('a merge rewritten by a rebase still counts when the branch holds its changes (#273)', async () => {
  const tree = await mergedTree();
  await git(tree.top, 'commit', '--amend', '-m', 'rewritten');
  const canTell = (await detectGitVersion()).supported;
  expect((await reviewChanges(tree)).resolved).toBe(canTell ? 'merge' : undefined);
});

test.each([
  ['merge.ff', 'only'],
  ['branch.main.mergeoptions', '--squash'],
  ['branch.main.mergeoptions', '--no-commit --no-ff'],
])('a merge is committed whatever %s=%s says (#276)', async (key, value) => {
  const tree = await setup();
  await writeFile(join(tree.target, 'b'), 'work\n');
  await git(tree.top, 'commit', '--allow-empty', '-m', 'main moved on');
  await git(tree.top, 'config', key, value);
  const merged = await reviewChanges(tree, { ...(await reviewChanges(tree)), action: 'merge' });
  expect(merged).toMatchObject({ resolved: 'merge', canCleanup: true });
  expect(await git(tree.top, 'show', 'HEAD:b')).toBe('work\n');
  expect(await git(tree.top, 'status', '--porcelain')).toBe('');
});
