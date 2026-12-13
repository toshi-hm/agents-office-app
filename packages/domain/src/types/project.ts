/** A folder of a project, with what was found about it when the project was saved. */
export type ProjectDirectory = Readonly<{
  path: string;
  /** Inside a git repository, so a worktree can be made for it. */
  git: boolean;
  /** One of its remotes is on GitHub. */
  github: boolean;
}>;

/**
 * Folders that requests work on together. Agents may change anything under them without asking.
 * A project with no folders works in the agent's own folder.
 */
export type Project = Readonly<{
  id: string;
  name: string;
  directories: readonly ProjectDirectory[];
  /** Each request works on a new git worktree of every git folder instead of the folder itself. */
  useWorktree: boolean;
  createdAt: string;
  updatedAt: string;
}>;

export type CreateProjectInput = Readonly<{
  name: string;
  directories?: readonly string[];
  useWorktree?: boolean;
}>;

export type UpdateProjectInput = Partial<CreateProjectInput>;
