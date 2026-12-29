import { existsSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, isAbsolute, join, relative, sep } from 'node:path';
import {
  evaluateGitVersion,
  type GitVersionStatus,
  type ProjectDirectory,
} from '@agents-office-app/domain';
import { OfficeError } from '../db/error.ts';

export type TaskWorktree = {
  top: string;
  target: string;
  branch: string;
  original: string;
  base: string;
  mergedCommit?: string;
  resolved?: 'merge' | 'discard';
};

export const WORKTREE_ROOT = join(homedir(), '.agents-office', 'worktrees');

/** True when `path` points inside `root` (or equals `root`). */
export const isInsideDirectory = (root: string, path: string): boolean => {
  const rel = relative(root, path);
  return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel);
};

export const isInsideWorktreeRoot = (path: string, root = WORKTREE_ROOT): boolean =>
  isInsideDirectory(root, path);

/** How long looking at a folder may take; a stuck network volume must not hold up a save. */
const INSPECT_TIMEOUT = 15_000;

/** Output of git in `cwd`, or null when it fails. Never blocks the server while git runs (#74). */
const git = async (cwd: string, ...args: string[]): Promise<string | null> => {
  const result = await gitAsync(['-C', cwd, ...args], INSPECT_TIMEOUT);
  return result.success ? result.stdout.trim() : null;
};

/** Checks that a folder exists and finds out whether it is a git repository on GitHub. */
export const inspectDirectory = async (path: string): Promise<ProjectDirectory> => {
  if (!path.startsWith('/') || !existsSync(path) || !statSync(path).isDirectory())
    throw new OfficeError(400, 'フォルダが見つかりません: ' + path);
  const top = await git(path, 'rev-parse', '--show-toplevel');
  const remotes = top === null ? '' : ((await git(path, 'remote', '-v')) ?? '');
  return { path, git: top !== null, github: /github\.com[:/]/.test(remotes) };
};

/**
 * Makes one worktree per repository holding the given folders, each on a new branch from its
 * current commit, and returns the same folders inside them. If anything fails, what was made is
 * removed again; `undo` does the same later. Nothing is removed otherwise: the branch holds the work.
 */
/** Runs git without holding up the server; a checkout that hangs (a hook, LFS) is stopped. */
export const gitAsync = async (args: readonly string[], timeout = 120_000, env = process.env) => {
  const child = Bun.spawn(['git', ...args], { env, stdout: 'pipe', stderr: 'pipe', timeout });
  const [code, bytes, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).bytes(),
    new Response(child.stderr).text(),
  ]);
  const stdout = new TextDecoder().decode(bytes);
  return { stdout, bytes, success: code === 0, stderr: stderr.trim() };
};

/** Retire the verified ref only if it has not been checked out elsewhere in the meantime. */
export const deleteUnattachedBranch = async (top: string, branch: string, expectedHead: string) => {
  const ref = `refs/heads/${branch}`;
  const worktrees = await gitAsync(['-C', top, 'worktree', 'list', '--porcelain']);
  if (!worktrees.success) throw new OfficeError(409, 'worktree の使用状況を確認できません');
  if (worktrees.stdout.split(/\r?\n/).includes(`branch ${ref}`)) {
    throw new OfficeError(409, '別の worktree が使用しているためブランチを削除できません');
  }
  // An external process can still race the listing; the expected OID protects an advanced ref.
  const deleted = await gitAsync(['-C', top, 'update-ref', '-d', ref, expectedHead]);
  if (!deleted.success)
    throw new OfficeError(409, deleted.stderr || 'ブランチを削除できませんでした');
};

/** Checks the installed git version via `git --version`. Never throws. */
export const detectGitVersion = async (): Promise<GitVersionStatus> => {
  try {
    const result = await gitAsync(['--version'], 5_000);
    return evaluateGitVersion(result.success ? result.stdout : null);
  } catch {
    return evaluateGitVersion(null);
  }
};

/** True when `path` leads out of `root` (a name such as `..fixtures` stays inside). */
const isOutside = (root: string, path: string) => {
  const rel = relative(root, path);
  return rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel);
};

export const checkoutWorktrees = async (paths: readonly string[], root = WORKTREE_ROOT) => {
  const label = crypto.randomUUID().slice(0, 8);
  const worktrees: TaskWorktree[] = [];
  const made = new Map<string, { target: string; branch: string }>();
  const undo = async () => {
    for (const [top, { target, branch }] of made) {
      await gitAsync(['-C', top, 'worktree', 'remove', '--force', target]);
      await gitAsync(['-C', top, 'branch', '-D', branch]);
    }
    made.clear();
  };
  const checkout = async (path: string) => {
    // git reports the repository with links resolved, so the folder must be resolved too.
    const real = realpathSync(path);
    const found = await gitAsync(['-C', real, 'rev-parse', '--show-toplevel']);
    if (!found.success) throw new OfficeError(400, 'git リポジトリではありません: ' + path);
    const top = realpathSync(found.stdout.trimEnd());
    let entry = made.get(top);
    if (!entry) {
      const name = basename(top) + '-' + label + (made.size ? '-' + (made.size + 1) : '');
      // Folder names may hold characters a branch name cannot.
      entry = {
        target: join(root, name),
        branch: 'agents-office/' + name.replace(/[^A-Za-z0-9_-]+/g, '-'),
      };
      // Recorded first: git may fail after making the worktree (a failing hook), and undo removes it.
      made.set(top, entry);
      const original = await gitAsync(['-C', top, 'branch', '--show-current']);
      const result = await gitAsync([
        '-C',
        top,
        'worktree',
        'add',
        '-b',
        entry.branch,
        entry.target,
        'HEAD',
      ]);
      if (!result.success)
        throw new OfficeError(409, 'worktree を作れませんでした（' + path + '）: ' + result.stderr);
      const base = await gitAsync(['-C', entry.target, 'rev-parse', 'HEAD']);
      if (!original.success || !base.success)
        throw new OfficeError(409, '開始コミットを取得できません');
      worktrees.push({ ...entry, top, original: original.stdout.trim(), base: base.stdout.trim() });
    }
    const inner = join(entry.target, relative(top, real));
    // A link committed in place of the folder could lead out of the worktree.
    const resolved = existsSync(inner) ? realpathSync(inner) : '';
    if (
      !resolved ||
      isOutside(realpathSync(entry.target), resolved) ||
      !statSync(resolved).isDirectory()
    )
      throw new OfficeError(
        409,
        'worktree に ' + path + ' がありません。中身がまだコミットされていない可能性があります',
      );
    return resolved;
  };
  try {
    const directories: string[] = [];
    for (const path of paths) directories.push(await checkout(path));
    return { directories, undo, worktrees };
  } catch (error) {
    await undo();
    throw error;
  }
};
