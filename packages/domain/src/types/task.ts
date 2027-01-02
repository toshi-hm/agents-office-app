import type { ProviderKind, ReasoningEffort } from './agent.ts';
import type { RelayStep } from './inputs.ts';

export const INSTRUCTION_PROMPT_LIMIT = 4000;

export type TaskKind = 'task' | 'consultation' | 'proposal';

export type TaskStatus =
  | 'queued'
  | 'running'
  | 'waiting_approval'
  /** Waiting for the subtasks it handed to other agents. It holds no slot meanwhile. */
  | 'delegated'
  | 'succeeded'
  | 'failed'
  | 'cancelled';

export type TaskMessage = Readonly<{ id: number; kind: 'instruction' | 'reply'; text: string }>;

export type Task = Readonly<{
  id: string;
  title: string;
  prompt: string;
  kind: TaskKind;
  status: TaskStatus;
  agentId: string;
  provider: ProviderKind;
  model: string;
  effort: ReasoningEffort;
  workspacePath: string;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  resultSummary: string | null;
  errorMessage: string | null;
  /** The task whose agent handed this one over; absent or null for the user's own requests. */
  parentTaskId?: string | null;
  /** The project it was asked under; absent or null for none. */
  projectId?: string | null;
  /** Worktree directories created for this task; absent when the task has no worktrees. */
  worktreeTargets?: readonly string[];
  /** Original repository and worktree pairs, used to restore attached paths when reasking. */
  worktreeSources?: readonly Readonly<{ top: string; target: string }>[];
  archivedAt?: string | null;
  /** The requests to make after this one succeeds; `nextTaskId` is set once the next is made. */
  relay?: Readonly<{
    steps: readonly RelayStep[];
    nextTaskId: string | null;
    /** A refused plan or office change pauses the relay until a later success. */
    rejected?: boolean;
  }> | null;
  /** The request whose success made this one. */
  relayFromTaskId?: string | null;
  messages?: readonly TaskMessage[];
  /** How many instructions were counted; fewer than `messages` holds for older requests. */
  instructionRevision?: number;
}>;

export type ChangeSummary = {
  branch: string;
  original: string;
  version: string;
  files: string[];
  additions: number;
  deletions: number;
  /** Present only in the response to `preview`; bound to this summary's version. */
  preview?: {
    files: {
      file: string;
      patch: string;
      binary: boolean;
      truncated: boolean;
      /** The diff holds bytes that are not UTF-8, so `patch` shows replacement characters. */
      undecodable: boolean;
    }[];
    truncated: boolean;
  };
  resolved?: 'merge' | 'discard';
  /** True when a merged worktree still exists and matches the merged commit with no unmerged commits. */
  canCleanup?: boolean;
  /**
   * Untracked entries that Git ignores. No diff shows them, and on a merged worktree they alone
   * keep `canCleanup` false. `cleanup` and `discard` delete them too, when sent with
   * `discardIgnored`.
   */
  ignored?: string[];
  /** True when a merged worktree and its dedicated branch have been removed from disk. */
  worktreeDeleted?: boolean;
  /** Why this worktree could not be read; nothing else but the branches is set then. */
  error?: string;
};

export type ChangeAction = {
  branch: string;
  version: string;
  action: 'open' | 'diff' | 'preview' | 'merge' | 'discard' | 'cleanup';
  file?: string;
  /** `cleanup` and `discard` only: the person agreed to lose the listed `ignored` entries. */
  discardIgnored?: boolean;
};
