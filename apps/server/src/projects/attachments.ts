import { existsSync, realpathSync } from 'node:fs';
import { join, relative } from 'node:path';
import { mapAttachmentPaths } from '@agents-office-app/domain';
import { gitAsync, type TaskWorktree } from './git.ts';

const resolve = (path: string) => {
  try {
    return existsSync(path) ? realpathSync(path) : path;
  } catch {
    return path;
  }
};

/**
 * Attached files are picked in the project's own checkout, but a request with worktrees works in
 * those. Clean attached files use the worktree (#101); changed or missing files keep their original
 * paths so the agent reads the attached content rather than an old checkout (#142).
 */
export const attachmentsInWorktrees = async (
  prompt: string,
  worktrees: readonly Pick<TaskWorktree, 'top' | 'target'>[],
): Promise<string> => {
  if (worktrees.length === 0) return prompt;
  // The deepest repository first: a nested repository has its own worktree.
  const trees = [...worktrees].sort((a, b) => b.top.length - a.top.length);
  const paths = new Map<string, string>();
  mapAttachmentPaths(prompt, (path) => {
    paths.set(path, path);
    return path;
  });
  for (const path of paths.keys()) {
    const real = resolve(path);
    const tree = trees.find(({ top }) => real === top || real.startsWith(`${top}/`));
    if (!tree) continue;
    const file = relative(tree.top, real);
    const target = join(tree.target, file);
    if (!existsSync(real) || !existsSync(target)) continue;
    try {
      const status = await gitAsync(
        [
          '--literal-pathspecs',
          '-C',
          tree.top,
          'status',
          '--porcelain',
          '--untracked-files=all',
          '--ignored',
          '--',
          file || '.',
        ],
        15_000,
      );
      if (status.success && !status.stdout.trim()) paths.set(path, target);
    } catch {
      // If git cannot inspect the file, retain the original attachment.
    }
  }
  return mapAttachmentPaths(prompt, (path) => paths.get(path) ?? path);
};
