import { existsSync, realpathSync } from 'node:fs';
import { join, relative } from 'node:path';
import { mapAttachmentPaths } from '@agents-office-app/domain';
import type { TaskWorktree } from './git.ts';

const resolve = (path: string) => {
  try {
    return existsSync(path) ? realpathSync(path) : path;
  } catch {
    return path;
  }
};

/**
 * Attached files are picked in the project's own checkout, but a request with worktrees works in
 * those. Each attached path inside a repository is pointed at the same file in its worktree, so
 * that the agent neither edits the original checkout nor is refused it (#101).
 */
export const attachmentsInWorktrees = (
  prompt: string,
  worktrees: readonly Pick<TaskWorktree, 'top' | 'target'>[],
): string => {
  if (worktrees.length === 0) return prompt;
  // The deepest repository first: a nested repository has its own worktree.
  const trees = [...worktrees].sort((a, b) => b.top.length - a.top.length);
  return mapAttachmentPaths(prompt, (path) => {
    const real = resolve(path);
    const tree = trees.find(({ top }) => real === top || real.startsWith(`${top}/`));
    return tree ? join(tree.target, relative(tree.top, real)) : path;
  });
};
