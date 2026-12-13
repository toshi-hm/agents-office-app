import type { ProjectDirectory } from '@agents-office-app/domain';

/** One line per folder: its path and what a request will do with it. */
export const describeDirectory = (directory: ProjectDirectory, useWorktree: boolean): string => {
  const kind = directory.github ? 'GitHub' : directory.git ? 'Git' : '';
  const worktree = useWorktree && directory.git ? '・依頼ごとに worktree' : '';
  return kind ? `${directory.path}（${kind}${worktree}）` : directory.path;
};
