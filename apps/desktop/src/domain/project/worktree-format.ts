import type { ProjectWorktree, Task } from '@agents-office-app/domain';

const LEGACY_WORKTREE_MARKER = '/.agents-office/worktrees/';

/** Formats commit divergence from the original branch for display. */
export const formatAheadBehind = (
  original: string,
  ahead: number | null,
  behind: number | null,
): string => {
  if (!original || ahead === null || behind === null) return '元ブランチと比較できません';
  if (ahead === 0 && behind === 0) return `${original} と差分なし`;
  return `${original} 比: +${ahead} / -${behind}`;
};

/** Local date and time a worktree was made or last touched. */
export const formatWorktreeTime = (iso: string | null | undefined): string => {
  const date = new Date(iso ?? '');
  if (Number.isNaN(date.getTime()) || date.getTime() === 0) return '不明';
  return date.toLocaleString('ja-JP', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
};

/** Returns the primary worktree path linked to a task, or null when it has none. */
export const taskWorktreeTarget = (task: Task): string | null => {
  if (!task.projectId) return null;
  if (task.worktreeTargets && task.worktreeTargets.length > 0) {
    return task.worktreeTargets[0] ?? null;
  }
  if (task.workspacePath.includes(LEGACY_WORKTREE_MARKER)) {
    return task.workspacePath;
  }
  return null;
};

/**
 * Merged worktrees untouched for at least `olderThanDays` days that the bulk cleanup may delete:
 * the same criteria the server re-checks before removing each one (#146).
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

/** Default PR title for a worktree, using its latest linked task title when present. */
export const defaultWorktreePrTitle = (worktree: ProjectWorktree): string =>
  worktree.tasks[0]?.title || worktree.branch;

/** Names the ignored entries a deletion would lose, with the count when there are many. */
export const describeIgnored = (ignored: readonly string[]): string => {
  const names = ignored.slice(0, 3).join('、');
  return `Git の管理対象外のファイル（${names}${ignored.length > 3 ? ` ほか ${ignored.length - 3} 件` : ''}）`;
};

/**
 * What deleting a worktree would also throw away, or null when nothing would be lost. Deleting
 * removes the worktree with `--force` and its branch with `-D`, so uncommitted changes and commits
 * not on the original branch are gone for good (#100).
 */
export const worktreeDeleteLoss = (
  worktree: Pick<ProjectWorktree, 'dirty' | 'ahead' | 'unreachable' | 'ignored'>,
): string | null => {
  const losses = [
    trackedLoss(worktree),
    worktree.ignored?.length ? describeIgnored(worktree.ignored) : null,
  ].filter((loss) => loss !== null);
  return losses.length ? losses.join('と、') : null;
};

const trackedLoss = (
  worktree: Pick<ProjectWorktree, 'dirty' | 'ahead' | 'unreachable'>,
): string | null => {
  // #133, #150: without an original branch to compare with, rely on `unreachable` (commits that
  // exist only on this branch). Only warn when unreachable commits exist or cannot be determined.
  if (worktree.ahead === null) {
    if (worktree.unreachable === 0) {
      return worktree.dirty ? '未コミットの変更' : null;
    }
    const commits =
      worktree.unreachable != null && worktree.unreachable > 0
        ? `このブランチだけの ${worktree.unreachable} コミット`
        : '元ブランチと比較できないコミット';
    return worktree.dirty ? `未コミットの変更と、${commits}` : commits;
  }
  const unmerged = worktree.ahead > 0 ? worktree.ahead : 0;
  if (worktree.dirty && unmerged) return `未コミットの変更と未マージの ${unmerged} コミット`;
  if (worktree.dirty) return '未コミットの変更';
  if (unmerged) return `未マージの ${unmerged} コミット`;
  return null;
};
