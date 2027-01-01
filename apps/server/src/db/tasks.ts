import { existsSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { isInsideDirectory, isInsideWorktreeRoot, type TaskWorktree } from '../projects/git.ts';
import type { Database } from 'bun:sqlite';
import { tailText } from '@agents-office-app/domain';
import type { Agent, CreateTaskInput, Task, TaskCompletionStatus } from '@agents-office-app/domain';
import { OfficeError, now } from './error.ts';
import { saveRelay } from './task-relay.ts';

export const canonicalPath = (path: string): string => {
  if (!path) return path;
  try {
    return realpathSync(path);
  } catch {
    // Walk up to the deepest existing ancestor when the target path has already been removed.
  }
  const missing: string[] = [];
  let current = resolve(path);
  while (true) {
    const parent = dirname(current);
    if (parent === current) return resolve(path);
    missing.push(basename(current));
    current = parent;
    try {
      return join(realpathSync(current), ...missing.reverse());
    } catch {
      // Keep walking up until an existing ancestor can be resolved.
    }
  }
};

export type ProjectWorktreeTaskRow = Readonly<{
  id: string;
  title: string;
  status: Task['status'];
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  projectId: string | null;
  projectName: string | null;
  workspacePath: string;
  directories: readonly string[];
  worktrees: readonly TaskWorktree[];
}>;

export const createTaskQueries = (sql: Database, requireAgent: (id: string) => Agent) => {
  const getTask = (id: string) =>
    sql.query<Task, [string]>('SELECT * FROM tasks WHERE id = ?').get(id);
  const requireTask = (id: string) => {
    const row = getTask(id);
    if (!row) throw new OfficeError(404, '仕事が見つかりません');
    return row;
  };
  /** `parentTaskId` is set by orchestration only; the HTTP API cannot supply it. */
  const createTask = (input: CreateTaskInput, parentTaskId: string | null = null): Task => {
    const assigned = requireAgent(input.agentId);
    for (const step of input.relay ?? []) requireAgent(step.agentId);
    const id = crypto.randomUUID();
    const timestamp = now();
    const provider = input.provider ?? assigned.provider;
    sql.run(
      `INSERT INTO tasks (id, title, prompt, kind, status, agentId, provider, model, effort, workspacePath,
      createdAt, updatedAt, parentTaskId, projectId, directories, anywhere)
      VALUES (?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.title,
        input.prompt,
        input.kind ?? 'task',
        assigned.id,
        provider,
        input.model ?? (provider === assigned.provider ? assigned.model : ''),
        input.effort ?? assigned.effort,
        input.workspacePath ?? assigned.workspacePath,
        timestamp,
        timestamp,
        parentTaskId,
        input.projectId ?? null,
        JSON.stringify(input.directories ?? []),
        input.anywhere ? 1 : 0,
      ],
    );
    saveRelay(sql, id, input.relay ?? []);
    return requireTask(id);
  };

  const getWorktrees = (id: string): TaskWorktree[] =>
    JSON.parse(
      sql
        .query<{ worktrees: string | null }, [string]>('SELECT worktrees FROM tasks WHERE id = ?')
        .get(id)?.worktrees ?? '[]',
    );
  // Retries use the same set of worktrees. Never discard one while another request uses it.
  const worktreesInUse = (target: string, excludeTaskId?: string) => {
    const normalized = canonicalPath(target);
    const active = sql
      .query<
        { id: string; workspacePath: string; directories: string; worktrees: string | null },
        []
      >('SELECT id, workspacePath, directories, worktrees FROM tasks WHERE completedAt IS NULL')
      .all();
    return active.some((row) => {
      if (excludeTaskId && row.id === excludeTaskId) return false;
      const trees = row.worktrees ? (JSON.parse(row.worktrees) as TaskWorktree[]) : [];
      if (trees.some((tree) => canonicalPath(tree.target) === normalized)) return true;
      const dirs = JSON.parse(row.directories || '[]') as string[];
      return [row.workspacePath, ...dirs].some(
        (dir) => dir && isInsideDirectory(normalized, canonicalPath(dir)),
      );
    });
  };
  const saveWorktrees = (id: string, trees: TaskWorktree[]) =>
    sql.run('UPDATE tasks SET worktrees = ? WHERE id = ?', [JSON.stringify(trees), id]);

  const listTasksForWorktrees = (): ProjectWorktreeTaskRow[] =>
    sql
      .query<
        {
          id: string;
          title: string;
          status: Task['status'];
          createdAt: string;
          updatedAt: string;
          completedAt: string | null;
          projectId: string | null;
          projectName: string | null;
          workspacePath: string;
          directories: string;
          worktrees: string | null;
        },
        []
      >(
        `SELECT t.id, t.title, t.status, t.createdAt, t.updatedAt, t.completedAt,
        t.projectId, p.name AS projectName,
        t.workspacePath, t.directories, t.worktrees
        FROM tasks t
        LEFT JOIN projects p ON p.id = t.projectId
        WHERE t.projectId IS NOT NULL OR t.worktrees IS NOT NULL
        ORDER BY t.createdAt DESC, t.rowid DESC`,
      )
      .all()
      .map((row) => ({
        id: row.id,
        title: row.title,
        status: row.status,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        completedAt: row.completedAt,
        projectId: row.projectId,
        projectName: row.projectName,
        workspacePath: row.workspacePath,
        directories: JSON.parse(row.directories || '[]') as string[],
        worktrees: row.worktrees ? (JSON.parse(row.worktrees) as TaskWorktree[]) : [],
      }));

  const updateWorktreesByTarget = sql.transaction(
    (target: string, update: (tree: TaskWorktree) => boolean) => {
      const normalized = canonicalPath(target);
      const rows = sql
        .query<{ id: string; worktrees: string }, []>(
          'SELECT id, worktrees FROM tasks WHERE worktrees IS NOT NULL',
        )
        .all();
      for (const row of rows) {
        const trees = JSON.parse(row.worktrees) as TaskWorktree[];
        let changed = false;
        for (const tree of trees) {
          if (canonicalPath(tree.target) === normalized && update(tree)) {
            changed = true;
          }
        }
        if (changed) saveWorktrees(row.id, trees);
      }
    },
  );

  const markWorktreeMerged = (target: string, mergedCommit: string) => {
    updateWorktreesByTarget(target, (tree) => {
      if (tree.resolved === 'merge' && tree.mergedCommit === mergedCommit) return false;
      tree.resolved = 'merge';
      tree.mergedCommit = mergedCommit;
      return true;
    });
  };

  const markWorktreeDiscarded = (target: string) => {
    updateWorktreesByTarget(target, (tree) => {
      // A recorded merge can be undone and its work then discarded (#273).
      if (tree.resolved === 'discard' || (tree.resolved && !tree.mergedCommit)) return false;
      tree.resolved = 'discard';
      return true;
    });
  };

  const reopenMergedWorktrees = sql.transaction((targets: readonly string[]) => {
    for (const target of targets) {
      updateWorktreesByTarget(target, (tree) => {
        if (tree.resolved !== 'merge') return false;
        delete tree.resolved;
        return true;
      });
    }
  });

  /**
   * Where a request may change files, as fixed when it was asked: folders besides its workspace,
   * or anywhere for a project without folders.
   */
  const getTaskScope = (id: string) => {
    const row = sql
      .query<{ directories: string; anywhere: number }, [string]>(
        'SELECT directories, anywhere FROM tasks WHERE id = ?',
      )
      .get(id);
    return {
      directories: JSON.parse(row?.directories ?? '[]') as string[],
      anywhere: row?.anywhere === 1,
    };
  };

  const listQueued = () =>
    sql
      .query<Task, []>("SELECT * FROM tasks WHERE status = 'queued' ORDER BY createdAt, rowid")
      .all();

  const setTaskStatus = (id: string, status: Task['status']) => {
    sql.run('UPDATE tasks SET status = ?, updatedAt = ? WHERE id = ?', [status, now(), id]);
  };

  const finishTask = (
    id: string,
    status: TaskCompletionStatus,
    summary: string | null,
    timestamp = now(),
  ) => {
    sql.run(
      `UPDATE tasks SET status = ?, updatedAt = ?, completedAt = ?, resultSummary = ?, errorMessage = ?
      WHERE id = ?`,
      [
        status,
        timestamp,
        timestamp,
        status === 'succeeded' ? summary : null,
        status === 'failed' ? summary : null,
        id,
      ],
    );
    const task = requireTask(id);
    sql.run(
      'INSERT INTO task_completions (taskId, agentId, status, completedAt) VALUES (?, ?, ?, ?)',
      [id, task.agentId, status, timestamp],
    );
    return task;
  };

  const setTaskArchived = sql.transaction((id: string, archived: boolean) => {
    const task = requireTask(id);
    if (archived && !task.completedAt)
      throw new OfficeError(409, '進行中の仕事はアーカイブできません');
    sql.run('UPDATE tasks SET archivedAt = ? WHERE id = ?', [
      archived ? (task.archivedAt ?? now()) : null,
      id,
    ]);
    return requireTask(id);
  });

  const addTaskReply = (task: Task) => {
    if (task.status === 'cancelled') return;
    const previous = sql
      .query<{ text: string }, [string]>('SELECT text FROM task_results WHERE taskId = ?')
      .get(task.id);
    const reply = previous?.text || task.resultSummary || task.errorMessage;
    if (reply) {
      sql.run("INSERT INTO task_context (taskId, text, kind) VALUES (?, ?, 'reply')", [
        task.id,
        tailText(reply, 6000),
      ]);
    }
  };

  const getInstructionRevision = (id: string) =>
    sql
      .query<{ instructionRevision: number }, [string]>(
        'SELECT instructionRevision FROM tasks WHERE id = ?',
      )
      .get(id)?.instructionRevision ?? 0;

  const addTaskInstruction = sql.transaction((id: string, text: string) => {
    const task = requireTask(id);
    const trees = getWorktrees(id);
    if (trees.some((tree) => tree.resolved === 'discard' || !existsSync(tree.target)))
      throw new OfficeError(
        409,
        'この依頼の worktree は削除されています。新しく依頼を作り直してください',
      );
    if (task.parentTaskId || task.archivedAt)
      throw new OfficeError(409, 'この仕事には追加指示を送れません');
    requireAgent(task.agentId);
    if (task.completedAt) {
      if (trees.some((tree) => worktreesInUse(tree.target)))
        throw new OfficeError(409, '別の依頼が作業ツリーを使用中です');
      const mergedTargets = trees
        .filter((tree) => tree.resolved === 'merge')
        .map((tree) => tree.target);
      if (mergedTargets.length) reopenMergedWorktrees(mergedTargets);
      addTaskReply(task);
      reopenTask(id);
    }
    sql.run('UPDATE tasks SET instructionRevision = instructionRevision + 1 WHERE id = ?', [id]);
    sql.run("INSERT INTO task_context (taskId, text, kind) VALUES (?, ?, 'instruction')", [
      id,
      text,
    ]);
    return requireTask(id);
  });

  const resumeTask = sql.transaction((id: string) => {
    const task = requireTask(id);
    if (task.parentTaskId) throw new OfficeError(409, '社員どうしの依頼は再開できません');
    if (task.archivedAt) throw new OfficeError(409, 'アーカイブした仕事は再開できません');
    if (task.status !== 'failed' && task.status !== 'cancelled') {
      throw new OfficeError(409, '失敗または停止した仕事だけを再開できます');
    }
    try {
      requireAgent(task.agentId);
    } catch (error) {
      if (error instanceof OfficeError && error.status === 404) {
        throw new OfficeError(409, '担当の社員が削除されているため、再開できません');
      }
      throw error;
    }
    const scope = getTaskScope(id);
    const trees = getWorktrees(id);
    if (trees.some((tree) => tree.resolved === 'discard' || !existsSync(tree.target))) {
      throw new OfficeError(
        409,
        'この依頼の worktree は削除されています。新しく依頼を作り直してください',
      );
    }
    const missing = [task.workspacePath, ...scope.directories].find(
      (path) => path && !existsSync(path),
    );
    if (missing) {
      throw new OfficeError(
        409,
        isInsideWorktreeRoot(missing)
          ? 'この依頼の worktree は削除されています。新しく依頼を作り直してください'
          : '作業フォルダが見つからないため、再開できません: ' + missing,
      );
    }
    if (trees.some((tree) => worktreesInUse(tree.target, id))) {
      throw new OfficeError(409, '別の依頼が作業ツリーを使用中です');
    }
    const mergedTargets = trees
      .filter((tree) => tree.resolved === 'merge')
      .map((tree) => tree.target);
    if (mergedTargets.length) reopenMergedWorktrees(mergedTargets);
    addTaskReply(task);
    reopenTask(id);
    return requireTask(id);
  });

  /**
   * Forgets the last ending of a request that goes straight on, because an instruction arrived
   * while it ran. An ending the user already saw stays recorded.
   */
  const retractCompletion = (id: string) => {
    sql.run(
      `DELETE FROM task_completions WHERE id = (
      SELECT id FROM task_completions WHERE taskId = ? ORDER BY id DESC LIMIT 1)`,
      [id],
    );
  };

  const reopenTask = (id: string) => {
    sql.run(
      `UPDATE tasks SET status = 'queued', rounds = 0, updatedAt = ?, completedAt = NULL,
      resultSummary = NULL, errorMessage = NULL WHERE id = ?`,
      [now(), id],
    );
    sql.run('DELETE FROM task_results WHERE taskId = ?', [id]);
    // A limit may have been lifted since, so models that could not run get another chance (#219).
    sql.run(
      `UPDATE executions SET failureReason = 'unavailable_before_reopen'
      WHERE taskId = ? AND failureReason = 'unavailable'`,
      [id],
    );
  };

  return {
    createTask,
    getWorktrees,
    saveWorktrees,
    worktreesInUse,
    listTasksForWorktrees,
    markWorktreeMerged,
    markWorktreeDiscarded,
    reopenMergedWorktrees,
    getTaskScope,
    requireTask,
    listQueued,
    setTaskStatus,
    finishTask,
    setTaskArchived,
    addTaskInstruction,
    resumeTask,
    addTaskReply,
    getInstructionRevision,
    reopenTask,
    retractCompletion,
  };
};
