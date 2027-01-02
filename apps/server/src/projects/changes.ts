import { isUtf8 } from 'node:buffer';
import { existsSync } from 'node:fs';
import { copyFile, mkdtemp, realpath, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import type { ChangeAction, ChangeSummary } from '@agents-office-app/domain';
import { OfficeError } from '../db/error.ts';
import { byteLength, headBytes } from '../text-bytes.ts';
import { deleteUnattachedBranch, detectGitVersion, gitAsync, type TaskWorktree } from './git.ts';
import {
  hasUnsavedNestedWork,
  listGitlinks,
  listNestedRepositories,
  listUnregisteredRepositories,
} from './nested-repositories.ts';

/** Whether a merge is already in progress in `cwd` (a `MERGE_HEAD` exists). */
const hasMergeHead = async (cwd: string) =>
  (await gitAsync(['-C', cwd, 'rev-parse', '-q', '--verify', 'MERGE_HEAD'])).success;

const AGENTS_OFFICE_BRANCH_PREFIX = 'agents-office/';

const runRaw = async (cwd: string, args: string[], index?: string) => {
  const result = await gitAsync(
    ['-C', cwd, ...args],
    120000,
    index ? { ...process.env, GIT_INDEX_FILE: index } : process.env,
  );
  if (!result.success) throw new OfficeError(409, result.stderr || 'Git の操作に失敗しました');
  return result;
};

const run = async (cwd: string, args: string[], index?: string) =>
  (await runRaw(cwd, args, index)).stdout.replace(/\n$/, '');

/** `git add` stops at a repository without a commit; say which one, and what to do about it. */
const describeAddFailure = async (target: string, error: unknown): Promise<unknown> => {
  for (const repository of await listNestedRepositories(target).catch(() => [])) {
    const head = await gitAsync(['-C', repository, 'rev-parse', '-q', '--verify', 'HEAD']);
    if (!head.success)
      return new OfficeError(
        409,
        `${relative(target, repository)} は、まだコミットのない Git リポジトリのため、変更を確認できません。中の .git を取り除いてから、もう一度開いてください`,
      );
  }
  return error;
};

/**
 * Copies the worktree's index as a file. `write-tree` would lock it, and so fail, or make another
 * git fail, whenever two run at once. Git trusts files older than the index without reading them,
 * so the copy must not look newer than the original.
 */
const copyIndex = async (target: string, copy: string) => {
  const path = await run(target, ['rev-parse', '--path-format=absolute', '--git-path', 'index']);
  const { mtimeMs } = await stat(path);
  await copyFile(path, copy);
  const seconds = Math.floor(mtimeMs / 1000);
  await utimes(copy, seconds, seconds);
};

/**
 * Build a snapshot without staging anything in the user's index. It starts from what is staged
 * there, not from HEAD: `git rm --cached` and `git add -f` leave no trace in the files themselves.
 */
export const snapshotWorktree = async (target: string) => {
  const dir = await mkdtemp(join(tmpdir(), 'office-index-'));
  try {
    const index = join(dir, 'index');
    await copyIndex(target, index);
    try {
      await run(target, ['add', '-A'], index);
    } catch (error) {
      throw await describeAddFailure(target, error);
    }
    return await run(target, ['write-tree'], index);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
};

const openText = async (path: string) => {
  const child = Bun.spawn(['open', '-t', path], {
    env: process.env,
    stderr: 'pipe',
    timeout: 15000,
  });
  const [code, message] = await Promise.all([child.exited, new Response(child.stderr).text()]);
  if (code !== 0) throw new OfficeError(409, message || 'エディタを開けませんでした');
};

type MergedCleanupState =
  | Readonly<{ safe: true; head: string; version: string; ignored: string[] }>
  | Readonly<{ safe: false }>;

/**
 * Ignored untracked entries, with a wholly ignored folder as one entry (`node_modules/`).
 * `snapshotWorktree` stages with `git add -A`, which respects `.gitignore`, so ignored files would
 * otherwise pass the tree-hash check and be destroyed by `worktree remove --force`. Throws when
 * git cannot tell, which callers treat as unsafe.
 */
export const listIgnoredEntries = async (target: string): Promise<string[]> => {
  const result = await gitAsync([
    '-C',
    target,
    'ls-files',
    '--others',
    '--ignored',
    '--exclude-standard',
    '--directory',
    '--no-empty-directory',
    '-z',
  ]);
  if (!result.success) throw new OfficeError(409, result.stderr || 'Git の操作に失敗しました');
  return result.stdout.split('\0').filter(Boolean);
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
 * Whether the original branch no longer holds the recorded merge, e.g. after `git reset --hard`.
 * The agent's work is then only in the worktree, so it counts as unmerged again (#273). A rebase
 * rewrites the commit but keeps its changes, so what the branch holds is checked too (git >= 2.38;
 * older versions err on the side of asking).
 */
export const isMergeUndone = async ({
  target,
  original,
  mergedCommit,
}: Pick<TaskWorktree, 'target' | 'original' | 'mergedCommit'>): Promise<boolean> => {
  if (!mergedCommit || !original || !existsSync(target)) return false;
  const git = (...args: string[]) => gitAsync(['-C', target, ...args]);
  const branch = `refs/heads/${original}`;
  const branchTree = await git('rev-parse', '-q', '--verify', `${branch}^{tree}`);
  if (!branchTree.success) return false;
  if ((await git('merge-base', '--is-ancestor', mergedCommit, branch)).success) return false;
  const merged = await git('merge-tree', '--write-tree', branch, mergedCommit);
  return !merged.success || merged.stdout.trim() !== branchTree.stdout.trim();
};

/** The part of a version that changes when the ignored entries do; none without any. */
const ignoredVersion = (ignored: readonly string[]): string[] =>
  ignored.length ? [Bun.hash(ignored.join('\0')).toString(16)] : [];

/**
 * Verifies that a merged worktree still matches its recorded `mergedCommit` tree, has zero
 * unmerged commits ahead of `original`, contains no staged index changes, and points to the
 * expected repo/branch (#144, #146). Ignored entries are returned, and are part of `version`, so
 * deleting is lossless only when there are none or the person agreed to lose exactly those.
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
    const [mergedTreeRes, aheadRes, head, hash, indexTree, ignored, staged] = await Promise.all([
      gitAsync(['-C', target, 'rev-parse', `${mergedCommit}^{tree}`]),
      gitAsync(['-C', target, 'rev-list', '--count', `refs/heads/${original}..HEAD`]),
      git('rev-parse', 'HEAD'),
      snapshotWorktree(target),
      git('write-tree'),
      listIgnoredEntries(target),
      hasUnmergedStagedChanges(target, mergedCommit),
    ]);
    // A staged-only change not in the merge is invisible to the snapshot hash above but
    // would be destroyed by `worktree remove --force`.
    if (staged) return { safe: false };
    if (!mergedTreeRes.success || hash !== mergedTreeRes.stdout.trim()) {
      return { safe: false };
    }
    if (!aheadRes.success || (await isMergeUndone(tree))) return { safe: false };
    const ahead = Number.parseInt(aheadRes.stdout.trim(), 10);
    if (!Number.isFinite(ahead) || ahead !== 0) return { safe: false };
    // Trees hold only a pointer to a nested repository, so its own work needs its own check (#249).
    if (await hasUnsavedNestedWork(target)) return { safe: false };
    const version = [head, hash, indexTree];
    version.push(...ignoredVersion(ignored));
    return { safe: true, head, version: version.join(':'), ignored };
  } catch {
    return { safe: false };
  }
};

/** What the change card needs to offer deletion, asking first about ignored entries. */
const cleanupSummary = (
  state: MergedCleanupState,
): Pick<ChangeSummary, 'version' | 'canCleanup' | 'ignored'> =>
  state.safe
    ? {
        version: state.version,
        canCleanup: state.ignored.length === 0,
        ...(state.ignored.length ? { ignored: state.ignored } : {}),
      }
    : { version: '', canCleanup: false };

/**
 * Removes a merged worktree and its dedicated `agents-office/*` branch only after verifying it
 * matches the merged commit with zero unmerged commits. Returns `true` when deleted.
 */
export const cleanupMergedWorktree = async (
  tree: TaskWorktree,
  expectedVersion?: string,
  discardIgnored = false,
): Promise<boolean> => {
  if (!existsSync(tree.target)) return true;
  // When Git sees a clean tree, let its normal remove operation guard late changes too.
  const status = await run(tree.target, ['status', '--porcelain', '--untracked-files=normal']);
  const state = await inspectMergedCleanupState(tree);
  if (!state.safe) {
    throw new OfficeError(409, '作業ツリーに未マージの変更があるため削除できません');
  }
  if (expectedVersion !== undefined && expectedVersion !== state.version) {
    throw new OfficeError(409, '変更内容が更新されました。もう一度確認してください');
  }
  if (state.ignored.length && !discardIgnored) {
    throw new OfficeError(409, 'Git の管理対象外のファイルが残っているため削除できません');
  }
  // Even Git's normal remove deletes ignored files. Inspect them again immediately before remove.
  const ignored = await listIgnoredEntries(tree.target);
  if (expectedVersion !== undefined && ignored.join('\0') !== state.ignored.join('\0')) {
    throw new OfficeError(409, '変更内容が更新されました。もう一度確認してください');
  }
  if (ignored.length && !discardIgnored) {
    throw new OfficeError(409, 'Git の管理対象外のファイルが残っているため削除できません');
  }
  // Git never removes a worktree holding a checked-out submodule without --force (#250).
  const nested = await listNestedRepositories(tree.target);
  await run(tree.top, [
    'worktree',
    'remove',
    ...(status || ignored.length || nested.length ? ['--force'] : []),
    tree.target,
  ]);
  if (tree.branch.startsWith(AGENTS_OFFICE_BRANCH_PREFIX)) {
    await deleteUnattachedBranch(tree.top, tree.branch, state.head);
  }
  return true;
};

/**
 * A follow-up reopens a merged worktree. When it ends without a change the tree is still merged, so
 * it is reported, reviewed and cleaned up as such (#220).
 */
export const isStillMerged = async (tree: TaskWorktree): Promise<boolean> =>
  !tree.resolved && Boolean(tree.mergedCommit) && (await inspectMergedCleanupState(tree)).safe;

export type ReviewChangesOptions = Readonly<{
  /** Whether an active request uses the worktree. */
  inUse?: boolean;
  /** Delete the worktree right after a safe merge. */
  autoDelete?: boolean;
  /** Override whether to pre-check conflicts with `git merge-tree --write-tree` (git >= 2.38). */
  useMergeTreeCheck?: boolean;
}>;

/**
 * Where the changes to review begin. Once the agent has merged a newer original branch into its
 * own, what came from there is not the agent's work.
 */
const reviewBase = async (
  { target, original, base, mergedCommit }: TaskWorktree,
  head: string,
  tree: string,
) => {
  // Changes up to the last merge are already in the original branch.
  const reviewed = mergedCommit ?? base;
  if (!original) return reviewed;
  const shared = await gitAsync(['-C', target, 'merge-base', `refs/heads/${original}`, head]);
  const newer = shared.stdout.trim();
  if (!shared.success || !newer) return reviewed;
  // With every commit in the original branch and nothing on top, what was done stays listed.
  if (newer === head && tree === (await run(target, ['rev-parse', 'HEAD^{tree}']))) return reviewed;
  const follows = await gitAsync(['-C', target, 'merge-base', '--is-ancestor', reviewed, newer]);
  return follows.success ? newer : reviewed;
};

export const reviewChanges = async (
  tree: TaskWorktree,
  command?: ChangeAction,
  options?: ReviewChangesOptions,
): Promise<ChangeSummary> => {
  const { top, target, branch, original, base } = tree;
  if (tree.resolved !== 'discard' && (await isMergeUndone(tree))) {
    delete tree.resolved;
    delete tree.mergedCommit;
  }
  const resolved =
    tree.resolved ?? (!options?.inUse && (await isStillMerged(tree)) ? 'merge' : undefined);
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
        await cleanupMergedWorktree(tree, command.version, command.discardIgnored);
        return { ...summary, resolved, canCleanup: false, worktreeDeleted: true };
      }
      if (options?.inUse) {
        return { ...summary, resolved, canCleanup: false, worktreeDeleted: false };
      }
      const cleanup = await inspectMergedCleanupState(tree);
      return { ...summary, resolved, ...cleanupSummary(cleanup), worktreeDeleted: false };
    }
    if (command) throw new OfficeError(409, '操作済みです');
    return { ...summary, resolved };
  }
  if (command?.action === 'cleanup') {
    throw new OfficeError(409, 'マージ済みの worktree だけ削除できます');
  }
  const git = (...args: string[]) => run(target, args);
  const source = (...args: string[]) => run(top, args);
  const current = await git('branch', '--show-current');
  if (current !== branch)
    throw new OfficeError(
      409,
      `作業ツリーが ${current ? `ブランチ ${current}` : '特定のコミット'} に切り替わっているため、変更を確認できません。${branch} に戻してから、もう一度開いてください`,
    );
  if (
    (await realpath(await git('rev-parse', '--show-toplevel'))) !== (await realpath(target)) ||
    (await git('rev-parse', '--path-format=absolute', '--git-common-dir')) !==
      (await source('rev-parse', '--path-format=absolute', '--git-common-dir'))
  )
    throw new OfficeError(409, '作業ツリーが変更されています');
  const head = await git('rev-parse', 'HEAD');
  const hash = await snapshotWorktree(target);
  const reviewed = await reviewBase(tree, head, hash);
  // Discarding deletes these too, though no diff shows them, so the person has to agree to it.
  const ignored = await listIgnoredEntries(target);
  if (ignored.length) summary.ignored = ignored;
  summary.version = [head, hash, await git('write-tree'), ...ignoredVersion(ignored)].join(':');
  const stats = await git('diff', '--numstat', '-z', '--no-renames', reviewed, hash, '--');
  const binaryFiles = new Set<string>();
  for (const row of stats.split('\0')) {
    if (!row) continue;
    const [added, deleted, ...name] = row.split('\t');
    summary.files.push(name.join('\t'));
    if (added === '-' || deleted === '-') binaryFiles.add(name.join('\t'));
    summary.additions += Number(added) || 0;
    summary.deletions += Number(deleted) || 0;
  }
  if (!command) return summary;
  if (command.version !== summary.version || command.branch !== branch)
    throw new OfficeError(409, '変更内容が更新されました。もう一度確認してください');
  if (command.action === 'preview') {
    const preview: NonNullable<ChangeSummary['preview']> = { files: [], truncated: false };
    let remaining = 256 * 1024;
    const gitlinks = new Set([
      ...(await listGitlinks(target, reviewed)),
      ...(await listGitlinks(target, hash)),
    ]);
    // shortcut: git output is read whole before it is cut, so a text file of several hundred MB
    // uses a lot of memory; stop git at the limit if such files are ever tracked.
    for (const file of summary.files.slice(0, 100)) {
      const binary = binaryFiles.has(file);
      if (binary || remaining <= 0) {
        preview.files.push({ file, patch: '', binary, truncated: !binary, undecodable: false });
        preview.truncated ||= !binary;
        continue;
      }
      const { stdout, bytes } = await runRaw(target, [
        // Keep names as git stores them: macOS would turn an NFD argument into NFC.
        '-c',
        'core.precomposeunicode=false',
        '-c',
        'core.quotePath=false',
        'diff',
        '--no-ext-diff',
        '--no-textconv',
        '--no-color',
        '--no-renames',
        reviewed,
        hash,
        '--',
        `:(top,literal)${file}`,
        // A file replaced by a folder of the same name must not include the folder's files.
        // A nested repository matches that too, so it would lose its own patch.
        ...(gitlinks.has(file) ? [] : [`:(top,exclude,literal)${file}/`]),
      ]);
      const patch = stdout.replace(/\n$/, '');
      const text = headBytes(patch, Math.min(remaining, 32 * 1024));
      const truncated = text !== patch;
      preview.files.push({ file, patch: text, binary, truncated, undecodable: !isUtf8(bytes) });
      preview.truncated ||= truncated;
      remaining -= byteLength(text);
    }
    preview.truncated ||= preview.files.length < summary.files.length;
    summary.preview = preview;
  } else if (command.action === 'open') {
    const file = command.file;
    if (!file || !summary.files.includes(file)) throw new OfficeError(400, '対象外のファイルです');
    const path = await realpath(join(target, file)).catch(() => null);
    if (!path || !path.startsWith((await realpath(target)) + sep) || !(await stat(path)).isFile())
      throw new OfficeError(409, '削除済みか作業ツリー外のファイルです');
    await openText(path);
  } else if (command.action === 'diff') {
    // Written as bytes, so the editor can still read files that are not UTF-8.
    const { bytes } = await runRaw(target, [
      'diff',
      '--no-ext-diff',
      '--no-textconv',
      reviewed,
      hash,
      '--',
    ]);
    const dir = await mkdtemp(join(tmpdir(), 'office-diff-'));
    const path = join(dir, 'changes.diff');
    await writeFile(path, bytes, { mode: 0o600 });
    try {
      await openText(path);
    } finally {
      setTimeout(() => void rm(dir, { recursive: true, force: true }), 3600000).unref();
    }
  } else if (command.action === 'discard') {
    if (ignored.length && !command.discardIgnored)
      throw new OfficeError(409, 'Git の管理対象外のファイルが残っているため破棄できません');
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
    const [unregistered] = await listUnregisteredRepositories(target, hash, reviewed);
    if (unregistered)
      throw new OfficeError(
        409,
        `${unregistered} は別の Git リポジトリのため、中身をマージできません。中の .git を取り除くか、サブモジュールとして登録してから、もう一度マージしてください`,
      );
    // A previous uncommitted snapshot may already be in the original branch.
    const previous = tree.mergedCommit;
    const parents = previous && previous !== head ? ['-p', previous] : [];
    const commit =
      !parents.length && hash === (await git('rev-parse', 'HEAD^{tree}'))
        ? head
        : await git('commit-tree', hash, '-p', head, ...parents, '-m', 'Apply ' + branch);
    // A merge already in progress is not ours to touch: it can leave a clean
    // `status --porcelain` (e.g. a --no-commit merge whose tree equals HEAD),
    // so aborting it would destroy the user's in-progress merge.
    if (await hasMergeHead(top))
      throw new OfficeError(409, '元のブランチに戻り、未コミットの変更を片付けてください');
    if (options?.useMergeTreeCheck ?? (await detectGitVersion()).supported) {
      // Check conflicts before touching the original working directory (git >= 2.38).
      const check = await gitAsync(['-C', top, 'merge-tree', '--write-tree', 'HEAD', commit]);
      if (!check.success)
        throw new OfficeError(
          409,
          check.stderr || '変更が競合しています。元のブランチは変更していません',
        );
    }
    const merged = await gitAsync([
      '-C',
      top,
      'merge',
      // The person's own merge settings could refuse the merge or leave it uncommitted (#276).
      '--ff',
      '--commit',
      '--no-squash',
      '--no-edit',
      '--no-overwrite-ignore',
      commit,
    ]);
    if (!merged.success) {
      // A conflict (git < 2.38, unchecked above), a rejecting hook or a failed signature leaves the
      // merge half done. Only abort when there is one, and do not report a failed abort as if the
      // original branch were unchanged.
      if (await hasMergeHead(top)) {
        const abort = await gitAsync(['-C', top, 'merge', '--abort']);
        if (!abort.success)
          throw new OfficeError(
            409,
            'マージを中止できませんでした。元のブランチのマージ状態を手動で確認してください',
          );
      }
      throw new OfficeError(
        409,
        merged.stderr || '変更が競合しています。元のブランチは変更していません',
      );
    }
    tree.mergedCommit = commit;
    summary.resolved = 'merge';
    summary.worktreeDeleted = false;
    // Listed for discarding; only what blocks the cleanup below may offer to delete them now.
    delete summary.ignored;
    if (options?.inUse) {
      summary.canCleanup = false;
    } else {
      const cleanup = await inspectMergedCleanupState(tree);
      const { version, ...cleanupState } = cleanupSummary(cleanup);
      Object.assign(summary, cleanupState, version ? { version } : {});
      if (options?.autoDelete && cleanup.safe && cleanupState.canCleanup) {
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
