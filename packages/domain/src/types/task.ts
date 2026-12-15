import type { ProviderKind, ReasoningEffort } from './agent.ts';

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
  archivedAt?: string | null;
  messages?: readonly TaskMessage[];
}>;

export type ChangeSummary = {
  branch: string;
  original: string;
  version: string;
  files: string[];
  additions: number;
  deletions: number;
  resolved?: 'merge' | 'discard';
};

export type ChangeAction = {
  branch: string;
  version: string;
  action: 'open' | 'diff' | 'merge' | 'discard';
  file?: string;
};
