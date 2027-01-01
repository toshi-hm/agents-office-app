import { existsSync, statSync } from 'node:fs';
import { lstat, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { truncateText } from '@agents-office-app/domain';
import type {
  CreateWorktreePrInput,
  OpenWorktreeApp,
  Project,
  ProjectWorktree,
  WorktreeBulkCleanupResult,
  WorktreePrResult,
  WorktreeTaskLink,
} from '@agents-office-app/domain';
import { OfficeError } from '../db/error.ts';
import { canonicalPath, type ProjectWorktreeTaskRow } from '../db/tasks.ts';
import { withWorktreeLock } from '../http/routes/changes.ts';
import {
  cleanupMergedWorktree,
  hasUnmergedStagedChanges,
  isMergeUndone,
  isStillMerged,
  listIgnoredEntries,
  snapshotWorktree,
} from './changes.ts';
import { deleteUnattachedBranch, gitAsync, isInsideDirectory } from './git.ts';
import { hasUnsavedNestedWork, listNestedRepositories } from './nested-repositories.ts';

const AGENTS_OFFICE_BRANCH_PREFIX = 'agents-office/';
const GITHUB_REMOTE_PATTERN = /github\.com[:/]/;

const GUI_EDITOR_APPS = [
  { bin: 'cursor', app: '/Applications/Cursor.app' },
  { bin: 'code', app: '/Applications/Visual Studio Code.app' },
  { bin: 'zed', app: '/Applications/Zed.app' },
  { bin: 'subl', app: '/Applications/Sublime Text.app' },
] as const;

export type WorktreeLauncher = (app: OpenWorktreeApp, target: string) => Promise<void>;

export type GhRunner = (
  cwd: string,
  args: readonly string[],
) => Promise<{ success: boolean; stdout: string; stderr: string }>;

export type PorcelainWorktreeEntry = Readonly<{
  target: string;
  branch: string;
}>;

/** Parses `git worktree list --porcelain` stdout into worktree path and branch entries. */
export const parseWorktreeListPorcelain = (stdout: string): PorcelainWorktreeEntry[] => {
  const entries: PorcelainWorktreeEntry[] = [];
  for (const block of stdout.split(/\r?\n\r?\n/)) {
    let target = '';
    let branch = '';
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('worktree ')) target = line.slice('worktree '.length).trim();
      else if (line.startsWith('branch refs/heads/'))
        branch = line.slice('branch refs/heads/'.length).trim();
    }
    if (target) entries.push({ target, branch });
  }
  return entries;
};

/** Picks the GitHub remote name from `git remote -v` output, preferring `origin`. */
export const pickGitHubRemote = (stdout: string): string | null => {
  const remotes = new Map<string, string>();
  for (const line of stdout.split(/\r?\n/)) {
    const match = /^(\S+)\s+(\S+)\s+\(push\)$/.exec(line.trim());
    if (!match) continue;
    const [, name, url] = match;
    if (name && url && GITHUB_REMOTE_PATTERN.test(url)) {
      remotes.set(name, url);
    }
  }
  if (remotes.has('origin')) return 'origin';
  return remotes.keys().next().value ?? null;
};

const readAheadBehind = async (
  target: string,
  original: string,
  head = 'HEAD',
): Promise<{ ahead: number | null; behind: number | null }> => {
  if (!original) return { ahead: null, behind: null };
  const result = await gitAsync([
    '-C',
    target,
    'rev-list',
    '--left-right',
    '--count',
    `refs/heads/${original}...${head}`,
  ]);
  if (!result.success) return { ahead: null, behind: null };
  const [behindRaw, aheadRaw] = result.stdout.trim().split(/\s+/);
  const behind = Number(behindRaw);
  const ahead = Number(aheadRaw);
  if (!Number.isFinite(behind) || !Number.isFinite(ahead)) {
    return { ahead: null, behind: null };
  }
  return { ahead, behind };
};

const readDirty = async (target: string, mergedCommit?: string): Promise<boolean> => {
  if (mergedCommit) {
    try {
      const merged = await gitAsync(['-C', target, 'rev-parse', `${mergedCommit}^{tree}`]);
      if (!merged.success) return true;
      if ((await snapshotWorktree(target)) !== merged.stdout.trim()) return true;
      // Staged index changes are invisible to the snapshot, but deleting the worktree would
      // destroy them. Ignored files are too; they are reported apart, in `ignored`.
      return await hasUnmergedStagedChanges(target, mergedCommit);
    } catch {
      return true;
    }
  }
  // Said outright: with `status.showUntrackedFiles=no` new files would count as nothing to lose.
  const status = await gitAsync([
    '-C',
    target,
    'status',
    '--porcelain',
    '--untracked-files=normal',
  ]);
  return !status.success || status.stdout.trim().length > 0;
};

/**
 * Newest mtime of any entry under `target`, excluding `.git` and without following symlinks.
 * The root directory mtime alone is not an activity signal: editing a file's contents, or a
 * nested file, does not update it. The entry cap keeps huge trees (e.g. `node_modules`)
 * from making listing unbounded.
 */
const latestFileMtimeMs = async (target: string): Promise<number | null> => {
  let latest: number | null = null;
  const stack = [target];
  let visited = 0;
  while (stack.length > 0) {
    const current = stack.pop()!;
    let info;
    try {
      info = await lstat(current);
    } catch {
      continue;
    }
    if (latest === null || info.mtimeMs > latest) latest = info.mtimeMs;
    if (!info.isDirectory()) continue;
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name === '.git') continue;
      stack.push(join(current, entry.name));
      if (++visited > 100_000) return latest;
    }
  }
  return latest;
};

/** Latest recorded activity: newest linked task update, HEAD commit time, or any file's mtime. */
export const readLastActivityAt = async (
  target: string,
  tasks: readonly ProjectWorktreeTaskRow[],
): Promise<string | undefined> => {
  let latest: number | null = null;
  for (const task of tasks) {
    const time = Date.parse(task.updatedAt);
    if (!Number.isNaN(time) && (latest === null || time > latest)) latest = time;
  }
  const [head, fileMtime] = await Promise.all([
    gitAsync(['-C', target, 'log', '-1', '--format=%ct']),
    latestFileMtimeMs(target),
  ]);
  if (head.success) {
    const time = Number.parseInt(head.stdout.trim(), 10) * 1000;
    if (Number.isFinite(time) && (latest === null || time > latest)) latest = time;
  }
  if (fileMtime !== null && (latest === null || fileMtime > latest)) latest = fileMtime;
  return latest === null ? undefined : new Date(latest).toISOString();
};

const readCreatedAtFallback = async (target: string): Promise<string> => {
  try {
    const info = await stat(target);
    const time = info.birthtimeMs > 0 ? info.birthtime : info.mtime;
    return time.toISOString();
  } catch {
    return new Date(0).toISOString();
  }
};

type WorktreeCandidate = {
  target: string;
  top: string;
  branch: string;
  original: string;
  base: string;
  resolved?: ProjectWorktree['resolved'];
  mergedCommit?: string;
  tasks: Map<string, ProjectWorktreeTaskRow>;
};

const toTaskLink = (task: ProjectWorktreeTaskRow): WorktreeTaskLink => ({
  id: task.id,
  title: task.title,
  status: task.status,
  createdAt: task.createdAt,
});

const resolveOtherProject = (
  projectId: string,
  tasks: readonly ProjectWorktreeTaskRow[],
): ProjectWorktree['otherProject'] => {
  if (tasks.some((task) => task.projectId === projectId)) return undefined;
  const foreign = tasks.filter(
    (task): task is ProjectWorktreeTaskRow & { projectId: string } =>
      Boolean(task.projectId) && task.projectId !== projectId,
  );
  const picked = foreign.find((task) => task.projectName !== null) ?? foreign[0];
  return picked ? { id: picked.projectId, name: picked.projectName } : undefined;
};

const inspectProjectRepos = async (project: Project) => {
  const repoGithub = new Map<string, boolean>();
  const tops: string[] = [];
  for (const dir of project.directories) {
    if (!dir.git || !existsSync(dir.path)) continue;
    const found = await gitAsync(['-C', dir.path, 'rev-parse', '--show-toplevel']);
    if (!found.success) continue;
    const top = canonicalPath(found.stdout.trim());
    if (!repoGithub.has(top)) tops.push(top);
    repoGithub.set(top, (repoGithub.get(top) ?? false) || dir.github);
  }
  return { tops, repoGithub };
};

const collectCandidates = async (
  project: Project,
  tasks: readonly ProjectWorktreeTaskRow[],
): Promise<{
  candidates: Map<string, WorktreeCandidate>;
  repoGithub: Map<string, boolean>;
}> => {
  const { tops, repoGithub } = await inspectProjectRepos(project);
  const dbByTarget = new Map<string, WorktreeCandidate>();

  for (const task of tasks) {
    for (const tree of task.worktrees) {
      if (tree.resolved === 'discard' || !existsSync(tree.target)) continue;
      const target = canonicalPath(tree.target);
      const top = canonicalPath(tree.top);
      let entry = dbByTarget.get(target);
      if (!entry) {
        entry = {
          target,
          top,
          branch: tree.branch,
          original: tree.original,
          base: tree.base,
          resolved: tree.resolved,
          mergedCommit: tree.mergedCommit,
          tasks: new Map(),
        };
        dbByTarget.set(target, entry);
      } else if (!entry.original && tree.original) {
        entry.original = tree.original;
      }
      entry.tasks.set(task.id, task);
    }
  }

  const candidates = new Map<string, WorktreeCandidate>();
  for (const [target, entry] of dbByTarget) {
    if ([...entry.tasks.values()].some((task) => task.projectId === project.id)) {
      candidates.set(target, {
        ...entry,
        tasks: new Map(entry.tasks),
      });
    }
  }

  for (const top of tops) {
    const listed = await gitAsync(['-C', top, 'worktree', 'list', '--porcelain']);
    if (!listed.success) continue;
    for (const parsed of parseWorktreeListPorcelain(listed.stdout)) {
      if (!parsed.branch.startsWith(AGENTS_OFFICE_BRANCH_PREFIX) || !existsSync(parsed.target)) {
        continue;
      }
      const target = canonicalPath(parsed.target);
      if (target === top) continue;
      const existing = candidates.get(target);
      if (existing) {
        if (parsed.branch) existing.branch = parsed.branch;
        const dbEntry = dbByTarget.get(target);
        if (dbEntry) {
          for (const [taskId, task] of dbEntry.tasks) {
            existing.tasks.set(taskId, task);
          }
        }
        continue;
      }
      const fromOtherDb = dbByTarget.get(target);
      if (fromOtherDb) {
        candidates.set(target, {
          ...fromOtherDb,
          branch: parsed.branch || fromOtherDb.branch,
          tasks: new Map(fromOtherDb.tasks),
        });
        continue;
      }
      const linked = new Map<string, ProjectWorktreeTaskRow>();
      for (const task of tasks) {
        if (
          task.worktrees.some(
            (tree) => tree.resolved === 'discard' && canonicalPath(tree.target) === target,
          )
        ) {
          continue;
        }
        const paths = [task.workspacePath, ...task.directories];
        if (paths.some((path) => path && isInsideDirectory(target, canonicalPath(path)))) {
          linked.set(task.id, task);
        }
      }
      candidates.set(target, {
        target,
        top,
        branch: parsed.branch,
        original: '',
        base: '',
        tasks: linked,
      });
    }
  }

  return { candidates, repoGithub };
};

/** Lists all active git worktrees belonging to a project, querying git asynchronously. */
export const listProjectWorktrees = async (
  project: Project,
  tasks: readonly ProjectWorktreeTaskRow[],
  isTargetInUse: (target: string) => boolean,
): Promise<ProjectWorktree[]> => {
  const { candidates, repoGithub } = await collectCandidates(project, tasks);
  const items = await Promise.all(
    [...candidates.values()].map(async (listed): Promise<ProjectWorktree> => {
      // Undone in the original branch: what the worktree holds is unmerged work again (#273).
      const candidate = (await isMergeUndone(listed))
        ? { ...listed, resolved: undefined, mergedCommit: undefined }
        : listed;
      const inUse = isTargetInUse(candidate.target);
      const resolved =
        candidate.resolved ?? (!inUse && (await isStillMerged(candidate)) ? 'merge' : undefined);
      const mergedCommit = resolved === 'merge' ? candidate.mergedCommit : undefined;
      const [dirty, ignored, divergence, fallbackCreatedAt, lastActivityAt] = await Promise.all([
        // Work held only by a nested repository is lost with the worktree too (#249).
        Promise.all([
          readDirty(candidate.target, mergedCommit),
          hasUnsavedNestedWork(candidate.target).catch(() => true),
        ]).then((found) => found.includes(true)),
        // Null when git cannot tell, which counts as unsafe to delete.
        listIgnoredEntries(candidate.target).catch(() => null),
        readAheadBehind(candidate.target, candidate.original),
        candidate.tasks.size > 0 ? Promise.resolve('') : readCreatedAtFallback(candidate.target),
        readLastActivityAt(candidate.target, [...candidate.tasks.values()]),
      ]);
      const unreachable =
        divergence.ahead === null
          ? candidate.branch.startsWith(AGENTS_OFFICE_BRANCH_PREFIX)
            ? await countUnreachableCommits(candidate.top, candidate.branch)
            : 0
          : undefined;
      const linkedTaskRows = [...candidate.tasks.values()].sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt),
      );
      const linkedTasks = linkedTaskRows.map(toTaskLink);
      const otherProject = resolveOtherProject(project.id, linkedTaskRows);
      const createdAt = linkedTasks.at(-1)?.createdAt ?? fallbackCreatedAt;
      return {
        target: candidate.target,
        top: candidate.top,
        branch: candidate.branch,
        original: candidate.original,
        createdAt,
        ...(lastActivityAt ? { lastActivityAt } : {}),
        resolved,
        mergedCommit: candidate.mergedCommit,
        dirty: dirty || ignored === null,
        ...(ignored?.length ? { ignored } : {}),
        ahead: divergence.ahead,
        behind: divergence.behind,
        ...(unreachable !== undefined ? { unreachable } : {}),
        github: repoGithub.get(candidate.top) ?? false,
        inUse,
        tasks: linkedTasks,
        ...(otherProject ? { otherProject } : {}),
      };
    }),
  );
  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
};

/**
 * Merged worktrees untouched for at least `olderThanDays` days and still safe to delete: the
 * merged snapshot matches, no unmerged commits or ignored files remain, and no active request uses
 * them.
 */
export const staleMergedWorktrees = (
  worktrees: readonly ProjectWorktree[],
  now: Date,
  olderThanDays: number,
): ProjectWorktree[] =>
  worktrees
    .filter(
      (worktree) =>
        worktree.resolved === 'merge' &&
        Boolean(worktree.mergedCommit) &&
        Boolean(worktree.original) &&
        !worktree.inUse &&
        !worktree.dirty &&
        !worktree.ignored?.length &&
        worktree.ahead === 0 &&
        !worktree.otherProject?.name &&
        Boolean(worktree.lastActivityAt) &&
        now.getTime() - Date.parse(worktree.lastActivityAt!) >= olderThanDays * 86_400_000,
    )
    .sort((a, b) => (a.lastActivityAt ?? '').localeCompare(b.lastActivityAt ?? ''));

/** Told what was deleted; `mergedCommit` is set when its changes had been merged before. */
type OnRemoved = (target: string, mergedCommit: string | null) => void;

/** Deletes every stale merged worktree, re-verifying each one under its lock; failures are reported, not fatal. */
export const bulkCleanupMergedWorktrees = async (
  project: Project,
  tasks: readonly ProjectWorktreeTaskRow[],
  isTargetInUse: (target: string) => boolean,
  olderThanDays: number,
  onRemoved: OnRemoved,
  now: Date = new Date(),
): Promise<WorktreeBulkCleanupResult> => {
  const deleted: string[] = [];
  const skipped: { target: string; reason: string }[] = [];
  for (const worktree of staleMergedWorktrees(
    await listProjectWorktrees(project, tasks, isTargetInUse),
    now,
    olderThanDays,
  )) {
    try {
      await withWorktreeLock(worktree.target, async () => {
        if (isTargetInUse(worktree.target)) throw new OfficeError(409, '使用中です');
        await cleanupMergedWorktree({
          top: worktree.top,
          target: worktree.target,
          branch: worktree.branch,
          original: worktree.original,
          base: '',
          mergedCommit: worktree.mergedCommit,
          resolved: 'merge',
        });
      });
      deleted.push(worktree.target);
      onRemoved(worktree.target, worktree.mergedCommit ?? null);
    } catch (reason: unknown) {
      skipped.push({
        target: worktree.target,
        reason: reason instanceof Error ? reason.message : '削除できませんでした',
      });
    }
  }
  return { deleted, skipped };
};

const findProjectWorktree = async (
  project: Project,
  target: string,
  tasks: readonly ProjectWorktreeTaskRow[],
  isTargetInUse: (target: string) => boolean,
): Promise<ProjectWorktree> => {
  const worktrees = await listProjectWorktrees(project, tasks, isTargetInUse);
  const normalized = canonicalPath(target);
  const found = worktrees.find((item) => canonicalPath(item.target) === normalized);
  if (!found) throw new OfficeError(404, 'worktree が見つかりません');
  return found;
};

/**
 * Counts commits on `branch` that no other local branch, remote-tracking branch or tag contains —
 * the commits `branch -D` would lose. Returns null when git cannot tell, which callers treat as
 * unsafe (#133).
 */
export const countUnreachableCommits = async (
  top: string,
  branch: string,
  ref = `refs/heads/${branch}`,
): Promise<number | null> => {
  const result = await gitAsync([
    '-C',
    top,
    'rev-list',
    '--count',
    ref,
    '--not',
    // `--exclude` patterns for `--branches` must not start with refs/heads/.
    `--exclude=${branch}`,
    '--branches',
    '--remotes',
    '--tags',
  ]);
  if (!result.success) return null;
  const count = Number.parseInt(result.stdout.trim(), 10);
  return Number.isNaN(count) ? null : count;
};

/**
 * Removes a project worktree and its dedicated branch after verifying it is unused. A worktree with
 * uncommitted changes or commits not on its original branch is removed only with `force`, because
 * `worktree remove --force` and `branch -D` lose that work for good (#100).
 */
export const deleteProjectWorktree = async (
  project: Project,
  target: string,
  tasks: readonly ProjectWorktreeTaskRow[],
  isTargetInUse: (target: string) => boolean,
  onRemoved: OnRemoved,
  force = false,
): Promise<void> => {
  const found = await findProjectWorktree(project, target, tasks, isTargetInUse);
  if (found.otherProject && found.otherProject.name !== null) {
    throw new OfficeError(
      409,
      `別プロジェクト「${found.otherProject.name}」の worktree のため削除できません。該当プロジェクトから操作してください`,
    );
  }
  if (found.inUse || isTargetInUse(found.target)) {
    throw new OfficeError(409, '進行中の依頼が使用しているため削除できません');
  }
  // #133, #150: when the original branch is unknown, `ahead` is null and `unreachable` holds the
  // count of commits no other branch, remote, or tag contains (or null when git could not tell).
  const unknownBaseLoss = found.ahead === null ? (found.unreachable ?? null) : 0;
  if (!force && (found.dirty || (found.ahead ?? 0) > 0 || unknownBaseLoss !== 0)) {
    throw new OfficeError(
      409,
      'この worktree には未コミットの変更か未マージのコミットがあります。失われてもよいことを確認してから削除してください',
    );
  }
  if (!force && found.ignored?.length) {
    throw new OfficeError(
      409,
      'この worktree には Git の管理対象外のファイルがあります。失われてもよいことを確認してから削除してください',
    );
  }
  await withWorktreeLock(found.target, async () => {
    if (isTargetInUse(found.target)) {
      throw new OfficeError(409, '進行中の依頼が使用しているため削除できません');
    }
    const realTarget = canonicalPath(found.target);
    const realTop = canonicalPath(found.top);
    if (realTarget === realTop) {
      throw new OfficeError(409, '元のリポジトリ本体は削除できません');
    }
    const [targetCommon, topCommon] = await Promise.all([
      gitAsync(['-C', found.target, 'rev-parse', '--path-format=absolute', '--git-common-dir']),
      gitAsync(['-C', found.top, 'rev-parse', '--path-format=absolute', '--git-common-dir']),
    ]);
    if (
      !targetCommon.success ||
      !topCommon.success ||
      canonicalPath(targetCommon.stdout.trim()) !== canonicalPath(topCommon.stdout.trim())
    ) {
      throw new OfficeError(409, '作業ツリーが変更されています');
    }
    // A different editor/process can change the tree while we are waiting for the earlier list.
    // Recheck the current branch and any unmerged or ignored work immediately before removal.
    const branch = await gitAsync(['-C', found.target, 'branch', '--show-current']);
    if (!branch.success) throw new OfficeError(409, '作業ツリーが変更されています');
    // An agent may have moved on to a branch of its own. That branch stays in the repository, and
    // commits on none are counted in `ahead`, so the worktree can go like any other.
    const switched = branch.stdout.trim() !== found.branch;
    if (!force && !switched && found.resolved === 'merge' && found.mergedCommit) {
      // A squash-merged snapshot can look dirty to git even when it is safe. Use the existing
      // merged cleanup, which verifies the current snapshot/index/branch and deletes its ref by CAS.
      await cleanupMergedWorktree({ ...found, base: '' });
      onRemoved(found.target, found.mergedCommit);
      return;
    }
    let expectedHead: string | undefined;
    if (!force) {
      const head = await gitAsync(['-C', found.target, 'rev-parse', 'HEAD']);
      expectedHead = head.success ? head.stdout.trim() : undefined;
      if (!expectedHead) throw new OfficeError(409, '作業ツリーが変更されています');
      const [dirty, divergence] = await Promise.all([
        readDirty(found.target),
        readAheadBehind(found.target, found.original, expectedHead),
      ]);
      const unreachable =
        divergence.ahead === null && found.branch.startsWith(AGENTS_OFFICE_BRANCH_PREFIX)
          ? await countUnreachableCommits(found.top, found.branch, expectedHead)
          : 0;
      const unsaved = await hasUnsavedNestedWork(found.target).catch(() => true);
      if (dirty || unsaved || (divergence.ahead ?? 0) > 0 || unreachable !== 0) {
        throw new OfficeError(
          409,
          'この worktree には未コミットの変更か未マージのコミットがあります。失われてもよいことを確認してから削除してください',
        );
      }
      // Git's normal remove still deletes ignored files, so inspect those last.
      const ignored = await listIgnoredEntries(found.target);
      if (ignored.length) {
        throw new OfficeError(
          409,
          'この worktree には Git の管理対象外のファイルがあります。失われてもよいことを確認してから削除してください',
        );
      }
    }
    // Git never removes a worktree holding a checked-out submodule without --force (#250).
    const nested = force ? [] : await listNestedRepositories(found.target);
    const removed = await gitAsync([
      '-C',
      found.top,
      'worktree',
      'remove',
      ...(force || nested.length ? ['--force'] : []),
      found.target,
    ]);
    if (!removed.success) {
      if (existsSync(found.target)) {
        throw new OfficeError(409, removed.stderr || 'worktree を削除できませんでした');
      }
      await gitAsync(['-C', found.top, 'worktree', 'prune']);
    }
    if (found.branch.startsWith(AGENTS_OFFICE_BRANCH_PREFIX)) {
      const exists = await gitAsync([
        '-C',
        found.top,
        'rev-parse',
        '--verify',
        `refs/heads/${found.branch}`,
      ]);
      if (exists.success) {
        if (switched) {
          // Nobody was told what the dedicated branch holds, so it goes only when that is nothing.
          if ((await countUnreachableCommits(found.top, found.branch)) === 0) {
            await deleteUnattachedBranch(found.top, found.branch, exists.stdout.trim());
          }
        } else if (expectedHead) {
          await deleteUnattachedBranch(found.top, found.branch, expectedHead);
        } else {
          const deleted = await gitAsync(['-C', found.top, 'branch', '-D', found.branch]);
          if (!deleted.success) {
            throw new OfficeError(409, deleted.stderr || 'ブランチを削除できませんでした');
          }
        }
      }
    }
    onRemoved(found.target, (found.resolved === 'merge' && found.mergedCommit) || null);
  });
};

const runCommand = async (args: readonly string[], cwd?: string, timeout = 15_000) => {
  const child = Bun.spawn([...args], { cwd, stdout: 'pipe', stderr: 'pipe', timeout });
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { success: code === 0, stdout, stderr: stderr.trim() };
};

const resolveEditorCommand = (target: string): string[] => {
  const preferred = (process.env.VISUAL || process.env.EDITOR || '').trim().split(/\s+/)[0] ?? '';
  if (preferred) {
    const matched = GUI_EDITOR_APPS.find(
      ({ bin }) => preferred === bin || preferred.endsWith('/' + bin),
    );
    if (matched) {
      if (existsSync(matched.app)) return ['open', '-a', matched.app, '--', target];
      const executable = Bun.which(matched.bin, { PATH: process.env.PATH });
      if (executable) return [executable, target];
    }
  }
  for (const candidate of GUI_EDITOR_APPS) {
    if (existsSync(candidate.app)) return ['open', '-a', candidate.app, '--', target];
    const executable = Bun.which(candidate.bin, { PATH: process.env.PATH });
    if (executable) return [executable, target];
  }
  return ['open', '-t', '--', target];
};

export const defaultWorktreeLauncher: WorktreeLauncher = async (app, target) => {
  const command = app === 'finder' ? ['open', '--', target] : resolveEditorCommand(target);
  const result = await runCommand(command);
  if (!result.success) {
    throw new OfficeError(
      409,
      result.stderr ||
        (app === 'finder' ? 'Finder を開けませんでした' : 'エディタを開けませんでした'),
    );
  }
};

/** Opens a project worktree directory in Finder or an editor. */
export const openProjectWorktree = async (
  project: Project,
  target: string,
  app: OpenWorktreeApp,
  tasks: readonly ProjectWorktreeTaskRow[],
  isTargetInUse: (target: string) => boolean,
  launcher: WorktreeLauncher = defaultWorktreeLauncher,
): Promise<void> => {
  const found = await findProjectWorktree(project, target, tasks, isTargetInUse);
  if (!existsSync(found.target) || !statSync(found.target).isDirectory()) {
    throw new OfficeError(409, 'worktree のフォルダが見つかりません');
  }
  await launcher(app, found.target);
};

export const defaultGhRunner: GhRunner = async (cwd, args) => {
  const executable = Bun.which('gh', { PATH: process.env.PATH });
  if (!executable) {
    throw new OfficeError(
      409,
      'gh CLI が見つかりません。GitHub CLI をインストールしてログインしてください',
    );
  }
  return runCommand([executable, ...args], cwd, 120_000);
};

/** Pushes a project worktree branch to GitHub and opens a pull request via `gh`. */
export const createProjectWorktreePr = async (
  project: Project,
  input: CreateWorktreePrInput,
  tasks: readonly ProjectWorktreeTaskRow[],
  isTargetInUse: (target: string) => boolean,
  ghRunner: GhRunner = defaultGhRunner,
): Promise<WorktreePrResult> => {
  const found = await findProjectWorktree(project, input.target, tasks, isTargetInUse);
  if (found.otherProject && found.otherProject.name !== null) {
    throw new OfficeError(
      409,
      `別プロジェクト「${found.otherProject.name}」の worktree のため PR を作成できません。該当プロジェクトから操作してください`,
    );
  }
  if (!found.github) {
    throw new OfficeError(409, 'GitHub リポジトリではないため PR を作成できません');
  }
  if (found.inUse || isTargetInUse(found.target)) {
    throw new OfficeError(409, '進行中の依頼が使用しているため PR を作成できません');
  }
  return withWorktreeLock(found.target, async () => {
    if (isTargetInUse(found.target)) {
      throw new OfficeError(409, '進行中の依頼が使用しているため PR を作成できません');
    }
    const [dirty, divergence, remotes] = await Promise.all([
      readDirty(found.target, found.resolved === 'merge' ? found.mergedCommit : undefined),
      readAheadBehind(found.target, found.original),
      gitAsync(['-C', found.target, 'remote', '-v']),
    ]);
    if (dirty) {
      throw new OfficeError(
        409,
        '未コミットの変更があるため push できません。先にコミットしてください',
      );
    }
    if (found.original && divergence.ahead === 0) {
      throw new OfficeError(
        409,
        `元ブランチ（${found.original}）より先のコミットがないため PR を作成できません`,
      );
    }
    const remote = remotes.success ? pickGitHubRemote(remotes.stdout) : null;
    if (!remote) {
      throw new OfficeError(409, 'GitHub のリモートが見つかりません');
    }
    const pushed = await gitAsync(
      ['-C', found.target, 'push', '-u', remote, `HEAD:refs/heads/${found.branch}`],
      120_000,
      { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    );
    if (!pushed.success) {
      throw new OfficeError(409, 'push に失敗しました: ' + (pushed.stderr || 'git push error'));
    }
    const title = truncateText(input.title?.trim() || found.tasks[0]?.title || found.branch, 200);
    const body =
      input.body !== undefined
        ? input.body
        : found.tasks[0]
          ? `依頼「${found.tasks[0].title}」の作業ブランチです。`
          : '';
    const args = [
      'pr',
      'create',
      '--head',
      found.branch,
      ...(found.original ? ['--base', found.original] : []),
      '--title',
      title,
      '--body',
      body,
      ...(input.draft ? ['--draft'] : []),
    ];
    const created = await ghRunner(found.target, args);
    if (!created.success) {
      // The push above already updated it (#277).
      const existing = /already exists:?\s+(https?:\/\/\S+)/.exec(created.stderr)?.[1];
      if (existing) return { url: existing, branch: found.branch };
      throw new OfficeError(
        409,
        'PR の作成に失敗しました: ' + (created.stderr || created.stdout.trim() || 'gh error'),
      );
    }
    const lines = created.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const url = lines.find((line) => /^https?:\/\//.test(line)) ?? lines.at(-1) ?? '';
    return { url, branch: found.branch };
  });
};
