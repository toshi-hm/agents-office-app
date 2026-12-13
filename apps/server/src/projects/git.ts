import { existsSync, statSync } from 'node:fs';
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
 * Makes a worktree of the repository holding `path` on a new branch from its current commit and
 * returns the same folder inside it. Nothing is removed afterwards: the branch holds the work.
 */
export const createWorktree = (path: string, label: string, root = WORKTREE_ROOT): string => {
  const top = git(path, 'rev-parse', '--show-toplevel');
  if (top === null) throw new OfficeError(400, 'git リポジトリではありません: ' + path);
  const name = basename(top) + '-' + label;
  const target = join(root, name);
  const branch = 'agents-office/' + name;
  const result = Bun.spawnSync(
    ['git', '-C', top, 'worktree', 'add', '-b', branch, target, 'HEAD'],
    {
      stdout: 'pipe',
      stderr: 'pipe',
    },
  );
  if (!result.success)
    throw new OfficeError(
      409,
      'worktree を作れませんでした（' + path + '）: ' + result.stderr.toString().trim(),
    );
  return join(target, relative(top, path));
};
