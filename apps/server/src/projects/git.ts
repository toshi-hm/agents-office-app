import { existsSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, relative } from 'node:path';
import type { ProjectDirectory } from '@agents-office-app/domain';
import { OfficeError } from '../db/error.ts';

const WORKTREE_ROOT = join(homedir(), '.agents-office', 'worktrees');

const git = (cwd: string, ...args: string[]): string | null => {
  const result = Bun.spawnSync(['git', '-C', cwd, ...args], { stdout: 'pipe', stderr: 'pipe' });
  return result.success ? result.stdout.toString().trim() : null;
};

/** Checks that a folder exists and finds out whether it is a git repository on GitHub. */
export const inspectDirectory = (path: string): ProjectDirectory => {
  if (!path.startsWith('/') || !existsSync(path) || !statSync(path).isDirectory())
    throw new OfficeError(400, 'フォルダが見つかりません: ' + path);
  const top = git(path, 'rev-parse', '--show-toplevel');
  const remotes = top === null ? '' : (git(path, 'remote', '-v') ?? '');
  return { path, git: top !== null, github: /github\.com[:/]/.test(remotes) };
};

/**
 * Makes one worktree per repository holding the given folders, each on a new branch from its
 * current commit, and returns the same folders inside them. If anything fails, what was made is
 * removed again; `undo` does the same later. Nothing is removed otherwise: the branch holds the work.
 */
export const checkoutWorktrees = (paths: readonly string[], root = WORKTREE_ROOT) => {
  const label = crypto.randomUUID().slice(0, 8);
  const made = new Map<string, { target: string; branch: string }>();
  const undo = () => {
    for (const [top, { target, branch }] of made) {
      Bun.spawnSync(['git', '-C', top, 'worktree', 'remove', '--force', target]);
      Bun.spawnSync(['git', '-C', top, 'branch', '-D', branch]);
    }
    made.clear();
  };
  const checkout = (path: string) => {
    // git reports the repository with links resolved, so the folder must be resolved too.
    const real = realpathSync(path);
    const found = git(real, 'rev-parse', '--show-toplevel');
    if (found === null) throw new OfficeError(400, 'git リポジトリではありません: ' + path);
    const top = realpathSync(found);
    let entry = made.get(top);
    if (!entry) {
      const name = basename(top) + '-' + label + (made.size ? '-' + (made.size + 1) : '');
      const target = join(root, name);
      // Folder names may hold characters a branch name cannot.
      const branch = 'agents-office/' + name.replace(/[^A-Za-z0-9_-]+/g, '-');
      const result = Bun.spawnSync(
        ['git', '-C', top, 'worktree', 'add', '-b', branch, target, 'HEAD'],
        { stdout: 'pipe', stderr: 'pipe' },
      );
      if (!result.success)
        throw new OfficeError(
          409,
          'worktree を作れませんでした（' + path + '）: ' + result.stderr.toString().trim(),
        );
      entry = { target, branch };
      made.set(top, entry);
    }
    const inner = join(entry.target, relative(top, real));
    // A link committed in place of the folder could lead out of the worktree.
    const resolved = existsSync(inner) ? realpathSync(inner) : '';
    const within = relative(realpathSync(entry.target), resolved);
    if (!resolved || within.startsWith('..') || !statSync(resolved).isDirectory())
      throw new OfficeError(
        409,
        'worktree に ' + path + ' がありません。中身がまだコミットされていない可能性があります',
      );
    return resolved;
  };
  try {
    return { directories: paths.map(checkout), undo };
  } catch (error) {
    undo();
    throw error;
  }
};
