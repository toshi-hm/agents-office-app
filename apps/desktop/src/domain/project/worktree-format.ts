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

/** Default PR title for a worktree, using its latest linked task title when present. */
export const defaultWorktreePrTitle = (worktree: ProjectWorktree): string =>
  worktree.tasks[0]?.title || worktree.branch;
