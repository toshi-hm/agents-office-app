import { existsSync } from 'node:fs';
import { mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import type { ChangeAction, ChangeSummary } from '@agents-office-app/domain';
import { OfficeError } from '../db/error.ts';
import { detectGitVersion, gitAsync, type TaskWorktree } from './git.ts';

/** Whether a merge is already in progress in `cwd` (a `MERGE_HEAD` exists). */
const hasMergeHead = async (cwd: string) =>
  (await gitAsync(['-C', cwd, 'rev-parse', '-q', '--verify', 'MERGE_HEAD'])).success;

const AGENTS_OFFICE_BRANCH_PREFIX = 'agents-office/';

const run = async (cwd: string, args: string[], index?: string) => {
  const result = await gitAsync(
    ['-C', cwd, ...args],
    120000,
    index ? { ...process.env, GIT_INDEX_FILE: index } : process.env,
  );
  if (!result.success) throw new OfficeError(409, result.stderr || 'Git の操作に失敗しました');
  return result.stdout.replace(/\n$/, '');
};

// Build a snapshot without staging anything in the user's index.
export const snapshotWorktree = async (target: string) => {
  const dir = await mkdtemp(join(tmpdir(), 'office-index-'));
  try {
    const index = join(dir, 'index');
    await run(target, ['read-tree', 'HEAD'], index);
    await run(target, ['add', '-A'], index);
    return await run(target, ['write-tree'], index);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
};

const openText = async (path: string) => {
  const child = Bun.spawn(['open', '-t', path], { stderr: 'pipe', timeout: 15000 });
  const [code, message] = await Promise.all([child.exited, new Response(child.stderr).text()]);
  if (code !== 0) throw new OfficeError(409, message || 'エディタを開けませんでした');
};

type MergedCleanupState =
  Readonly<{ safe: true; head: string; version: string }> | Readonly<{ safe: false }>;

/**
 * True when the worktree contains ignored untracked files. `snapshotWorktree` stages with
 * `git add -A`, which respects `.gitignore`, so ignored files would otherwise pass the tree-hash
 * check and be destroyed by `worktree remove --force`. Fails closed when git cannot tell.
 */
export const hasIgnoredUntrackedFiles = async (target: string): Promise<boolean> => {
  const result = await gitAsync([
    '-C',
    target,
    'ls-files',
    '--others',
    '--ignored',
    '--exclude-standard',
    '-z',
  ]);
  if (!result.success) return true;
  return result.stdout.length > 0;
};

/**
 * True when the real index holds a staged change that is not part of `mergedCommit`, i.e. a
 * path where the index differs from both HEAD and the merged commit. `snapshotWorktree`
 * stages into a temporary index, so a staged-only change (worktree restored to HEAD) is
 * invisible to the tree-hash check yet destroyed by `worktree remove --force`. Staged content
 * already included in the merge is safe. Fails closed when git cannot tell.
 */
export const hasUnmergedStagedChanges = async (
  target: string,
  mergedCommit: string,
): Promise<boolean> => {
  const [vsHead, vsMerged] = await Promise.all([
    gitAsync(['-C', target, 'diff-index', '--cached', '--name-only', '-z', 'HEAD']),
    gitAsync(['-C', target, 'diff-index', '--cached', '--name-only', '-z', mergedCommit]),
  ]);
  if (!vsHead.success || !vsMerged.success) return true;
  const mergedPaths = new Set(vsMerged.stdout.split('\0').filter(Boolean));
  return vsHead.stdout.split('\0').some((path) => path && mergedPaths.has(path));
};

/**
 * Verifies that a merged worktree still matches its recorded `mergedCommit` tree, has zero
 * unmerged commits ahead of `original`, contains no ignored untracked files or staged index
 * changes, and points to the expected repo/branch before allowing lossless deletion (#144, #146).
 */
const inspectMergedCleanupState = async (tree: TaskWorktree): Promise<MergedCleanupState> => {
  const { top, target, branch, original, mergedCommit } = tree;
  if (!mergedCommit || !original || !existsSync(target) || !existsSync(top)) {
    return { safe: false };
  }
  try {
    const git = (...args: string[]) => run(target, args);
    const source = (...args: string[]) => run(top, args);
    const [currentBranch, targetTop, realTarget, realTop, targetCommon, topCommon] =
      await Promise.all([
        git('branch', '--show-current'),
        git('rev-parse', '--show-toplevel').then((dir) => realpath(dir)),
        realpath(target),
        realpath(top),
        git('rev-parse', '--path-format=absolute', '--git-common-dir'),
        source('rev-parse', '--path-format=absolute', '--git-common-dir'),
      ]);
    if (
      currentBranch !== branch ||
      targetTop !== realTarget ||
      realTarget === realTop ||
      targetCommon !== topCommon
    ) {
      return { safe: false };
    }
    const [mergedTreeRes, aheadRes, head, hash, indexTree, hasIgnored, staged] = await Promise.all([
      gitAsync(['-C', target, 'rev-parse', `${mergedCommit}^{tree}`]),
      gitAsync(['-C', target, 'rev-list', '--count', `refs/heads/${original}..HEAD`]),
      git('rev-parse', 'HEAD'),
      snapshotWorktree(target),
      git('write-tree'),
      hasIgnoredUntrackedFiles(target),
      hasUnmergedStagedChanges(target, mergedCommit),
    ]);
    // A staged-only change not in the merge is invisible to the snapshot hash above but
    // would be destroyed by `worktree remove --force`.
    if (hasIgnored || staged) return { safe: false };
    if (!mergedTreeRes.success || hash !== mergedTreeRes.stdout.trim()) {
      return { safe: false };
    }
    if (!aheadRes.success) return { safe: false };
    const ahead = Number.parseInt(aheadRes.stdout.trim(), 10);
    if (!Number.isFinite(ahead) || ahead !== 0) return { safe: false };
    return { safe: true, head, version: [head, hash, indexTree].join(':') };
  } catch {
    return { safe: false };
  }
};

/**
 * Removes a merged worktree and its dedicated `agents-office/*` branch only after verifying it
 * matches the merged commit with zero unmerged commits. Returns `true` when deleted.
 */
export const cleanupMergedWorktree = async (
  tree: TaskWorktree,
  expectedVersion?: string,
): Promise<boolean> => {
  if (!existsSync(tree.target)) return true;
  const state = await inspectMergedCleanupState(tree);
  if (!state.safe) {
    throw new OfficeError(409, '作業ツリーに未マージの変更があるため削除できません');
  }
  if (expectedVersion !== undefined && expectedVersion !== state.version) {
    throw new OfficeError(409, '変更内容が更新されました。もう一度確認してください');
  }
  await run(tree.top, ['worktree', 'remove', '--force', tree.target]);
  if (tree.branch.startsWith(AGENTS_OFFICE_BRANCH_PREFIX)) {
    await run(tree.top, ['update-ref', '-d', 'refs/heads/' + tree.branch, state.head]);
  }
  return true;
};

export type ReviewChangesOptions = Readonly<{
  /** Whether an active request uses the worktree. */
  inUse?: boolean;
  /** Delete the worktree right after a safe merge. */
  autoDelete?: boolean;
  /** Override whether to pre-check conflicts with `git merge-tree --write-tree` (git >= 2.38). */
  useMergeTreeCheck?: boolean;
}>;

export const reviewChanges = async (
  tree: TaskWorktree,
  command?: ChangeAction,
  options?: ReviewChangesOptions,
): Promise<ChangeSummary> => {
  const { top, target, branch, original, base, resolved } = tree;
  const summary: ChangeSummary = {
    branch,
    original,
    files: [],
    additions: 0,
    deletions: 0,
    version: '',
  };
  if (resolved) {
    if (resolved === 'merge') {
      if (!existsSync(target)) {
        if (command && command.action !== 'cleanup') throw new OfficeError(409, '操作済みです');
        return { ...summary, resolved, canCleanup: false, worktreeDeleted: true };
      }
      if (command) {
        if (command.action !== 'cleanup') throw new OfficeError(409, '操作済みです');
        if (command.branch !== branch) {
          throw new OfficeError(409, '変更内容が更新されました。もう一度確認してください');
        }
        await cleanupMergedWorktree(tree, command.version);
        return { ...summary, resolved, canCleanup: false, worktreeDeleted: true };
      }
      if (options?.inUse) {
        return { ...summary, resolved, canCleanup: false, worktreeDeleted: false };
      }
      const cleanup = await inspectMergedCleanupState(tree);
      return {
        ...summary,
        resolved,
        version: cleanup.safe ? cleanup.version : '',
        canCleanup: cleanup.safe,
        worktreeDeleted: false,
      };
    }
    if (command) throw new OfficeError(409, '操作済みです');
    return { ...summary, resolved };
  }
  if (command?.action === 'cleanup') {
    throw new OfficeError(409, 'マージ済みの worktree だけ削除できます');
  }
  const git = (...args: string[]) => run(target, args);
  const source = (...args: string[]) => run(top, args);
  if (
    (await git('branch', '--show-current')) !== branch ||
    (await realpath(await git('rev-parse', '--show-toplevel'))) !== (await realpath(target)) ||
    (await git('rev-parse', '--path-format=absolute', '--git-common-dir')) !==
      (await source('rev-parse', '--path-format=absolute', '--git-common-dir'))
  )
    throw new OfficeError(409, '作業ツリーが変更されています');
  const head = await git('rev-parse', 'HEAD');
  const hash = await snapshotWorktree(target);
  summary.version = [head, hash, await git('write-tree')].join(':');
  const stats = await git('diff', '--numstat', '-z', '--no-renames', base, hash, '--');
  for (const row of stats.split('\0')) {
    if (!row) continue;
    const [added, deleted, ...name] = row.split('\t');
    summary.files.push(name.join('\t'));
    summary.additions += Number(added) || 0;
    summary.deletions += Number(deleted) || 0;
  }
  if (!command) return summary;
  if (command.version !== summary.version || command.branch !== branch)
    throw new OfficeError(409, '変更内容が更新されました。もう一度確認してください');
  if (command.action === 'open') {
    const file = command.file;
    if (!file || !summary.files.includes(file)) throw new OfficeError(400, '対象外のファイルです');
    const path = await realpath(join(target, file)).catch(() => null);
    if (!path || !path.startsWith((await realpath(target)) + sep) || !(await stat(path)).isFile())
      throw new OfficeError(409, '削除済みか作業ツリー外のファイルです');
    await openText(path);
  } else if (command.action === 'diff') {
    const patch = await git('diff', '--no-ext-diff', '--no-textconv', base, hash, '--');
    const dir = await mkdtemp(join(tmpdir(), 'office-diff-'));
    const path = join(dir, 'changes.diff');
    await writeFile(path, patch + '\n', { mode: 0o600 });
    try {
      await openText(path);
    } finally {
      setTimeout(() => void rm(dir, { recursive: true, force: true }), 3600000).unref();
    }
  } else if (command.action === 'discard') {
    await source('worktree', 'remove', '--force', target);
    await source('update-ref', '-d', 'refs/heads/' + branch, head);
    summary.resolved = 'discard';
  } else if (command.action === 'merge') {
    if (
      !original ||
      (await source('branch', '--show-current')) !== original ||
      (await source('status', '--porcelain'))
    )
      throw new OfficeError(409, '元のブランチに戻り、未コミットの変更を片付けてください');
    await git('merge-base', '--is-ancestor', base, head);
    // A previous uncommitted snapshot may already be in the original branch.
    const previous = tree.mergedCommit;
    const parents = previous && previous !== head ? ['-p', previous] : [];
    const commit =
      !parents.length && hash === (await git('rev-parse', 'HEAD^{tree}'))
        ? head
        : await git('commit-tree', hash, '-p', head, ...parents, '-m', 'Apply ' + branch);
    const canUseMergeTree = options?.useMergeTreeCheck ?? (await detectGitVersion()).supported;
    if (canUseMergeTree) {
      // Check conflicts before touching the original working directory (git >= 2.38).
      const check = await gitAsync(['-C', top, 'merge-tree', '--write-tree', 'HEAD', commit]);
      if (!check.success)
        throw new OfficeError(
          409,
          check.stderr || '変更が競合しています。元のブランチは変更していません',
        );
      await source('merge', '--no-edit', '--no-overwrite-ignore', commit);
    } else {
      // Fallback for git < 2.38 (e.g. git 2.31): abort immediately on conflict to keep `top` clean.
      // A merge already in progress is not ours to touch: it can leave a clean
      // `status --porcelain` (e.g. a --no-commit merge whose tree equals HEAD),
      // so aborting it would destroy the user's in-progress merge.
      if (await hasMergeHead(top))
        throw new OfficeError(409, '元のブランチに戻り、未コミットの変更を片付けてください');
      const merged = await gitAsync([
        '-C',
        top,
        'merge',
        '--no-edit',
        '--no-overwrite-ignore',
        commit,
      ]);
      if (!merged.success) {
        // Only abort a merge this invocation started; a failure that left no
        // MERGE_HEAD needs no abort, and a failed abort must not be reported
        // as if the original branch were unchanged.
        if (await hasMergeHead(top)) {
          const abort = await gitAsync(['-C', top, 'merge', '--abort']);
          if (!abort.success)
            throw new OfficeError(
              409,
              '競合したマージを中止できませんでした。元のブランチのマージ状態を手動で確認してください',
            );
        }
        throw new OfficeError(
          409,
          merged.stderr || '変更が競合しています。元のブランチは変更していません',
        );
      }
    }
    tree.mergedCommit = commit;
    summary.resolved = 'merge';
    summary.worktreeDeleted = false;
    if (options?.inUse) {
      summary.canCleanup = false;
    } else {
      const cleanup = await inspectMergedCleanupState(tree);
      summary.canCleanup = cleanup.safe;
      if (cleanup.safe) summary.version = cleanup.version;
      if (options?.autoDelete && cleanup.safe) {
        try {
          await cleanupMergedWorktree(tree, cleanup.version);
          summary.canCleanup = false;
          summary.worktreeDeleted = true;
        } catch {
          // The merge already landed; keep canCleanup so the person can delete in one click.
        }
      }
    }
  }
  return summary;
};
