export type TaskCompletionStatus = 'succeeded' | 'failed' | 'cancelled';

/** One recorded ending of a request, preserved even if the request is reopened later. */
export type TaskCompletion = Readonly<{
  id: number;
  taskId: string;
  agentId: string;
  status: TaskCompletionStatus;
  completedAt: string;
}>;

/** How an agent's requests have ended, kept even when a request is reopened later. */
export type AgentWorkRecord = Readonly<{
  succeeded: number;
  failed: number;
  cancelled: number;
  lastCompletedAt: string | null;
  /** When each success of the last eight days happened, oldest first. */
  recentCompletions: readonly string[];
}>;

/** Days of successes the snapshot carries: a week, plus one for any time zone offset. */
export const RECENT_COMPLETION_DAYS = 8;
