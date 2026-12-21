import type { IntegrationId } from './integrations.ts';

export const COMMON_PROMPT_LIMIT = 20_000;
export const DEFAULT_LOG_RETENTION_DAYS = 30;

export const isLogRetentionDays = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

export type CostLimits = Readonly<{
  dailyUsd: number | null;
  monthlyUsd: number | null;
  /** Per-agent daily limits; an absent entry means unlimited. */
  agentDailyUsd: Readonly<Record<string, number>>;
}>;

export const isCostLimit = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;

export const isCostLimits = (value: unknown): value is CostLimits => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const limits = value as Record<string, unknown>;
  return (
    Object.keys(limits).every((key) => ['dailyUsd', 'monthlyUsd', 'agentDailyUsd'].includes(key)) &&
    (limits.dailyUsd === null || isCostLimit(limits.dailyUsd)) &&
    (limits.monthlyUsd === null || isCostLimit(limits.monthlyUsd)) &&
    !!limits.agentDailyUsd &&
    typeof limits.agentDailyUsd === 'object' &&
    !Array.isArray(limits.agentDailyUsd) &&
    Object.values(limits.agentDailyUsd).every(isCostLimit)
  );
};

export type OfficeSettings = Readonly<{
  /** Instructions put in front of every task given to a CLI. Empty means none. */
  commonPrompt: string;
  /**
   * Lets Antigravity work on files anywhere on the Mac (claude and codex already can, behind their
   * automatic review). Only the user changes it; no agent action can.
   */
  macFileAccess: boolean;
  /**
   * External services the agents may use. The others are switched off in claude and codex for
   * each run. Only the user changes it; no agent action can.
   */
  integrations: readonly IntegrationId[];
  /** Max age in days since an execution finished. Zero disables deletion. */
  logRetentionDays: number;
  /**
   * Ask the user to review and edit a president or department head's delegation plan before
   * creating subtasks. Only the user changes it; no agent action can.
   */
  planApproval: boolean;
  /** USD, null/absent means unlimited. Older servers omit this setting. */
  costLimits?: CostLimits;
  /** Removes a worktree and its dedicated branch right after merging when it matches the merged commit without loss. */
  autoDeleteMergedWorktree: boolean;
}>;

/** Only the given settings change. */
export type UpdateSettingsInput = Partial<OfficeSettings>;

/** Whether macOS lets the office read a protected place. `null`: it does not exist here. */
export type FileAccessArea = Readonly<{
  id: 'desktop' | 'documents' | 'downloads' | 'fullDisk';
  label: string;
  readable: boolean | null;
}>;
