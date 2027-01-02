import { existsSync, realpathSync, statSync } from 'node:fs';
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
 * Whether the worktree has, or had before its agent worked on it, the file as the original branch
 * has it now. A newer version committed there since then is not in the worktree.
 */
const isKnownVersion = async (
  { top, target, base, mergedCommit }: AttachmentWorktree,
  file: string,
): Promise<boolean> => {
  const blob = async (cwd: string, commit: string) => {
    const result = await gitAsync(
      ['-C', cwd, 'rev-parse', '-q', '--verify', `${commit}:${file}`],
      15_000,
    );
    return result.success ? result.stdout.trim() : null;
  };
  const current = await blob(top, 'HEAD');
  // Not found under this name although Git reported it clean: keep using the worktree.
  if (!current) return true;
  for (const commit of [base, mergedCommit, 'HEAD']) {
    if (commit && (await blob(target, commit)) === current) return true;
  }
  return false;
};

type AttachmentWorktree = Pick<TaskWorktree, 'top' | 'target' | 'base' | 'mergedCommit'>;

/**
 * Attached files are picked in the project's own checkout, but a request with worktrees works in
 * those. Clean attached files use the worktree (#101); changed or missing files, and files with a newer
 * version committed since the worktree was made, keep their original
 * paths so the agent reads the attached content rather than an old checkout (#142).
 */
export const attachmentsInWorktrees = async (
  prompt: string,
  worktrees: readonly AttachmentWorktree[],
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
      if (!status.success || status.stdout.trim()) continue;
      // A folder names where to work rather than what to read, so it stays in the worktree.
      if (statSync(real).isFile() && !(await isKnownVersion(tree, file))) continue;
      paths.set(path, target);
    } catch {
      // If git cannot inspect the file, retain the original attachment.
    }
  }
  return mapAttachmentPaths(prompt, (path) => paths.get(path) ?? path);
};
