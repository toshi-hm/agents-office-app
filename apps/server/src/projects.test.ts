import { Database } from 'bun:sqlite';
import { afterAll, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Execution, OfficeSnapshot, Project, Task } from '@agents-office-app/domain';
import { checkoutWorktrees, inspectDirectory } from './projects/git.ts';
import { buildCliCommand } from './runner/build-cli-command.ts';
import { createOfficeServer } from './server.ts';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'office-projects-')));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const sh = (cwd: string, ...args: string[]) => {
  const result = Bun.spawnSync(args, { cwd, stdout: 'pipe', stderr: 'pipe' });
  if (!result.success) throw new Error(result.stderr.toString());
};

const repo = join(root, 'repo');
mkdirSync(join(repo, 'app'), { recursive: true });
sh(repo, 'git', 'init', '-q', '-b', 'main');
sh(repo, 'git', 'remote', 'add', 'origin', 'git@github.com:someone/repo.git');
writeFileSync(join(repo, 'app', 'a.txt'), 'a');
sh(repo, 'git', 'add', '.');
sh(repo, 'git', '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'init');
const plain = join(root, 'plain');
mkdirSync(plain);

test('finds git repositories and GitHub remotes, and refuses missing folders', async () => {
  expect(await inspectDirectory(join(repo, 'app'))).toEqual({
    path: join(repo, 'app'),
    git: true,
    github: true,
  });
  expect(await inspectDirectory(plain)).toEqual({ path: plain, git: false, github: false });
  await expect(inspectDirectory(join(root, 'missing'))).rejects.toThrow('フォルダが見つかりません');
  await expect(inspectDirectory('relative/path')).rejects.toThrow('フォルダが見つかりません');
});

test('looks at a folder without holding up other work (#74)', async () => {
  let ticked = false;
  const inspecting = inspectDirectory(join(repo, 'app'));
  setTimeout(() => {
    ticked = true;
  }, 0);
  // git runs as a child process, so the timer fires before git has answered.
  await inspecting;
  expect(ticked).toBe(true);
});

test('one worktree per repository, on its own branch, holding the same folders', async () => {
  const worktrees = join(root, 'worktrees');
  const link = join(root, 'link-to-app');
  symlinkSync(join(repo, 'app'), link);
  const { directories } = await checkoutWorktrees([join(repo, 'app'), repo, link], worktrees);
  const [first] = directories;
  const checkout = first!.slice(0, -'/app'.length);
  expect(checkout.startsWith(join(worktrees, 'repo-'))).toBe(true);
  expect(directories).toEqual([join(checkout, 'app'), checkout, join(checkout, 'app')]);
  const branches = Bun.spawnSync(['git', '-C', repo, 'branch', '--list', 'agents-office/*'])
    .stdout.toString()
    .trim()
    .split('\n');
  expect(branches).toHaveLength(1);
  await expect(checkoutWorktrees([plain], worktrees)).rejects.toThrow('git リポジトリ');

  const spaced = join(root, 'My Project');
  mkdirSync(spaced);
  sh(spaced, 'git', 'init', '-q');
  sh(
    spaced,
    'git',
    '-c',
    'user.name=t',
    '-c',
    'user.email=t@t',
    'commit',
    '-q',
    '--allow-empty',
    '-m',
    'i',
  );
  expect((await checkoutWorktrees([spaced], worktrees)).directories[0]).toContain('My Project-');
});

test('a folder missing from the new worktree is refused, and nothing is left behind', async () => {
  const worktrees = join(root, 'worktrees-missing');
  mkdirSync(join(repo, 'untracked'));
  const before = Bun.spawnSync(['git', '-C', repo, 'worktree', 'list']).stdout.toString();
  await expect(checkoutWorktrees([join(repo, 'untracked')], worktrees)).rejects.toThrow(
    'ありません',
  );
  expect(Bun.spawnSync(['git', '-C', repo, 'worktree', 'list']).stdout.toString()).toBe(before);
});

test('every CLI may change the project folders besides its workspace', () => {
  for (const provider of ['claude', 'codex', 'agy'] as const) {
    const args = buildCliCommand({ provider, model: '', effort: 'medium' } as Execution, 'p', {
      directories: ['/a', '/b'],
    });
    expect(args.join(' ')).toContain('--add-dir /a --add-dir /b');
  }
});

test('projects are saved, and requests under them work in their folders', async () => {
  const token = 'secret';
  const office = createOfficeServer({
    port: 0,
    token,
    demoStepMs: 5,
    dbPath: join(root, 'office.sqlite'),
    observer: { readProcesses: async () => '' },
  });
  const api = async <T>(path: string, method = 'GET', data?: unknown) => {
    const init: RequestInit = {
      method,
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    };
    if (data !== undefined) init.body = JSON.stringify(data);
    const response = await fetch(office.baseUrl + '/api' + path, init);
    return { status: response.status, body: (await response.json()) as T };
  };
  try {
    const created = await api<{ project: Project }>('/projects', 'POST', {
      name: '両方',
      directories: [join(repo, 'app') + '/', plain, plain],
    });
    expect(created.status).toBe(201);
    const { project } = created.body;
    expect(project.directories.map(({ path, git }) => [path, git])).toEqual([
      [join(repo, 'app'), true],
      [plain, false],
    ]);
    expect(
      (await api('/projects', 'POST', { name: 'x', directories: [join(root, 'nope')] })).status,
    ).toBe(400);
    expect(
      (
        await api('/tasks', 'POST', {
          title: 't',
          prompt: 'p',
          agentId: 'agent-demo',
          directories: ['/'],
        })
      ).status,
    ).toBe(400);

    const { body } = await api<{ task: Task }>('/tasks', 'POST', {
      title: 't',
      prompt: 'p',
      agentId: 'agent-demo',
      provider: 'demo',
      projectId: project.id,
    });
    expect(body.task.workspacePath).toBe(join(repo, 'app'));
    expect(body.task.projectId).toBe(project.id);
    const sql = new Database(join(root, 'office.sqlite'), { readonly: true });
    const scope = sql.query('SELECT directories, anywhere FROM tasks WHERE id = ?');
    expect(scope.get(body.task.id)).toEqual({ directories: JSON.stringify([plain]), anywhere: 0 });

    const empty = (await api<{ project: Project }>('/projects', 'POST', { name: 'なし' })).body
      .project;
    const free = (
      await api<{ task: Task }>('/tasks', 'POST', {
        title: 't',
        prompt: 'p',
        agentId: 'agent-demo',
        provider: 'demo',
        projectId: empty.id,
      })
    ).body.task;
    const snapshot0 = (await api<OfficeSnapshot>('/snapshot')).body;
    expect(free.workspacePath).toBe(
      snapshot0.agents.find(({ id }) => id === 'agent-demo')!.workspacePath,
    );
    expect(scope.get(free.id)).toEqual({ directories: '[]', anywhere: 1 });
    sql.close();

    const renamed = await api<{ project: Project }>(`/projects/${project.id}`, 'PATCH', {
      name: '改名',
      useWorktree: true,
    });
    expect(renamed.body.project).toMatchObject({ name: '改名', useWorktree: true });
    expect((await api(`/projects/${project.id}`, 'DELETE')).status).toBe(200);
    const snapshot = (await api<OfficeSnapshot>('/snapshot')).body;
    expect(snapshot.projects?.map(({ name }) => name)).toEqual(['なし']);
  } finally {
    await office.close();
  }
});

test('a folder named like ..fixtures is accepted; a failing checkout hook leaves nothing', async () => {
  const other = join(root, 'other');
  mkdirSync(join(other, '..fixtures'), { recursive: true });
  writeFileSync(join(other, '..fixtures', 'f.txt'), 'f');
  sh(other, 'git', 'init', '-q');
  sh(other, 'git', 'add', '.');
  sh(other, 'git', '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'i');
  const worktrees = join(root, 'worktrees-other');
  const { directories } = await checkoutWorktrees([join(other, '..fixtures')], worktrees);
  expect(directories[0]!.endsWith('/..fixtures')).toBe(true);

  writeFileSync(join(other, '.git', 'hooks', 'post-checkout'), '#!/bin/sh\nexit 1\n', {
    mode: 0o755,
  });
  const list = () => Bun.spawnSync(['git', '-C', other, 'worktree', 'list']).stdout.toString();
  const branches = () => Bun.spawnSync(['git', '-C', other, 'branch']).stdout.toString();
  const before = [list(), branches()];
  await expect(checkoutWorktrees([other], worktrees)).rejects.toThrow('worktree を作れません');
  expect([list(), branches()]).toEqual(before);
});
