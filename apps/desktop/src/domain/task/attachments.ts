/** Files handed to a CLI by path: the request names them, their contents are not copied. */
import { ATTACHMENTS_HEADING, mapAttachmentPaths, type Task } from '@agents-office-app/domain';
import { taskWorktreeTarget } from '../project/worktree-format.ts';

/** The request with a list of attached files at the end. No files leaves it as it is. */
export const appendAttachments = (prompt: string, paths: readonly string[]): string =>
  paths.length === 0
    ? prompt
    : `${prompt.trimEnd()}\n\n${ATTACHMENTS_HEADING}\n${paths.map((path) => `- ${path}`).join('\n')}`;

/** Length in UTF-16 code units once attached paths are appended, matching the server limit. */
export const promptLengthWithAttachments = (prompt: string, paths: readonly string[]): number =>
  appendAttachments(prompt, paths).length;

/** Adds new paths after the current ones, each path once. */
export const mergeAttachments = (
  current: readonly string[],
  added: readonly string[],
): readonly string[] => [...new Set([...current, ...added.filter(Boolean)])];

/** The last part of a path, shown on its chip. */
export const attachmentName = (path: string): string =>
  path.replace(/\/+$/, '').split('/').pop() || path;

const isInside = (path: string, folder: string): boolean => {
  const root = folder.replace(/\/+$/, '');
  return root !== '' && (path === root || path.startsWith(`${root}/`));
};

/** Whether some attached path lies outside every work folder. No known folder: nothing to warn. */
export const hasOutsideAttachment = (
  paths: readonly string[],
  folders: readonly string[],
): boolean => {
  const known = folders.filter(Boolean);
  return known.length > 0 && paths.some((path) => !known.some((folder) => isInside(path, folder)));
};

/** Only the app's trailing list becomes chips; quoted lists in the body remain text. */
export const splitAttachments = (prompt: string) => {
  const paths: string[] = [];
  mapAttachmentPaths(prompt, (path) => {
    paths.push(path);
    return path;
  });
  if (!paths.every((path) => path.startsWith('/'))) return { prompt, paths: [] };
  return {
    prompt: paths.length
      ? prompt.slice(0, prompt.lastIndexOf(`\n\n${ATTACHMENTS_HEADING}\n`))
      : prompt,
    paths,
  };
};

/** Restore only known origins; an old worktree must never become a new request's attachment. */
export const restoreTaskAttachments = (task: Task) => {
  const { prompt, paths } = splitAttachments(task.prompt);
  const omittedAttachments: string[] = [];
  const trees = [...(task.worktreeSources ?? [])].sort((a, b) => b.target.length - a.target.length);
  const targets = [...(task.worktreeTargets ?? []), taskWorktreeTarget(task) ?? ''];
  const restored = paths.flatMap((path) => {
    const tree = trees.find(({ target }) => isInside(path, target));
    if (tree?.top?.startsWith('/') && !path.split('/').includes('..')) {
      return [tree.top.replace(/\/+$/, '') + path.slice(tree.target.replace(/\/+$/, '').length)];
    }
    if (
      tree ||
      targets.some((target) => isInside(path, target)) ||
      path.includes('/.agents-office/worktrees/')
    ) {
      omittedAttachments.push(path);
      return [];
    }
    return [path];
  });
  return {
    prompt: appendAttachments(prompt, restored),
    ...(omittedAttachments.length ? { omittedAttachments } : {}),
  };
};
