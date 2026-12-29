import { expect, setSystemTime, spyOn, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultWorkspace, openOfficeDb } from './db.ts';

test('seeds the office once and enables SQLite pragmas', () => {
  const directory = mkdtempSync(join(tmpdir(), 'agents-office-db-'));
  const path = join(directory, 'office.sqlite');
  try {
    const db = openOfficeDb(path);
    try {
      expect(db.sql.query('PRAGMA journal_mode').get()).toEqual({ journal_mode: 'wal' });
      expect(db.sql.query('PRAGMA busy_timeout').get()).toEqual({ timeout: 5000 });
      expect(db.sql.query('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 });
      const snapshot = db.snapshot();
      expect(snapshot.teams.map(({ name }) => name)).toEqual(['開発部', 'note部', 'YouTube部']);
      const president = snapshot.agents.find(({ role }) => role === 'president')!;
      expect([president.teamId, president.teamName]).toEqual([null, null]);
      expect(new Set(snapshot.agents.map(({ provider }) => provider))).toEqual(
        new Set(['claude', 'codex', 'agy', 'demo']),
      );
      expect(snapshot.agents.every(({ workspacePath }) => workspacePath === defaultWorkspace)).toBe(
        true,
      );
      expect(Object.fromEntries(snapshot.agents.map(({ id, model }) => [id, model]))).toEqual({
        'agent-president': 'claude-opus-5-5',
        'agent-dev-lead': 'gpt-6.1-terra',
        'agent-dev-claude': 'claude-opus-5-5',
        'agent-dev-agy': 'gemini-4-neon',
        'agent-note-lead': 'claude-opus-5-5',
        'agent-yt-analyst': 'gpt-6.1-terra',
        'agent-demo': '',
      });
      db.deleteAgent('agent-demo');
    } finally {
      db.close();
    }
    const reopened = openOfficeDb(path);
    try {
      expect(reopened.snapshot().agents).toHaveLength(6);
      expect(() => reopened.requireAgent('agent-demo')).toThrow('社員が見つかりません');
    } finally {
      reopened.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('moves the president out of the executive team and preserves the first backup of the day', () => {
  const directory = mkdtempSync(join(tmpdir(), 'agents-office-db-'));
  const path = join(directory, 'office.sqlite');
  setSystemTime(new Date('2026-12-06T12:00:00.000Z'));
  try {
    const backupDir = join(directory, 'backups');
    mkdirSync(backupDir);
    const oldBackups = Array.from({ length: 7 }, (_, i) => `office-2000010${i + 1}.sqlite`);
    for (const name of [...oldBackups, 'manual.sqlite']) writeFileSync(join(backupDir, name), '');
    const legacy = new Database(path);
    legacy.exec(`
      CREATE TABLE teams (id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, color TEXT NOT NULL,
        sortOrder INTEGER NOT NULL);
      CREATE TABLE agents (
        id TEXT PRIMARY KEY, displayName TEXT NOT NULL, role TEXT NOT NULL,
        teamId TEXT NOT NULL REFERENCES teams(id), provider TEXT NOT NULL, model TEXT NOT NULL,
        effort TEXT NOT NULL, workspacePath TEXT NOT NULL, avatarColor TEXT NOT NULL,
        statusNote TEXT, createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, deletedAt TEXT
      );
      INSERT INTO teams VALUES ('team-exec', '経営', 'executive', '#d97706', 0),
        ('team-dev', '開発部', 'department', '#2563eb', 1);
      INSERT INTO agents VALUES
        ('p', '社長', 'president', 'team-exec', 'claude', '', 'high', '/tmp', '#d97706', NULL, 't', 't', NULL),
        ('d', '開発', 'employee', 'team-dev', 'claude', '', 'medium', '/tmp', '#2563eb', NULL, 't', 't', NULL);
    `);
    legacy.close();

    const latest = 'office-20261206.sqlite';
    const db = openOfficeDb(path);
    try {
      const snapshot = db.snapshot();
      expect(snapshot.teams.map(({ id }) => id)).toEqual(['team-dev']);
      expect(db.requireAgent('p').teamId).toBeNull();
      expect(db.requireAgent('d').teamId).toBe('team-dev');
      expect(db.sql.query('PRAGMA foreign_keys').get()).toEqual({ foreign_keys: 1 });
      // A department member can still be added, and never lands beside the president.
      const added = db.createAgent({
        displayName: '新人',
        role: 'employee',
        teamId: 'team-dev',
        provider: 'claude',
      });
      expect(added.teamName).toBe('開発部');
    } finally {
      db.close();
    }
    // The migration runs once; reopening leaves the data alone.
    const reopened = openOfficeDb(path);
    try {
      expect(reopened.requireAgent('p').teamId).toBeNull();
      expect(readdirSync(backupDir).sort()).toEqual(
        ['manual.sqlite', ...oldBackups.slice(1), latest].sort(),
      );
      const backup = new Database(join(backupDir, latest), { readonly: true });
      try {
        expect(backup.query("SELECT teamId FROM agents WHERE id = 'p'").get()).toEqual({
          teamId: 'team-exec',
        });
        expect(
          backup.query("SELECT name FROM sqlite_master WHERE name = 'task_completions'").get(),
        ).toBeNull();
      } finally {
        backup.close();
      }
    } finally {
      reopened.close();
    }
  } finally {
    setSystemTime();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('logs a backup error and initializes the database anyway', () => {
  const directory = mkdtempSync(join(tmpdir(), 'agents-office-db-'));
  const reportError = spyOn(console, 'error').mockImplementation(() => {});
  try {
    writeFileSync(join(directory, 'backups'), '');
    const db = openOfficeDb(join(directory, 'office.sqlite'));
    try {
      expect(reportError).toHaveBeenNthCalledWith(
        1,
        expect.stringMatching(
          /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z Database backup failed \(Error\)$/,
        ),
      );
      expect(db.requireAgent('agent-president').role).toBe('president');
      expect(
        db.sql.query("SELECT name FROM sqlite_master WHERE name = 'task_completions'").get(),
      ).toEqual({ name: 'task_completions' });
    } finally {
      db.close();
    }
  } finally {
    reportError.mockRestore();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('keeps the president out of every team and everyone else inside one', () => {
  const db = openOfficeDb();
  try {
    const updated = db.updateAgent('agent-president', { teamId: 'team-dev' });
    expect(updated.teamId).toBeNull();
    expect(() =>
      db.createAgent({ displayName: '迷子', role: 'employee', provider: 'claude' }),
    ).toThrow('所属チームを指定してください');
    expect(() => db.updateAgent('agent-dev-claude', { teamId: null })).toThrow(
      '所属チームを指定してください',
    );
  } finally {
    db.close();
  }
});

test('inherits the agent model only when a task omits it', () => {
  const db = openOfficeDb();
  try {
    const base = { agentId: 'agent-president', title: 'Default', prompt: 'Run' };
    expect(db.createTask(base).model).toBe('claude-opus-5-5');
    expect(db.createTask({ ...base, model: '' }).model).toBe('');
  } finally {
    db.close();
  }
});

test('preserves task configuration and history and recovers interrupted executions', () => {
  const db = openOfficeDb();
  try {
    const agent = db.createAgent({
      teamId: 'team-dev',
      displayName: 'Engineer',
      role: 'employee',
      provider: 'claude',
      model: 'sonnet',
    });
    const task = db.createTask({
      agentId: agent.id,
      title: 'Change',
      prompt: 'Update docs',
      kind: 'proposal',
    });
    expect(
      db.updateAgent(agent.id, { teamId: 'team-note', model: '', statusNote: 'Working' }),
    ).toMatchObject({
      teamName: 'note部',
      model: '',
      statusNote: 'Working',
    });
    expect(db.requireTask(task.id).model).toBe('sonnet');
    expect(() => db.deleteAgent(agent.id)).toThrow(
      '未完了の仕事があるため、この社員を削除できません',
    );

    const execution = db.beginExecution('interrupted', task, 1);
    const first = db.appendLog(execution, 'stdout', 'first');
    const last = db.appendLog(execution, 'stderr', 'last');
    const approval = db.requestApproval(execution);
    expect(db.snapshot().agentActivities[agent.id]).toBe('waiting_approval');
    expect(db.listLogs('task', task.id)).toEqual([first, last]);
    expect(db.listLogs('agent', agent.id, 1)).toEqual([last]);
    const queued = db.createTask({ agentId: agent.id, title: 'Next', prompt: 'Check docs' });
    db.recover();
    const snapshot = db.snapshot();
    expect(snapshot.health).toMatchObject({ slotsUsed: 0, pendingApprovals: 0, queuedTasks: 1 });
    expect(snapshot.executions[0]).toMatchObject({ status: 'failed', summary: 'server_restarted' });
    expect(snapshot.approvals[0]).toMatchObject({ id: approval.id, status: 'expired' });
    expect(db.requireTask(task.id)).toMatchObject({
      status: 'failed',
      errorMessage: 'server_restarted',
    });
    db.finishTask(queued.id, 'cancelled', null);
    db.deleteAgent(agent.id);
    expect(db.listLogs('task', task.id)).toEqual([first, last]);
    expect(db.snapshot().agents.some(({ id }) => id === agent.id)).toBe(false);
  } finally {
    db.close();
  }
});

test('ties an external CLI to an agent whose workspace is set through a symlink', () => {
  const directory = mkdtempSync(join(tmpdir(), 'agents-office-cwd-'));
  const physical = join(directory, 'real');
  const linked = join(directory, 'link');
  mkdirSync(physical);
  symlinkSync(physical, linked);
  const db = openOfficeDb();
  try {
    const agent = db.createAgent({
      displayName: '外の人',
      role: 'employee',
      teamId: 'team-dev',
      provider: 'claude',
      workspacePath: linked,
    });
    const state = db.snapshot([
      {
        pid: 1,
        provider: 'claude',
        command: 'claude',
        cwd: join(realpathSync(physical), 'src'),
        observedAt: '2026-11-26T00:00:00.000Z',
      },
    ]);
    expect(state.agentActivities[agent.id]).toBe('external');
    // The agent keeps the workspace as configured.
    expect(state.agents.find(({ id }) => id === agent.id)?.workspacePath).toBe(linked);
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});

test('snapshot exposes original repository paths for restoring worktree attachments (#245-1)', () => {
  const db = openOfficeDb(':memory:');
  try {
    const task = db.createTask({ title: '調査', prompt: '調査', agentId: 'agent-demo' });
    db.saveWorktrees(task.id, [
      { top: '/repo', target: '/old/tree', branch: 'task/test', original: 'main', base: 'abc' },
    ]);
    expect(db.snapshot().tasks.find(({ id }) => id === task.id)).toMatchObject({
      worktreeTargets: ['/old/tree'],
      worktreeSources: [{ top: '/repo', target: '/old/tree' }],
    });
  } finally {
    db.close();
  }
});
