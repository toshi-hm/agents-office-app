import { Database } from 'bun:sqlite';
import { afterAll, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Execution, OfficeSnapshot, Project, Task } from '@agents-office-app/domain';
import { createWorktree, inspectDirectory } from './projects/git.ts';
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
sh(
  repo,
  'git',
  '-c',
  'user.name=t',
  '-c',
  'user.email=t@t',
  'commit',
  '-q',
  '--allow-empty',
  '-m',
  'init',
);
const plain = join(root, 'plain');
mkdirSync(plain);

test('finds git repositories and GitHub remotes, and refuses missing folders', () => {
  expect(inspectDirectory(join(repo, 'app'))).toEqual({
    path: join(repo, 'app'),
    git: true,
    github: true,
  });
  expect(inspectDirectory(plain)).toEqual({ path: plain, git: false, github: false });
  expect(() => inspectDirectory(join(root, 'missing'))).toThrow('フォルダが見つかりません');
  expect(() => inspectDirectory('relative/path')).toThrow('フォルダが見つかりません');
});

test('a worktree is made on its own branch and keeps the folder within the repository', () => {
  const folder = createWorktree(join(repo, 'app'), 'abc12345', join(root, 'worktrees'));
  expect(folder).toBe(join(root, 'worktrees', 'repo-abc12345', 'app'));
  const branches = Bun.spawnSync(['git', '-C', repo, 'branch', '--list', 'agents-office/*'])
    .stdout.toString()
    .trim();
  expect(branches).toContain('agents-office/repo-abc12345');
  expect(() => createWorktree(plain, 'x', join(root, 'worktrees'))).toThrow('git リポジトリ');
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
    const response = await fetch(office.baseUrl + '/api' + path, {
      method,
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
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
    const row = sql.query('SELECT directories FROM tasks WHERE id = ?').get(body.task.id);
    sql.close();
    expect(row).toEqual({ directories: JSON.stringify([plain]) });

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
