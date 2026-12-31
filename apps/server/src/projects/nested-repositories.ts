import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { OfficeError } from '../db/error.ts';
import { gitAsync } from './git.ts';

const GITLINK_MODE = '160000 ';

const entries = async (cwd: string, ...args: string[]) => {
  const result = await gitAsync(['-C', cwd, ...args]);
  if (!result.success) throw new OfficeError(409, result.stderr || 'Git の操作に失敗しました');
  return result.stdout.split('\0').filter(Boolean);
};

/** Paths of the gitlinks in `rows` of `ls-tree` or `ls-files -s`: a pointer, not the content. */
const gitlinkPaths = (rows: readonly string[]) =>
  rows.filter((row) => row.startsWith(GITLINK_MODE)).map((row) => row.slice(row.indexOf('\t') + 1));

export const listGitlinks = async (cwd: string, tree: string): Promise<string[]> =>
  gitlinkPaths(await entries(cwd, 'ls-tree', '-r', '-z', tree));

/**
 * Repositories `tree` adds to `reviewed` without registering them as submodules. Git records only
 * a pointer to them, so merging would leave their content behind (#249).
 */
export const listUnregisteredRepositories = async (
  cwd: string,
  tree: string,
  reviewed: string,
): Promise<string[]> => {
  const known = new Set(await listGitlinks(cwd, reviewed));
  const added = (await listGitlinks(cwd, tree)).filter((path) => !known.has(path));
  if (!added.length) return [];
  // Fails when there is no .gitmodules or it names no path: then nothing is registered.
  const config = await gitAsync([
    '-C',
    cwd,
    'config',
    '-z',
    '--blob',
    `${tree}:.gitmodules`,
    '--get-regexp',
    '\\.path$',
  ]);
  const registered = new Set(
    config.stdout.split('\0').map((entry) => entry.slice(entry.indexOf('\n') + 1)),
  );
  return added.filter((path) => !registered.has(path));
};

/** Checked-out submodules and other repositories inside `target`, at any depth. */
export const listNestedRepositories = async (target: string): Promise<string[]> => {
  const [tracked, untracked] = await Promise.all([
    entries(target, 'ls-files', '-s', '-z'),
    entries(target, 'ls-files', '--others', '--exclude-standard', '-z'),
  ]);
  // Git does not look into another repository, so it lists it as one folder: `tool/`.
  const paths = [...gitlinkPaths(tracked), ...untracked.filter((path) => path.endsWith('/'))];
  const found = [...new Set(paths.map((path) => join(target, path, '.')))].filter((path) =>
    existsSync(join(path, '.git')),
  );
  const deeper = await Promise.all(found.map(listNestedRepositories));
  return [...found, ...deeper.flat()];
};

/**
 * Whether deleting `repository` would lose files or commits that are on none of its remotes.
 * Fails closed when git cannot tell.
 */
export const hasUnsavedWork = async (repository: string): Promise<boolean> => {
  const [status, unpublished] = await Promise.all([
    gitAsync(['-C', repository, 'status', '--porcelain', '--untracked-files=normal', '--ignored']),
    gitAsync([
      '-C',
      repository,
      'rev-list',
      '--count',
      'HEAD',
      '--branches',
      // Without a wildcard git appends `/*`, which would never match the stash ref itself.
      '--glob=refs/stas[h]',
      '--not',
      '--remotes',
    ]),
  ]);
  return (
    !status.success ||
    status.stdout !== '' ||
    !unpublished.success ||
    unpublished.stdout.trim() !== '0'
  );
};

/** Whether deleting the worktree would lose work that only its nested repositories hold. */
export const hasUnsavedNestedWork = async (target: string): Promise<boolean> =>
  (await Promise.all((await listNestedRepositories(target)).map(hasUnsavedWork))).includes(true);
