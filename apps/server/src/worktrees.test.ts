import { afterAll, describe, expect, test } from 'bun:test';
import { existsSync, writeFileSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, realpath, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ProjectWorktree } from '@agents-office-app/domain';
import { OfficeError } from './db/error.ts';
import { openOfficeDb } from './db/open-db.ts';
import { canonicalPath } from './db/tasks.ts';
import { createOfficeServer } from './http/create-server.ts';
import { taskChanges } from './http/routes/changes.ts';
import { checkoutWorktrees, gitAsync } from './projects/git.ts';
import { reviewChanges } from './projects/changes.ts';
import {
  bulkCleanupMergedWorktrees,
  createProjectWorktreePr,
  deleteProjectWorktree,
  listProjectWorktrees,
  openProjectWorktree,
  parseWorktreeListPorcelain,
  pickGitHubRemote,
  readLastActivityAt,
  staleMergedWorktrees,
} from './projects/worktrees.ts';

const root = await realpath(await mkdtemp(join(tmpdir(), 'worktrees-test-')));
afterAll(() => rm(root, { recursive: true, force: true }));

const git = async (cwd: string, ...args: string[]) => {
  const result = await gitAsync(['-C', cwd, ...args]);
  if (!result.success) throw new Error(result.stderr);
  return result.stdout;
};

const initRepo = async (opts: { githubRemote?: boolean } = {}) => {
  const base = join(root, crypto.randomUUID());
  const repo = join(base, 'repo');
  await mkdir(repo, { recursive: true });
  await git(repo, 'init', '-b', 'main');
  await git(repo, 'config', 'user.name', 'tester');
  await git(repo, 'config', 'user.email', 'test@example.com');
  await writeFile(join(repo, 'README.md'), 'hello\n');
  await git(repo, 'add', 'README.md');
  await git(repo, 'commit', '-m', 'init');

  let remoteBare: string | null = null;
  if (opts.githubRemote) {
    // Path contains github.com/ so inspectDirectory and pickGitHubRemote treat it as a GitHub remote
    // while git push operates against a real local bare repository.
    remoteBare = join(base, 'github.com', 'org', 'repo.git');
    await mkdir(remoteBare, { recursive: true });
    await git(remoteBare, 'init', '--bare');
    await git(repo, 'remote', 'add', 'origin', remoteBare);
    await git(repo, 'push', '-u', 'origin', 'main');
  }
  return { repo, remoteBare, treesDir: join(base, 'trees') };
};

describe('worktree parsing helpers', () => {
  test('parses porcelain worktree list blocks', () => {
    const output = [
      'worktree /repo/main',
      'HEAD 1111111',
      'branch refs/heads/main',
      '',
      'worktree /trees/repo-abcd',
      'HEAD 2222222',
      'branch refs/heads/agents-office/repo-abcd',
      '',
      'worktree /trees/detached',
      'HEAD 3333333',
      'detached',
    ].join('\n');
    expect(parseWorktreeListPorcelain(output)).toEqual([
      { target: '/repo/main', branch: 'main' },
      { target: '/trees/repo-abcd', branch: 'agents-office/repo-abcd' },
      { target: '/trees/detached', branch: '' },
    ]);
  });

  test('prefers origin when picking a GitHub remote', () => {
    const output = [
      'upstream\tgit@github.com:org/repo.git (fetch)',
      'upstream\tgit@github.com:org/repo.git (push)',
      'origin\thttps://github.com/me/repo.git (fetch)',
      'origin\thttps://github.com/me/repo.git (push)',
    ].join('\n');
    expect(pickGitHubRemote(output)).toBe('origin');
    expect(pickGitHubRemote('upstream\tgit@github.com:org/repo.git (push)\n')).toBe('upstream');
    expect(pickGitHubRemote('origin\thttps://gitlab.com/me/repo.git (push)\n')).toBeNull();
  });
});

describe('project worktree management', () => {
  test('lists worktrees with branch, linked tasks, dirty status, ahead/behind, and inUse', async () => {
    const db = openOfficeDb();
    try {
      const { repo, treesDir } = await initRepo({ githubRemote: true });
      const project = await db.createProject({
        name: 'demo',
        directories: [repo],
        useWorktree: true,
      });
      const { worktrees } = await checkoutWorktrees([repo], treesDir);
      const tree = worktrees[0]!;

      const task = db.createTask({
        title: '機能追加',
        prompt: 'implement',
        agentId: 'agent-demo',
        projectId: project.id,
        workspacePath: tree.target,
      });
      db.saveWorktrees(task.id, [tree]);

      // Initially active (inUse), clean, 0 ahead / 0 behind.
      let list = await listProjectWorktrees(project, db.listTasksForWorktrees(), db.worktreesInUse);
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({
        target: await realpath(tree.target),
        branch: tree.branch,
        original: 'main',
        dirty: false,
        ahead: 0,
        behind: 0,
        github: true,
        inUse: true,
      });
      expect(list[0]!.tasks).toHaveLength(1);
      expect(list[0]!.tasks[0]).toMatchObject({ id: task.id, title: '機能追加', status: 'queued' });

      // Add a commit on the worktree, a commit on main, and an uncommitted file on the worktree.
      await writeFile(join(tree.target, 'feature.txt'), 'feat\n');
      await git(tree.target, 'add', 'feature.txt');
      await git(tree.target, 'commit', '-m', 'add feature');
      await writeFile(join(tree.target, 'untracked.txt'), 'wip\n');

      await writeFile(join(repo, 'main.txt'), 'main\n');
      await git(repo, 'add', 'main.txt');
      await git(repo, 'commit', '-m', 'main change');

      db.finishTask(task.id, 'succeeded', 'done');

      list = await listProjectWorktrees(project, db.listTasksForWorktrees(), db.worktreesInUse);
      expect(list[0]).toMatchObject({
        dirty: true,
        ahead: 1,
        behind: 1,
        inUse: false,
      });
    } finally {
      db.close();
    }
  });

  test('discovers pre-#79 worktrees without tasks.worktrees column and links by workspacePath', async () => {
    const db = openOfficeDb();
    try {
      const { repo, treesDir } = await initRepo();
      const project = await db.createProject({
        name: 'legacy',
        directories: [repo],
        useWorktree: true,
      });
      const { worktrees } = await checkoutWorktrees([repo], treesDir);
      const tree = worktrees[0]!;

      const legacyTask = db.createTask({
        title: '古い依頼',
        prompt: 'old',
        agentId: 'agent-demo',
        projectId: project.id,
        workspacePath: tree.target,
      });
      // Do NOT call db.saveWorktrees(legacyTask.id, ...)
      const list = await listProjectWorktrees(
        project,
        db.listTasksForWorktrees(),
        db.worktreesInUse,
      );
      expect(list).toHaveLength(1);
      expect(list[0]!.branch).toBe(tree.branch);
      expect(list[0]!.original).toBe('');
      expect(list[0]!.ahead).toBeNull();
      expect(list[0]!.behind).toBeNull();
      expect(list[0]!.inUse).toBe(true);
      expect(list[0]!.tasks.map((t) => t.id)).toEqual([legacyTask.id]);
    } finally {
      db.close();
    }
  });

  test('does not drop commits of a worktree whose original branch is unknown without force (#133)', async () => {
    const db = openOfficeDb();
    try {
      const { repo, treesDir } = await initRepo();
      const project = await db.createProject({
        name: 'unknown-base',
        directories: [repo],
        useWorktree: true,
      });
      const { worktrees } = await checkoutWorktrees([repo], treesDir);
      const tree = worktrees[0]!;
      // No task / saveWorktrees -> the original branch is unknown, so ahead is null.
      const remove = (force = false) =>
        deleteProjectWorktree(
          project,
          tree.target,
          db.listTasksForWorktrees(),
          db.worktreesInUse,
          db.markWorktreeDiscarded,
          force,
        );

      await writeFile(join(tree.target, 'only-here.txt'), 'unpushed work');
      await git(tree.target, 'add', 'only-here.txt');
      await git(tree.target, 'commit', '-m', 'only on the worktree branch');
      const [listed] = await listProjectWorktrees(
        project,
        db.listTasksForWorktrees(),
        db.worktreesInUse,
      );
      expect(listed!.ahead).toBeNull();
      expect(listed!.unreachable).toBe(1);

      await expect(remove()).rejects.toThrow('未コミットの変更か未マージのコミットがあります');
      expect(existsSync(tree.target)).toBe(true);
      expect((await git(repo, 'branch', '--list', tree.branch)).trim()).not.toBe('');

      await remove(true);
      expect(existsSync(tree.target)).toBe(false);
      expect((await git(repo, 'branch', '--list', tree.branch)).trim()).toBe('');
    } finally {
      db.close();
    }
  });

  test('does not drop Git-ignored files of an unmerged worktree without force', async () => {
    const db = openOfficeDb();
    try {
      const { repo, treesDir } = await initRepo();
      const project = await db.createProject({
        name: 'unmerged-ignored',
        directories: [repo],
        useWorktree: true,
      });
      const { worktrees } = await checkoutWorktrees([repo], treesDir);
      const { target } = worktrees[0]!;
      await writeFile(join(repo, '.git', 'info', 'exclude'), 'out/\n');
      await mkdir(join(target, 'out'));
      await writeFile(join(target, 'out', 'report.md'), 'the only copy');
      const remove = (force = false) =>
        deleteProjectWorktree(
          project,
          target,
          db.listTasksForWorktrees(),
          db.worktreesInUse,
          db.markWorktreeDiscarded,
          force,
        );

      const [listed] = await listProjectWorktrees(project, [], () => false);
      expect(listed).toMatchObject({ dirty: false, ignored: ['out/'] });
      await expect(remove()).rejects.toThrow('Git の管理対象外');
      expect(existsSync(join(target, 'out', 'report.md'))).toBe(true);
      await remove(true);
      expect(existsSync(target)).toBe(false);
    } finally {
      db.close();
    }
  });

  const withTree = async (
    check: (context: {
      repo: string;
      tree: Awaited<ReturnType<typeof checkoutWorktrees>>['worktrees'][number];
      list: () => ReturnType<typeof listProjectWorktrees>;
      remove: (force?: boolean) => Promise<void>;
    }) => Promise<void>,
  ) => {
    const db = openOfficeDb();
    try {
      const { repo, treesDir } = await initRepo();
      const project = await db.createProject({ name: 'p', directories: [repo], useWorktree: true });
      const tree = (await checkoutWorktrees([repo], treesDir)).worktrees[0]!;
      const { id } = db.createTask({
        title: 't',
        prompt: 'p',
        agentId: 'agent-demo',
        projectId: project.id,
        workspacePath: tree.target,
      });
      db.saveWorktrees(id, [tree]);
      db.finishTask(id, 'succeeded', 'done');
      await check({
        repo,
        tree,
        list: () => listProjectWorktrees(project, db.listTasksForWorktrees(), db.worktreesInUse),
        remove: (force = false) =>
          deleteProjectWorktree(
            project,
            tree.target,
            db.listTasksForWorktrees(),
            db.worktreesInUse,
            db.markWorktreeDiscarded,
            force,
          ),
      });
    } finally {
      db.close();
    }
  };

  test('counts new files as work to lose even when git is set not to show them', () =>
    withTree(async ({ tree, list, remove }) => {
      await git(tree.target, 'config', 'status.showUntrackedFiles', 'no');
      await writeFile(join(tree.target, 'new.txt'), 'only here');
      expect((await list())[0]!.dirty).toBe(true);
      await expect(remove()).rejects.toThrow('未コミットの変更');
      expect(existsSync(join(tree.target, 'new.txt'))).toBe(true);
      await remove(true);
      expect(existsSync(tree.target)).toBe(false);
    }));

  test('deletes a worktree the agent moved to a branch of its own, keeping that branch', () =>
    withTree(async ({ repo, tree, list, remove }) => {
      await git(tree.target, 'switch', '-c', 'feature/x');
      await writeFile(join(tree.target, 'new.txt'), 'x');
      await git(tree.target, 'add', '.');
      await git(tree.target, 'commit', '-m', 'work');
      expect((await list())[0]!.ahead).toBe(1);
      await expect(remove()).rejects.toThrow('未マージのコミット');
      await remove(true);
      expect(existsSync(tree.target)).toBe(false);
      expect(await git(repo, 'branch', '--list', 'feature/x')).toContain('feature/x');
      expect((await git(repo, 'branch', '--list', tree.branch)).trim()).toBe('');
    }));

  test('keeps the dedicated branch when only it holds commits and another one is checked out', () =>
    withTree(async ({ repo, tree, remove }) => {
      await writeFile(join(tree.target, 'new.txt'), 'x');
      await git(tree.target, 'add', '.');
      await git(tree.target, 'commit', '-m', 'work nobody was told about');
      await git(tree.target, 'switch', '-c', 'other', 'main');
      await remove();
      expect(existsSync(tree.target)).toBe(false);
      expect(await git(repo, 'branch', '--list', tree.branch)).toContain(tree.branch);
    }));

  test('deletes a worktree with an unknown original branch when every commit is on another branch (#133)', async () => {
    const db = openOfficeDb();
    try {
      const { repo, treesDir } = await initRepo();
      const project = await db.createProject({
        name: 'unknown-base-clean',
        directories: [repo],
        useWorktree: true,
      });
      const { worktrees } = await checkoutWorktrees([repo], treesDir);
      const tree = worktrees[0]!;

      const [listedClean] = await listProjectWorktrees(
        project,
        db.listTasksForWorktrees(),
        db.worktreesInUse,
      );
      expect(listedClean!.ahead).toBeNull();
      expect(listedClean!.unreachable).toBe(0);

      await deleteProjectWorktree(
        project,
        tree.target,
        db.listTasksForWorktrees(),
        db.worktreesInUse,
        db.markWorktreeDiscarded,
      );
      expect(existsSync(tree.target)).toBe(false);
    } finally {
      db.close();
    }
  });

  test('reports unreachable count for unknown-base worktrees and drops to 0 after push (#150)', async () => {
    const db = openOfficeDb();
    try {
      const { repo, treesDir } = await initRepo({ githubRemote: true });
      const project = await db.createProject({
        name: 'unknown-base-pushed',
        directories: [repo],
        useWorktree: true,
      });
      // Known-base worktree omits `unreachable`.
      const knownTree = (await checkoutWorktrees([repo], treesDir)).worktrees[0]!;
      const knownTask = db.createTask({
        title: '記録済み依頼',
        prompt: 'p',
        agentId: 'agent-demo',
        projectId: project.id,
        workspacePath: knownTree.target,
      });
      db.saveWorktrees(knownTask.id, [knownTree]);
      db.finishTask(knownTask.id, 'succeeded', 'ok');

      // Unknown-base worktree (unrecorded in DB).
      const unknownTree = (await checkoutWorktrees([repo], treesDir)).worktrees[0]!;

      const listByBranch = async (branch: string) => {
        const list = await listProjectWorktrees(
          project,
          db.listTasksForWorktrees(),
          db.worktreesInUse,
        );
        return list.find((item) => item.branch === branch)!;
      };

      expect((await listByBranch(knownTree.branch)).ahead).toBe(0);
      expect((await listByBranch(knownTree.branch)).unreachable).toBeUndefined();

      // Before any commits on unknown-base worktree -> unreachable is 0.
      expect((await listByBranch(unknownTree.branch)).ahead).toBeNull();
      expect((await listByBranch(unknownTree.branch)).unreachable).toBe(0);

      // Add 2 unpushed commits -> unreachable is 2.
      await writeFile(join(unknownTree.target, 'a.txt'), 'a\n');
      await git(unknownTree.target, 'add', 'a.txt');
      await git(unknownTree.target, 'commit', '-m', 'commit a');
      await writeFile(join(unknownTree.target, 'b.txt'), 'b\n');
      await git(unknownTree.target, 'add', 'b.txt');
      await git(unknownTree.target, 'commit', '-m', 'commit b');

      expect((await listByBranch(unknownTree.branch)).unreachable).toBe(2);

      // Push via PR creation -> commits are now on remote, so unreachable drops to 0.
      await createProjectWorktreePr(
        project,
        { target: unknownTree.target, title: 'Pushed PR' },
        db.listTasksForWorktrees(),
        db.worktreesInUse,
        async () => ({
          success: true,
          stdout: 'https://github.com/org/repo/pull/150\n',
          stderr: '',
        }),
      );

      const afterPush = await listByBranch(unknownTree.branch);
      expect(afterPush.ahead).toBeNull();
      expect(afterPush.unreachable).toBe(0);
      expect(afterPush.dirty).toBe(false);

      // Deletion succeeds without force once pushed.
      await deleteProjectWorktree(
        project,
        unknownTree.target,
        db.listTasksForWorktrees(),
        db.worktreesInUse,
        db.markWorktreeDiscarded,
      );
      expect(existsSync(unknownTree.target)).toBe(false);
    } finally {
      db.close();
    }
  });

  test.each(['untracked', 'ignored', 'committed'] as const)(
    'protects a %s change after the initial worktree deletion check',
    async (kind) => {
      const db = openOfficeDb();
      try {
        const { repo, treesDir } = await initRepo();
        if (kind === 'ignored') {
          await writeFile(join(repo, '.gitignore'), 'late-edit.txt\n');
          await git(repo, 'add', '.gitignore');
          await git(repo, 'commit', '-m', 'ignore fixture');
        }
        const project = await db.createProject({
          name: 'race',
          directories: [repo],
          useWorktree: true,
        });
        const { worktrees } = await checkoutWorktrees([repo], treesDir);
        const tree = worktrees[0]!;
        const task = db.createTask({
          title: '作業',
          prompt: 'p',
          agentId: 'agent-demo',
          projectId: project.id,
          workspacePath: tree.target,
        });
        db.saveWorktrees(task.id, [tree]);
        db.finishTask(task.id, 'succeeded', 'ok');
        const edited = join(tree.target, 'late-edit.txt');
        let calls = 0;
        const isInUse = (target: string) => {
          // The first call is while listing the tree; the second follows the completed safety check.
          if (++calls === 2) {
            writeFileSync(edited, 'do not lose this file');
            if (kind === 'committed') {
              expect(
                Bun.spawnSync(['git', '-C', tree.target, 'add', 'late-edit.txt']).exitCode,
              ).toBe(0);
              expect(
                Bun.spawnSync(['git', '-C', tree.target, 'commit', '-m', 'late commit']).exitCode,
              ).toBe(0);
            }
          }
          return db.worktreesInUse(target);
        };
        await expect(
          deleteProjectWorktree(
            project,
            tree.target,
            db.listTasksForWorktrees(),
            isInUse,
            db.markWorktreeDiscarded,
          ),
        ).rejects.toThrow(kind === 'ignored' ? 'Git の管理対象外' : '未コミットの変更');
        expect(existsSync(edited)).toBe(true);
        expect((await git(repo, 'branch', '--list', tree.branch)).trim()).not.toBe('');
      } finally {
        db.close();
      }
    },
  );

  test.each(['plain', 'merged', 'plain-list-fails', 'merged-list-fails'] as const)(
    'preserves a branch reattached after %s worktree removal',
    async (kind) => {
      const db = openOfficeDb();
      const oldPath = process.env.PATH;
      try {
        const { repo, treesDir } = await initRepo();
        const project = await db.createProject({
          name: 'reattach',
          directories: [repo],
          useWorktree: true,
        });
        const tree = (await checkoutWorktrees([repo], treesDir)).worktrees[0]!;
        const task = db.createTask({
          title: '作業',
          prompt: 'p',
          agentId: 'agent-demo',
          projectId: project.id,
          workspacePath: tree.target,
        });
        db.saveWorktrees(task.id, [tree]);
        db.finishTask(task.id, 'succeeded', 'ok');
        if (kind.startsWith('merged')) {
          await writeFile(join(tree.target, 'README.md'), 'merged\n');
          const card = await reviewChanges(tree);
          await reviewChanges(tree, { ...card, action: 'merge' });
          db.markWorktreeMerged(tree.target, tree.mergedCommit!);
        }
        const head = (await git(tree.target, 'rev-parse', 'HEAD')).trim();
        const reattached = join(treesDir, 'reattached');
        const bin = await mkdtemp(join(root, 'reattach-git-'));
        const realGit = Bun.which('git')!;
        const wrapper = join(bin, 'git');
        const failList = kind.endsWith('list-fails');
        const failCheck = failList
          ? `if [ "$3" = worktree ] && [ "$4" = list ] && [ -d ${JSON.stringify(reattached)} ]; then exit 1; fi\n`
          : '';
        await writeFile(
          wrapper,
          `#!/bin/sh\n${failCheck}if [ "$3" = worktree ] && [ "$4" = remove ]; then\n  ${JSON.stringify(realGit)} "$@" || exit $?\n  ${JSON.stringify(realGit)} -C "$2" worktree add ${JSON.stringify(reattached)} ${JSON.stringify(tree.branch)} >&2 || exit $?\n  exit 0\nfi\nexec ${JSON.stringify(realGit)} "$@"\n`,
        );
        await chmod(wrapper, 0o755);
        process.env.PATH = bin + ':' + (oldPath ?? '');
        await expect(
          deleteProjectWorktree(
            project,
            tree.target,
            db.listTasksForWorktrees(),
            db.worktreesInUse,
            db.markWorktreeDiscarded,
          ),
        ).rejects.toThrow(failList ? 'worktree の使用状況を確認できません' : '別の worktree');
        expect(existsSync(reattached)).toBe(true);
        expect((await git(reattached, 'rev-parse', 'HEAD')).trim()).toBe(head);
        expect((await git(repo, 'branch', '--list', tree.branch)).trim()).not.toBe('');
      } finally {
        if (oldPath === undefined) delete process.env.PATH;
        else process.env.PATH = oldPath;
        db.close();
      }
    },
  );

  test('blocks deleting in-use worktrees and removes unused worktree + branch', async () => {
    const db = openOfficeDb();
    try {
      const { repo, treesDir } = await initRepo();
      const project = await db.createProject({
        name: 'del',
        directories: [repo],
        useWorktree: true,
      });
      const { worktrees } = await checkoutWorktrees([repo], treesDir);
      const tree = worktrees[0]!;
      const task = db.createTask({
        title: '作業中',
        prompt: 'p',
        agentId: 'agent-demo',
        projectId: project.id,
        workspacePath: tree.target,
      });
      db.saveWorktrees(task.id, [tree]);

      // In-use -> 409
      await expect(
        deleteProjectWorktree(
          project,
          tree.target,
          db.listTasksForWorktrees(),
          db.worktreesInUse,
          db.markWorktreeDiscarded,
        ),
      ).rejects.toThrow('進行中の依頼が使用しているため削除できません');

      // Unknown target -> 404
      await expect(
        deleteProjectWorktree(
          project,
          join(treesDir, 'nonexistent'),
          db.listTasksForWorktrees(),
          db.worktreesInUse,
          db.markWorktreeDiscarded,
        ),
      ).rejects.toThrow('worktree が見つかりません');

      // Finish task -> uncommitted changes block deletion unless forced (#100)
      db.finishTask(task.id, 'succeeded', 'ok');
      await writeFile(join(tree.target, 'unsaved.txt'), 'work in progress');
      await expect(
        deleteProjectWorktree(
          project,
          tree.target,
          db.listTasksForWorktrees(),
          db.worktreesInUse,
          db.markWorktreeDiscarded,
        ),
      ).rejects.toThrow('未コミットの変更か未マージのコミットがあります');
      expect(existsSync(tree.target)).toBe(true);

      // Forced -> delete succeeds
      await deleteProjectWorktree(
        project,
        tree.target,
        db.listTasksForWorktrees(),
        db.worktreesInUse,
        db.markWorktreeDiscarded,
        true,
      );

      expect(existsSync(tree.target)).toBe(false);
      expect((await git(repo, 'branch', '--list', tree.branch)).trim()).toBe('');
      expect(db.getWorktrees(task.id)[0]?.resolved).toBe('discard');
      expect(
        await listProjectWorktrees(project, db.listTasksForWorktrees(), db.worktreesInUse),
      ).toEqual([]);
    } finally {
      db.close();
    }
  });

  test('opens worktree in Finder or editor using injected launcher', async () => {
    const db = openOfficeDb();
    try {
      const { repo, treesDir } = await initRepo();
      const project = await db.createProject({
        name: 'open',
        directories: [repo],
        useWorktree: true,
      });
      const { worktrees } = await checkoutWorktrees([repo], treesDir);
      const tree = worktrees[0]!;
      const task = db.createTask({
        title: 't',
        prompt: 'p',
        agentId: 'agent-demo',
        projectId: project.id,
        workspacePath: tree.target,
      });
      db.saveWorktrees(task.id, [tree]);

      const opened: Array<{ app: string; target: string }> = [];
      const launcher = async (app: 'finder' | 'editor', target: string) => {
        opened.push({ app, target });
      };

      await openProjectWorktree(
        project,
        tree.target,
        'finder',
        db.listTasksForWorktrees(),
        db.worktreesInUse,
        launcher,
      );
      await openProjectWorktree(
        project,
        tree.target,
        'editor',
        db.listTasksForWorktrees(),
        db.worktreesInUse,
        launcher,
      );
      expect(opened).toEqual([
        { app: 'finder', target: await realpath(tree.target) },
        { app: 'editor', target: await realpath(tree.target) },
      ]);
    } finally {
      db.close();
    }
  });

  test('validates PR preconditions and pushes branch + creates PR via gh', async () => {
    const db = openOfficeDb();
    try {
      // Non-GitHub repo -> 409
      const nonGh = await initRepo({ githubRemote: false });
      const nonGhProject = await db.createProject({
        name: 'local',
        directories: [nonGh.repo],
        useWorktree: true,
      });
      const nonGhTrees = (await checkoutWorktrees([nonGh.repo], nonGh.treesDir)).worktrees;
      const nonGhTask = db.createTask({
        title: 'local task',
        prompt: 'p',
        agentId: 'agent-demo',
        projectId: nonGhProject.id,
        workspacePath: nonGhTrees[0]!.target,
      });
      db.saveWorktrees(nonGhTask.id, nonGhTrees);
      db.finishTask(nonGhTask.id, 'succeeded', 'ok');

      await expect(
        createProjectWorktreePr(
          nonGhProject,
          { target: nonGhTrees[0]!.target },
          db.listTasksForWorktrees(),
          db.worktreesInUse,
        ),
      ).rejects.toThrow('GitHub リポジトリではないため');

      // GitHub repo checks
      const { repo, remoteBare, treesDir } = await initRepo({ githubRemote: true });
      const project = await db.createProject({
        name: 'gh',
        directories: [repo],
        useWorktree: true,
      });
      const { worktrees } = await checkoutWorktrees([repo], treesDir);
      const tree = worktrees[0]!;
      const task = db.createTask({
        title: '新機能の実装',
        prompt: 'p',
        agentId: 'agent-demo',
        projectId: project.id,
        workspacePath: tree.target,
      });
      db.saveWorktrees(task.id, [tree]);

      // In use -> 409
      await expect(
        createProjectWorktreePr(
          project,
          { target: tree.target },
          db.listTasksForWorktrees(),
          db.worktreesInUse,
        ),
      ).rejects.toThrow('進行中の依頼が使用しているため');

      db.finishTask(task.id, 'succeeded', 'ok');

      // 0 ahead commits -> 409
      await expect(
        createProjectWorktreePr(
          project,
          { target: tree.target },
          db.listTasksForWorktrees(),
          db.worktreesInUse,
        ),
      ).rejects.toThrow('先のコミットがない');

      // Dirty worktree -> 409
      await writeFile(join(tree.target, 'change.txt'), 'v1\n');
      await expect(
        createProjectWorktreePr(
          project,
          { target: tree.target },
          db.listTasksForWorktrees(),
          db.worktreesInUse,
        ),
      ).rejects.toThrow('未コミットの変更がある');

      // Commit change -> push & gh pr create succeeds
      await git(tree.target, 'add', 'change.txt');
      await git(tree.target, 'commit', '-m', 'add change');

      const ghCalls: Array<{ cwd: string; args: readonly string[] }> = [];
      const result = await createProjectWorktreePr(
        project,
        { target: tree.target, title: `${'あ'.repeat(199)}😀😀`, body: '本文', draft: true },
        db.listTasksForWorktrees(),
        db.worktreesInUse,
        async (cwd, args) => {
          ghCalls.push({ cwd, args });
          return {
            success: true,
            stdout: 'https://github.com/org/repo/pull/42\n',
            stderr: '',
          };
        },
      );

      expect(result).toEqual({
        url: 'https://github.com/org/repo/pull/42',
        branch: tree.branch,
      });
      // Follow-up work is pushed to the PR that is already open (#277).
      await git(tree.target, 'commit', '--allow-empty', '-m', 'follow-up');
      const again = await createProjectWorktreePr(
        project,
        { target: tree.target },
        db.listTasksForWorktrees(),
        db.worktreesInUse,
        async () => ({
          success: false,
          stdout: '',
          stderr: `a pull request for branch "${tree.branch}" into branch "main" already exists:\nhttps://github.com/org/repo/pull/42`,
        }),
      );
      expect(again).toEqual(result);
      expect(await git(remoteBare!, 'log', '-1', '--format=%s', tree.branch)).toBe('follow-up\n');
      // Verify the branch was genuinely pushed to the bare remote
      const remoteBranch = await git(remoteBare!, 'branch', '--list', tree.branch);
      expect(remoteBranch.trim()).toBe(tree.branch);
      expect(ghCalls).toHaveLength(1);
      expect(ghCalls[0]!.args).toEqual([
        'pr',
        'create',
        '--head',
        tree.branch,
        '--base',
        'main',
        '--title',
        // Cut to 200 characters, never through an emoji (#214).
        `${'あ'.repeat(199)}…`,
        '--body',
        '本文',
        '--draft',
      ]);
    } finally {
      db.close();
    }
  });

  test('HTTP API lists/deletes worktrees and guides retry clearly after deletion', async () => {
    const dbDir = await mkdtemp(join(root, 'http-'));
    const dbPath = join(dbDir, 'office.sqlite');
    const { repo, treesDir } = await initRepo();
    const { worktrees } = await checkoutWorktrees([repo], treesDir);
    const tree = worktrees[0]!;
    const manualTrees = (await checkoutWorktrees([repo], treesDir)).worktrees;
    const manualTree = manualTrees[0]!;

    const db = openOfficeDb(dbPath);
    const project = await db.createProject({
      name: 'http-proj',
      directories: [repo],
      useWorktree: true,
    });
    const failedTask = db.createTask({
      title: '失敗した依頼',
      prompt: 'p',
      agentId: 'agent-demo',
      projectId: project.id,
      workspacePath: tree.target,
    });
    db.saveWorktrees(failedTask.id, [tree]);
    db.finishTask(failedTask.id, 'failed', 'err');

    const manualTask = db.createTask({
      title: '手動削除された依頼',
      prompt: 'p',
      agentId: 'agent-demo',
      projectId: project.id,
      workspacePath: manualTree.target,
    });
    db.saveWorktrees(manualTask.id, [manualTree]);
    db.finishTask(manualTask.id, 'cancelled', null);
    db.close();

    const server = createOfficeServer({ port: 0, token: 'tok', dbPath });
    const api = (path: string, method = 'GET', body?: unknown) =>
      fetch(server.baseUrl + '/api' + path, {
        method,
        headers: {
          Authorization: 'Bearer tok',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });

    try {
      // GET worktrees
      const listRes = await api(`/projects/${project.id}/worktrees`);
      expect(listRes.status).toBe(200);
      const { worktrees: listed } = (await listRes.json()) as { worktrees: ProjectWorktree[] };
      expect(listed).toHaveLength(2);

      // DELETE worktree via query param
      const delRes = await api(
        `/projects/${project.id}/worktrees?target=${encodeURIComponent(tree.target)}`,
        'DELETE',
      );
      expect(delRes.status).toBe(200);

      // Retry after API deletion -> 409 with clear message
      const retryDeleted = await api(`/tasks/${failedTask.id}/retry`, 'POST');
      expect(retryDeleted.status).toBe(409);
      const deletedErr = (await retryDeleted.json()) as { error: string };
      expect(deletedErr.error).toContain('worktree は削除されています');

      // Manual deletion on disk (simulating user `rm -rf` / `git worktree remove`) -> retry also returns 409
      await rm(manualTree.target, { recursive: true, force: true });
      const retryManual = await api(`/tasks/${manualTask.id}/retry`, 'POST');
      expect(retryManual.status).toBe(409);
      const manualErr = (await retryManual.json()) as { error: string };
      expect(manualErr.error).toContain('worktree は削除されています');

      // Instruct after worktree deletion -> 409 with clear message
      const instructManual = await api(`/tasks/${manualTask.id}/instruct`, 'POST', {
        prompt: '続きをお願い',
      });
      expect(instructManual.status).toBe(409);
      const instructErr = (await instructManual.json()) as { error: string };
      expect(instructErr.error).toContain('worktree は削除されています');
    } finally {
      await server.close();
    }
  });

  test('uncommitted merged snapshots are clean and safely deletable until files change (#144)', async () => {
    const db = openOfficeDb();
    try {
      const { repo, treesDir } = await initRepo({ githubRemote: true });
      const project = await db.createProject({
        name: 'merged-cleanup',
        directories: [repo],
        useWorktree: true,
      });
      const { worktrees } = await checkoutWorktrees([repo], treesDir);
      const tree = worktrees[0]!;
      const taskA = db.createTask({
        title: 'A',
        prompt: 'implement',
        agentId: 'agent-demo',
        projectId: project.id,
        workspacePath: tree.target,
        relay: [{ agentId: 'agent-demo', prompt: 'review' }],
      });
      db.saveWorktrees(taskA.id, [tree]);
      await writeFile(join(tree.target, 'feature.txt'), 'done\n');
      await writeFile(join(tree.target, 'README.md'), 'merged edit\n');
      await git(tree.target, 'add', 'README.md');
      const headBefore = await git(tree.target, 'rev-parse', 'HEAD');
      const indexBefore = await git(tree.target, 'write-tree');

      const taskB = db.startRelay(db.finishTask(taskA.id, 'succeeded', 'done A'))!;
      db.finishTask(taskB.id, 'succeeded', 'done B');

      const services = { db, requireOpen: () => {} };
      const [cardA] = await taskChanges(taskA.id, new Request('http://localhost'), services);
      await taskChanges(
        taskA.id,
        new Request('http://localhost', {
          method: 'POST',
          body: JSON.stringify({
            action: 'merge',
            branch: cardA!.branch,
            version: cardA!.version,
          }),
        }),
        services,
      );

      const mergedCommit = db.getWorktrees(taskA.id)[0]?.mergedCommit;
      expect(mergedCommit).toBeTruthy();

      const list = () =>
        listProjectWorktrees(project, db.listTasksForWorktrees(), db.worktreesInUse);
      expect((await list())[0]).toMatchObject({
        resolved: 'merge',
        mergedCommit,
        dirty: false,
        ahead: 0,
      });
      expect(await git(tree.target, 'rev-parse', 'HEAD')).toBe(headBefore);
      expect(await git(tree.target, 'write-tree')).toBe(indexBefore);
      expect((await git(tree.target, 'status', '--porcelain')).trim()).not.toBe('');
      await expect(
        createProjectWorktreePr(
          project,
          { target: tree.target },
          db.listTasksForWorktrees(),
          db.worktreesInUse,
        ),
      ).rejects.toThrow('先のコミットがない');

      const rejectsDeletion = async () => {
        expect((await list())[0]?.dirty).toBe(true);
        await expect(
          deleteProjectWorktree(
            project,
            tree.target,
            db.listTasksForWorktrees(),
            db.worktreesInUse,
            db.markWorktreeDiscarded,
          ),
        ).rejects.toThrow('未コミットの変更');
        expect(existsSync(tree.target)).toBe(true);
      };
      // Undoing the merge leaves this worktree with the only copy (#273).
      await git(tree.top, 'update-ref', 'refs/tags/merged', 'HEAD');
      await git(tree.top, 'reset', '--hard', 'HEAD~1');
      expect((await list())[0]?.resolved).toBeUndefined();
      await rejectsDeletion();
      await git(tree.top, 'merge', '--ff-only', 'refs/tags/merged');
      await git(tree.top, 'tag', '-d', 'merged');
      expect((await list())[0]).toMatchObject({ resolved: 'merge', dirty: false });
      // Both tracked edits and newly untracked files after the merge must remain protected.
      await writeFile(join(tree.target, 'README.md'), 'later edit\n');
      await rejectsDeletion();
      await writeFile(join(tree.target, 'README.md'), 'merged edit\n');
      await writeFile(join(tree.target, 'later.txt'), 'later file\n');
      await rejectsDeletion();
      await rm(join(tree.target, 'later.txt'));
      // Even a clean checkout of the old HEAD differs from the snapshot that was merged.
      await git(tree.target, 'reset', '--hard', 'HEAD');
      await rm(join(tree.target, 'feature.txt'));
      expect((await git(tree.target, 'status', '--porcelain')).trim()).toBe('');
      await rejectsDeletion();
      await writeFile(join(tree.target, 'README.md'), 'merged edit\n');
      await writeFile(join(tree.target, 'feature.txt'), 'done\n');

      const saved = db.getWorktrees(taskA.id);
      db.saveWorktrees(taskA.id, [{ ...saved[0]!, mergedCommit: '0'.repeat(40) }]);
      // Use the latest task record too, as shared tasks carry the same resolution.
      db.saveWorktrees(taskB.id, [{ ...saved[0]!, mergedCommit: '0'.repeat(40) }]);
      await rejectsDeletion();
      db.saveWorktrees(taskA.id, saved);
      db.saveWorktrees(taskB.id, saved);
      expect((await list())[0]?.dirty).toBe(false);
      await git(tree.target, 'add', '-A');
      await git(
        tree.target,
        'commit',
        '-m',
        'snapshot on a new branch commit\n\nCo-Authored-By: Codex <noreply@openai.com>',
      );
      expect((await list())[0]).toMatchObject({ dirty: false, ahead: 1 });
      await expect(
        deleteProjectWorktree(
          project,
          tree.target,
          db.listTasksForWorktrees(),
          db.worktreesInUse,
          db.markWorktreeDiscarded,
        ),
      ).rejects.toThrow('未マージのコミット');
      await git(tree.target, 'reset', '--soft', headBefore.trim());

      await deleteProjectWorktree(
        project,
        tree.target,
        db.listTasksForWorktrees(),
        db.worktreesInUse,
        // As the route does: told of a merge, it records that instead.
        (target, commit) =>
          commit ? db.markWorktreeMerged(target, commit) : db.markWorktreeDiscarded(target),
      );

      expect(existsSync(tree.target)).toBe(false);
      expect((await git(repo, 'branch', '--list', tree.branch)).trim()).toBe('');
      expect(
        await listProjectWorktrees(project, db.listTasksForWorktrees(), db.worktreesInUse),
      ).toEqual([]);

      expect(db.getWorktrees(taskA.id)[0]?.resolved).toBe('merge');
      expect(db.getWorktrees(taskB.id)[0]?.resolved).toBe('merge');
      expect(db.getWorktrees(taskA.id)[0]?.mergedCommit).toBe(mergedCommit);
      expect(db.getWorktrees(taskB.id)[0]?.mergedCommit).toBe(mergedCommit);

      expect(
        (await taskChanges(taskA.id, new Request('http://localhost'), services))[0]?.resolved,
      ).toBe('merge');
      expect(
        (await taskChanges(taskB.id, new Request('http://localhost'), services))[0]?.resolved,
      ).toBe('merge');

      for (const taskId of [taskA.id, taskB.id]) {
        try {
          db.addTaskInstruction(taskId, '続き');
          throw new Error('Expected OfficeError');
        } catch (error) {
          expect(error).toBeInstanceOf(OfficeError);
          expect((error as OfficeError).status).toBe(409);
          expect((error as OfficeError).message).toContain('worktree は削除されています');
        }
      }
    } finally {
      db.close();
    }
  });

  test('canonicalPath matches symlinked worktree root even after directory removal', async () => {
    const db = openOfficeDb();
    try {
      const { repo } = await initRepo();
      const base = join(root, crypto.randomUUID());
      const realTreesDir = join(base, 'real-trees');
      const linkTreesDir = join(base, 'link-trees');
      await mkdir(realTreesDir, { recursive: true });
      await symlink(realTreesDir, linkTreesDir);

      const project = await db.createProject({
        name: 'symlink-trees',
        directories: [repo],
        useWorktree: true,
      });
      const { worktrees } = await checkoutWorktrees([repo], linkTreesDir);
      const tree = worktrees[0]!;
      const realTarget = await realpath(tree.target);
      expect(tree.target).not.toBe(realTarget);

      const taskA = db.createTask({
        title: 'A',
        prompt: 'p',
        agentId: 'agent-demo',
        projectId: project.id,
        workspacePath: tree.target,
      });
      const taskB = db.createTask({
        title: 'B',
        prompt: 'p',
        agentId: 'agent-demo',
        projectId: project.id,
        workspacePath: realTarget,
      });
      db.saveWorktrees(taskA.id, [tree]);
      db.saveWorktrees(taskB.id, [{ ...tree, target: realTarget }]);
      db.finishTask(taskA.id, 'succeeded', 'ok');
      db.finishTask(taskB.id, 'succeeded', 'ok');

      await deleteProjectWorktree(
        project,
        tree.target,
        db.listTasksForWorktrees(),
        db.worktreesInUse,
        db.markWorktreeDiscarded,
      );

      expect(existsSync(tree.target)).toBe(false);
      expect(canonicalPath(tree.target)).toBe(realTarget);
      expect(canonicalPath(realTarget)).toBe(realTarget);
      expect(db.getWorktrees(taskA.id)[0]?.resolved).toBe('discard');
      expect(db.getWorktrees(taskB.id)[0]?.resolved).toBe('discard');
    } finally {
      db.close();
    }
  });

  test('leaves original empty and omits --base for unrecorded worktrees even when main repo is on feature/x (#102)', async () => {
    const db = openOfficeDb();
    try {
      const { repo, treesDir } = await initRepo({ githubRemote: true });
      const project = await db.createProject({
        name: 'unrecorded',
        directories: [repo],
        useWorktree: true,
      });

      // Create an orphan worktree (no task in DB) and a legacy worktree (task without worktrees column).
      const orphanTree = (await checkoutWorktrees([repo], treesDir)).worktrees[0]!;
      const legacyTree = (await checkoutWorktrees([repo], treesDir)).worktrees[0]!;
      const legacyTask = db.createTask({
        title: 'レガシー依頼',
        prompt: 'p',
        agentId: 'agent-demo',
        projectId: project.id,
        workspacePath: legacyTree.target,
      });
      db.finishTask(legacyTask.id, 'succeeded', 'ok');

      // Switch the main repo to another branch and add a commit there.
      await git(repo, 'checkout', '-b', 'feature/x');
      await writeFile(join(repo, 'feat-x.txt'), 'x\n');
      await git(repo, 'add', 'feat-x.txt');
      await git(repo, 'commit', '-m', 'feature x commit');

      const list = await listProjectWorktrees(
        project,
        db.listTasksForWorktrees(),
        db.worktreesInUse,
      );
      expect(list).toHaveLength(2);
      const orphanItem = list.find((item) => item.branch === orphanTree.branch)!;
      const legacyItem = list.find((item) => item.branch === legacyTree.branch)!;

      for (const item of [orphanItem, legacyItem]) {
        expect(item.original).toBe('');
        expect(item.ahead).toBeNull();
        expect(item.behind).toBeNull();
      }
      expect(orphanItem.tasks).toEqual([]);
      expect(legacyItem.tasks.map((t) => t.id)).toEqual([legacyTask.id]);

      // Creating a PR from an unrecorded worktree must NOT pass --base feature/x.
      await writeFile(join(legacyTree.target, 'work.txt'), 'done\n');
      await git(legacyTree.target, 'add', 'work.txt');
      await git(legacyTree.target, 'commit', '-m', 'work');

      const ghCalls: Array<{ cwd: string; args: readonly string[] }> = [];
      const result = await createProjectWorktreePr(
        project,
        { target: legacyTree.target, title: 'レガシー PR' },
        db.listTasksForWorktrees(),
        db.worktreesInUse,
        async (cwd, args) => {
          ghCalls.push({ cwd, args });
          return {
            success: true,
            stdout: 'https://github.com/org/repo/pull/99\n',
            stderr: '',
          };
        },
      );
      expect(result).toEqual({
        url: 'https://github.com/org/repo/pull/99',
        branch: legacyTree.branch,
      });
      expect(ghCalls).toHaveLength(1);
      expect(ghCalls[0]!.args).not.toContain('--base');
      expect(ghCalls[0]!.args).not.toContain('feature/x');
    } finally {
      db.close();
    }
  });

  test('identifies worktrees of another project sharing a repo and blocks delete/PR from foreign project (#102)', async () => {
    const db = openOfficeDb();
    try {
      const shared = await initRepo({ githubRemote: true });
      const unrelated = await initRepo({ githubRemote: true });

      const projectA = await db.createProject({
        name: 'Project A',
        directories: [shared.repo],
        useWorktree: true,
      });
      const projectB = await db.createProject({
        name: 'Project B',
        directories: [shared.repo],
        useWorktree: true,
      });
      const projectC = await db.createProject({
        name: 'Project C',
        directories: [unrelated.repo],
        useWorktree: true,
      });

      // DB-recorded worktree for Project B on shared repo.
      const treeB = (await checkoutWorktrees([shared.repo], shared.treesDir)).worktrees[0]!;
      const taskB = db.createTask({
        title: 'B の依頼',
        prompt: 'p',
        agentId: 'agent-demo',
        projectId: projectB.id,
        workspacePath: treeB.target,
      });
      db.saveWorktrees(taskB.id, [treeB]);
      db.finishTask(taskB.id, 'succeeded', 'ok');

      // Legacy (pre-#79) worktree for Project B on shared repo.
      const legacyTreeB = (await checkoutWorktrees([shared.repo], shared.treesDir)).worktrees[0]!;
      const legacyTaskB = db.createTask({
        title: 'B の古い依頼',
        prompt: 'p',
        agentId: 'agent-demo',
        projectId: projectB.id,
        workspacePath: legacyTreeB.target,
      });
      db.finishTask(legacyTaskB.id, 'succeeded', 'ok');

      // Unrelated worktree for Project C on a different repo.
      const treeC = (await checkoutWorktrees([unrelated.repo], unrelated.treesDir)).worktrees[0]!;
      const taskC = db.createTask({
        title: 'C の依頼',
        prompt: 'p',
        agentId: 'agent-demo',
        projectId: projectC.id,
        workspacePath: treeC.target,
      });
      db.saveWorktrees(taskC.id, [treeC]);
      db.finishTask(taskC.id, 'succeeded', 'ok');

      // Switch shared main repo to feature/x to verify DB-recorded original stays 'main'.
      await git(shared.repo, 'checkout', '-b', 'feature/x');

      // Project A sees both of Project B's worktrees with otherProject + linked tasks, and NOT Project C's.
      const listA = await listProjectWorktrees(
        projectA,
        db.listTasksForWorktrees(),
        db.worktreesInUse,
      );
      expect(listA).toHaveLength(2);
      expect(listA.some((item) => item.branch === treeC.branch)).toBe(false);

      const seenTreeB = listA.find((item) => item.branch === treeB.branch)!;
      expect(seenTreeB.original).toBe('main');
      expect(seenTreeB.otherProject).toEqual({ id: projectB.id, name: 'Project B' });
      expect(seenTreeB.tasks.map((t) => t.id)).toEqual([taskB.id]);

      const seenLegacyB = listA.find((item) => item.branch === legacyTreeB.branch)!;
      expect(seenLegacyB.original).toBe('');
      expect(seenLegacyB.otherProject).toEqual({ id: projectB.id, name: 'Project B' });
      expect(seenLegacyB.tasks.map((t) => t.id)).toEqual([legacyTaskB.id]);

      // Delete from Project A is blocked (even with force=true), leaving disk and B's task intact.
      let discardedCalled = false;
      for (const target of [treeB.target, legacyTreeB.target]) {
        await expect(
          deleteProjectWorktree(
            projectA,
            target,
            db.listTasksForWorktrees(),
            db.worktreesInUse,
            () => {
              discardedCalled = true;
            },
            true,
          ),
        ).rejects.toThrow('別プロジェクト「Project B」の worktree のため削除できません');
      }
      expect(discardedCalled).toBe(false);
      expect(existsSync(treeB.target)).toBe(true);
      expect(existsSync(legacyTreeB.target)).toBe(true);
      expect(db.getWorktrees(taskB.id)[0]?.resolved).toBeUndefined();

      // PR creation from Project A is also blocked.
      let ghCalled = false;
      await expect(
        createProjectWorktreePr(
          projectA,
          { target: treeB.target },
          db.listTasksForWorktrees(),
          db.worktreesInUse,
          async () => {
            ghCalled = true;
            return { success: true, stdout: '', stderr: '' };
          },
        ),
      ).rejects.toThrow('別プロジェクト「Project B」の worktree のため PR を作成できません');
      expect(ghCalled).toBe(false);

      // Project B itself sees no otherProject and can delete its own worktrees.
      const listB = await listProjectWorktrees(
        projectB,
        db.listTasksForWorktrees(),
        db.worktreesInUse,
      );
      expect(listB).toHaveLength(2);
      expect(listB.every((item) => item.otherProject === undefined)).toBe(true);

      await deleteProjectWorktree(
        projectB,
        treeB.target,
        db.listTasksForWorktrees(),
        db.worktreesInUse,
        db.markWorktreeDiscarded,
      );
      expect(existsSync(treeB.target)).toBe(false);
      expect(db.getWorktrees(taskB.id)[0]?.resolved).toBe('discard');
    } finally {
      db.close();
    }
  });

  test('allows cleanup of worktrees whose owning project was deleted (#102)', async () => {
    const db = openOfficeDb();
    try {
      const { repo, treesDir } = await initRepo();
      const projectA = await db.createProject({
        name: 'Project A',
        directories: [repo],
        useWorktree: true,
      });
      const projectB = await db.createProject({
        name: 'Project B',
        directories: [repo],
        useWorktree: true,
      });

      const treeB = (await checkoutWorktrees([repo], treesDir)).worktrees[0]!;
      const taskB = db.createTask({
        title: '削除済み PJ の依頼',
        prompt: 'p',
        agentId: 'agent-demo',
        projectId: projectB.id,
        workspacePath: treeB.target,
      });
      db.saveWorktrees(taskB.id, [treeB]);
      db.finishTask(taskB.id, 'succeeded', 'ok');

      db.deleteProject(projectB.id);

      const listA = await listProjectWorktrees(
        projectA,
        db.listTasksForWorktrees(),
        db.worktreesInUse,
      );
      expect(listA).toHaveLength(1);
      expect(listA[0]!.otherProject).toEqual({ id: projectB.id, name: null });
      expect(listA[0]!.original).toBe('main');
      expect(listA[0]!.tasks.map((t) => t.id)).toEqual([taskB.id]);

      await deleteProjectWorktree(
        projectA,
        treeB.target,
        db.listTasksForWorktrees(),
        db.worktreesInUse,
        db.markWorktreeDiscarded,
      );
      expect(existsSync(treeB.target)).toBe(false);
      expect(db.getWorktrees(taskB.id)[0]?.resolved).toBe('discard');
    } finally {
      db.close();
    }
  });

  test('does not re-link discarded worktree records via workspacePath fallback (#102)', async () => {
    const db = openOfficeDb();
    try {
      const { repo, treesDir } = await initRepo();
      const project = await db.createProject({
        name: 'discard-check',
        directories: [repo],
        useWorktree: true,
      });
      const tree = (await checkoutWorktrees([repo], treesDir)).worktrees[0]!;
      const task = db.createTask({
        title: '破棄済み依頼',
        prompt: 'p',
        agentId: 'agent-demo',
        projectId: project.id,
        workspacePath: tree.target,
      });
      db.saveWorktrees(task.id, [{ ...tree, resolved: 'discard' }]);
      db.finishTask(task.id, 'cancelled', null);

      const list = await listProjectWorktrees(
        project,
        db.listTasksForWorktrees(),
        db.worktreesInUse,
      );
      expect(list).toHaveLength(1);
      expect(list[0]!.original).toBe('');
      expect(list[0]!.tasks).toEqual([]);
      expect(list[0]!.otherProject).toBeUndefined();
    } finally {
      db.close();
    }
  });

  test('HTTP API reports otherProject and blocks cross-project DELETE (#102)', async () => {
    const dbDir = await mkdtemp(join(root, 'http-cross-'));
    const dbPath = join(dbDir, 'office.sqlite');
    const { repo, treesDir } = await initRepo();
    const treeB = (await checkoutWorktrees([repo], treesDir)).worktrees[0]!;

    const db = openOfficeDb(dbPath);
    const projectA = await db.createProject({
      name: 'Project A',
      directories: [repo],
      useWorktree: true,
    });
    const projectB = await db.createProject({
      name: 'Project B',
      directories: [repo],
      useWorktree: true,
    });
    const taskB = db.createTask({
      title: 'B の作業',
      prompt: 'p',
      agentId: 'agent-demo',
      projectId: projectB.id,
      workspacePath: treeB.target,
    });
    db.saveWorktrees(taskB.id, [treeB]);
    db.finishTask(taskB.id, 'succeeded', 'ok');
    db.close();

    const server = createOfficeServer({ port: 0, token: 'tok', dbPath });
    const api = (path: string, method = 'GET') =>
      fetch(server.baseUrl + '/api' + path, {
        method,
        headers: { Authorization: 'Bearer tok' },
      });

    try {
      const listRes = await api(`/projects/${projectA.id}/worktrees`);
      expect(listRes.status).toBe(200);
      const { worktrees: listed } = (await listRes.json()) as { worktrees: ProjectWorktree[] };
      expect(listed).toHaveLength(1);
      expect(listed[0]!.otherProject).toEqual({ id: projectB.id, name: 'Project B' });
      expect(listed[0]!.tasks.map((t) => t.id)).toEqual([taskB.id]);

      const delRes = await api(
        `/projects/${projectA.id}/worktrees?target=${encodeURIComponent(treeB.target)}&force=1`,
        'DELETE',
      );
      expect(delRes.status).toBe(409);
      const err = (await delRes.json()) as { error: string };
      expect(err.error).toContain('別プロジェクト「Project B」');
      expect(existsSync(treeB.target)).toBe(true);
    } finally {
      await server.close();
    }

    const verifyDb = openOfficeDb(dbPath);
    try {
      expect(verifyDb.getWorktrees(taskB.id)[0]?.resolved).toBeUndefined();
    } finally {
      verifyDb.close();
    }
  });
});

describe('stale merged worktree cleanup (#146)', () => {
  const staleCandidate = (patch: Partial<ProjectWorktree> = {}): ProjectWorktree => ({
    target: '/wt/a',
    top: '/repo',
    branch: 'agents-office/repo-a',
    original: 'main',
    createdAt: '2026-12-01T00:00:00.000Z',
    lastActivityAt: '2026-12-01T00:00:00.000Z',
    resolved: 'merge',
    mergedCommit: 'abc',
    dirty: false,
    ahead: 0,
    behind: 0,
    github: false,
    inUse: false,
    tasks: [],
    ...patch,
  });

  test('selects only merged, clean, untouched worktrees', () => {
    const now = new Date('2026-12-21T00:00:00.000Z');
    expect(staleMergedWorktrees([staleCandidate()], now, 7)).toHaveLength(1);
    expect(staleMergedWorktrees([staleCandidate()], now, 30)).toHaveLength(0);
    expect(staleMergedWorktrees([staleCandidate({ dirty: true })], now, 7)).toHaveLength(0);
    expect(
      staleMergedWorktrees([staleCandidate({ ignored: ['node_modules/'] })], now, 7),
    ).toHaveLength(0);
    expect(staleMergedWorktrees([staleCandidate({ ahead: 1 })], now, 7)).toHaveLength(0);
    expect(staleMergedWorktrees([staleCandidate({ inUse: true })], now, 7)).toHaveLength(0);
    expect(staleMergedWorktrees([staleCandidate({ resolved: undefined })], now, 7)).toHaveLength(0);
    expect(
      staleMergedWorktrees([staleCandidate({ lastActivityAt: undefined })], now, 7),
    ).toHaveLength(0);
  });

  test('lastActivityAt reflects nested file edits, not just the root directory mtime', async () => {
    const dir = join(root, crypto.randomUUID());
    await mkdir(join(dir, 'nested', 'deep'), { recursive: true });
    const file = join(dir, 'nested', 'deep', 'file.txt');
    await writeFile(file, 'x');
    const old = new Date('2020-01-01T00:00:00.000Z');
    const recent = new Date('2026-12-20T12:00:00.000Z');
    await utimes(file, recent, recent);
    await utimes(join(dir, 'nested', 'deep'), old, old);
    await utimes(join(dir, 'nested'), old, old);
    await utimes(dir, old, old);
    expect(await readLastActivityAt(dir, [])).toBe(recent.toISOString());
  });

  test('bulk cleanup does not delete merged worktrees containing ignored files (#173)', async () => {
    const db = openOfficeDb();
    try {
      const { repo, treesDir } = await initRepo();
      await writeFile(join(repo, '.gitignore'), 'local.txt\n');
      await git(repo, 'add', '.gitignore');
      await git(repo, 'commit', '-m', 'ignore local');
      const project = await db.createProject({
        name: 'stale-cleanup-ignored',
        directories: [repo],
        useWorktree: true,
      });
      const { worktrees } = await checkoutWorktrees([repo], treesDir);
      const tree = worktrees[0]!;
      const task = db.createTask({
        title: 'stale-ignored',
        prompt: 'implement',
        agentId: 'agent-demo',
        projectId: project.id,
        workspacePath: tree.target,
      });
      db.saveWorktrees(task.id, [tree]);
      await writeFile(join(tree.target, 'README.md'), 'merged\n');
      db.finishTask(task.id, 'succeeded', 'done');
      const card = await reviewChanges(tree);
      await reviewChanges(tree, { ...card, action: 'merge' });
      db.markWorktreeMerged(tree.target, tree.mergedCommit!);
      await writeFile(join(tree.target, 'local.txt'), 'secret\n');

      const listed = await listProjectWorktrees(
        project,
        db.listTasksForWorktrees(),
        db.worktreesInUse,
      );
      expect(listed[0]).toMatchObject({ resolved: 'merge', dirty: false, ignored: ['local.txt'] });
      const result = await bulkCleanupMergedWorktrees(
        project,
        db.listTasksForWorktrees(),
        db.worktreesInUse,
        0,
        () => {},
      );
      expect(result.deleted).toEqual([]);
      expect(existsSync(tree.target)).toBe(true);
      expect(existsSync(join(tree.target, 'local.txt'))).toBe(true);

      const remove = (force: boolean) =>
        deleteProjectWorktree(
          project,
          tree.target,
          db.listTasksForWorktrees(),
          db.worktreesInUse,
          () => {},
          force,
        );
      await expect(remove(false)).rejects.toThrow('管理対象外のファイル');
      expect(existsSync(join(tree.target, 'local.txt'))).toBe(true);
      await remove(true);
      expect(existsSync(tree.target)).toBe(false);
    } finally {
      db.close();
    }
  });

  test('bulk cleanup deletes stale merged worktrees and leaves recent ones', async () => {
    const db = openOfficeDb();
    try {
      const { repo, treesDir } = await initRepo();
      const project = await db.createProject({
        name: 'stale-cleanup',
        directories: [repo],
        useWorktree: true,
      });
      const { worktrees } = await checkoutWorktrees([repo], treesDir);
      const tree = worktrees[0]!;
      const task = db.createTask({
        title: 'stale',
        prompt: 'implement',
        agentId: 'agent-demo',
        projectId: project.id,
        workspacePath: tree.target,
      });
      db.saveWorktrees(task.id, [tree]);
      await writeFile(join(tree.target, 'README.md'), 'merged\n');
      db.finishTask(task.id, 'succeeded', 'done');
      const card = await reviewChanges(tree);
      await reviewChanges(tree, { ...card, action: 'merge' });
      db.markWorktreeMerged(tree.target, tree.mergedCommit!);

      const listed = await listProjectWorktrees(
        project,
        db.listTasksForWorktrees(),
        db.worktreesInUse,
      );
      expect(listed[0]).toMatchObject({ resolved: 'merge', dirty: false, ahead: 0 });
      expect(listed[0]?.lastActivityAt).toBeTruthy();

      const recent = await bulkCleanupMergedWorktrees(
        project,
        db.listTasksForWorktrees(),
        db.worktreesInUse,
        30,
        () => {},
      );
      expect(recent).toEqual({ deleted: [], skipped: [] });
      expect(existsSync(tree.target)).toBe(true);

      const result = await bulkCleanupMergedWorktrees(
        project,
        db.listTasksForWorktrees(),
        db.worktreesInUse,
        0,
        () => {},
      );
      expect(result.deleted).toContain(tree.target);
      expect(result.skipped).toEqual([]);
      expect(existsSync(tree.target)).toBe(false);
      expect(await git(repo, 'branch', '--list', tree.branch)).toBe('');
    } finally {
      db.close();
    }
  });

  test.each(['bulk', 'single'] as const)(
    'the change card still says merged after a no-change follow-up and a %s deletion',
    async (how) => {
      const { repo, treesDir } = await initRepo();
      const dbPath = join(root, `${crypto.randomUUID()}.db`);
      const db = openOfficeDb(dbPath);
      const project = await db.createProject({
        name: 'merged-then-asked',
        directories: [repo],
        useWorktree: true,
      });
      const { worktrees } = await checkoutWorktrees([repo], treesDir);
      const tree = worktrees[0]!;
      const task = db.createTask({
        title: 'merged',
        prompt: 'implement',
        agentId: 'agent-demo',
        projectId: project.id,
        workspacePath: tree.target,
      });
      db.saveWorktrees(task.id, [tree]);
      await writeFile(join(tree.target, 'README.md'), 'merged\n');
      db.finishTask(task.id, 'succeeded', 'done');
      const card = await reviewChanges(tree);
      await reviewChanges(tree, { ...card, action: 'merge' });
      db.markWorktreeMerged(tree.target, tree.mergedCommit!);
      // What a follow-up does when it starts; this one then changes no file.
      db.reopenMergedWorktrees([tree.target]);
      db.close();

      const server = createOfficeServer({ port: 0, token: 'tok', dbPath });
      const api = (path: string, method: string, body?: unknown) =>
        fetch(server.baseUrl + '/api' + path, {
          method,
          headers: {
            Authorization: 'Bearer tok',
            ...(body ? { 'Content-Type': 'application/json' } : {}),
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        });
      try {
        const path = `/projects/${project.id}/worktrees`;
        const removed =
          how === 'bulk'
            ? await api(path, 'POST', { action: 'cleanup', olderThanDays: 0 })
            : await api(`${path}?target=${encodeURIComponent(tree.target)}`, 'DELETE');
        expect(removed.status).toBe(200);
        expect(existsSync(tree.target)).toBe(false);

        const changes = await api(`/tasks/${task.id}/changes`, 'GET');
        expect(changes.status).toBe(200);
        expect(JSON.stringify(await changes.json())).toContain(
          '"resolved":"merge","canCleanup":false,"worktreeDeleted":true',
        );
      } finally {
        await server.close();
      }
    },
  );
});
