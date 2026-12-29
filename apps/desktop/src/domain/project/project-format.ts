import type { Project, ProjectDirectory } from '@agents-office-app/domain';

/** The project's name; one deleted since says so, and none is null. */
export const projectNameOf = (
  projects: readonly Pick<Project, 'id' | 'name'>[],
  projectId: string | null,
): string | null =>
  projectId
    ? (projects.find(({ id }) => id === projectId)?.name ?? '削除されたプロジェクト')
    : null;

/** One line per folder: its path and what a request will do with it. */
export const describeDirectory = (directory: ProjectDirectory, useWorktree: boolean): string => {
  const kind = directory.github ? 'GitHub' : directory.git ? 'Git' : '';
  const worktree = useWorktree && directory.git ? '・依頼ごとに worktree' : '';
  return kind ? `${directory.path}（${kind}${worktree}）` : directory.path;
};

/**
 * The submit button text of a request form. Sending to a project that makes worktrees
 * can take up to two minutes while git checks them out, so say so instead of looking stuck.
 */
export const requestSubmitLabel = (
  project: Pick<Project, 'useWorktree' | 'directories'> | undefined,
  busy: boolean,
): string => {
  if (!busy) return '依頼する';
  return project?.useWorktree && project.directories.some(({ git }) => git)
    ? 'worktree を作成中…'
    : '送信中…';
};

/**
 * The project a form's selection points at. A project deleted while selected resolves to none,
 * so the field and the request agree instead of the field keeping an id that no longer exists.
 */
export const resolveProjectSelection = <P extends Pick<Project, 'id'>>(
  projects: readonly P[],
  projectId: string,
): { project: P | undefined; value: string } => {
  const project = projects.find(({ id }) => id === projectId);
  return { project, value: project ? projectId : '' };
};
