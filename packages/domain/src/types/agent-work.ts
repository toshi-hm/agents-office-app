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
