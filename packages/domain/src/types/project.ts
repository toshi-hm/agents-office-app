import type { TaskStatus } from './task.ts';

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

export type WorktreeTaskLink = Readonly<{
  id: string;
  title: string;
  status: TaskStatus;
  createdAt: string;
}>;

/** One managed git worktree belonging to a project. */
export type ProjectWorktree = Readonly<{
  /** Absolute path to the worktree directory. */
  target: string;
  /** Absolute path to the source git repository top-level directory. */
  top: string;
  /** Branch checked out in this worktree (e.g. agents-office/repo-1234abcd). */
  branch: string;
  /** Original branch when created (empty if detached or unknown). */
  original: string;
  /** ISO timestamp when this worktree was created. */
  createdAt: string;
  /** ISO timestamp of the latest recorded activity (linked task update, commit, or folder mtime). */
  lastActivityAt?: string;
  /** Last recorded task change resolution, if any. */
  resolved?: 'merge' | 'discard';
  /** Commit containing the last merged snapshot. */
  mergedCommit?: string;
  /** True when current files differ from the merged snapshot, or otherwise have uncommitted changes. */
  dirty: boolean;
  /**
   * Untracked entries that Git ignores (folders end with `/`, e.g. `node_modules/`), listed only for
   * a merged worktree that has some. The merge does not hold them, so deleting loses them.
   */
  ignored?: readonly string[];
  /** Commits ahead of the original branch, or null if comparison is unavailable. */
  ahead: number | null;
  /** Commits behind the original branch, or null if comparison is unavailable. */
  behind: number | null;
  /**
   * Commits on this worktree's dedicated branch that no other local branch, remote-tracking branch,
   * or tag contains. Present when `ahead` is null; null when git could not determine the count.
   */
  unreachable?: number | null;
  /** True when the repository has a GitHub remote (recorded on the project). */
  github: boolean;
  /** True when an active (incomplete) request currently uses this worktree. */
  inUse: boolean;
  /** Linked requests using this worktree, newest first. */
  tasks: readonly WorktreeTaskLink[];
  /**
   * Set when this worktree belongs to another project sharing the same repository.
   * `name` is `null` if that project has since been deleted.
   */
  otherProject?: Readonly<{ id: string; name: string | null }>;
}>;

export type OpenWorktreeApp = 'finder' | 'editor';

export type CreateWorktreePrInput = Readonly<{
  target: string;
  title?: string;
  body?: string;
  draft?: boolean;
}>;

export type WorktreePrResult = Readonly<{
  url: string;
  branch: string;
}>;

export type WorktreeBulkCleanupSkipped = Readonly<{
  target: string;
  reason: string;
}>;

export type WorktreeBulkCleanupResult = Readonly<{
  deleted: readonly string[];
  skipped: readonly WorktreeBulkCleanupSkipped[];
}>;
