import type { Agent, AgentActivity, Team } from './agent.ts';
import type { AgentWorkRecord, TaskCompletion } from './agent-work.ts';
import type { ApprovalRequest, Execution, ExecutionUsage, ExternalSession } from './execution.ts';
import type { Project } from './project.ts';
import type { TaskSchedule } from './schedule.ts';
import type { OfficeSettings } from './settings.ts';
import type { Task } from './task.ts';

export type OfficeHealth = Readonly<{
  operatingState: 'normal' | 'degraded';
  slotsUsed: number;
  slotsTotal: 4;
  queuedTasks: number;
  runningExecutions: number;
  pendingApprovals: number;
  externalSessionsCount: number;
}>;

export type GitVersionStatus = Readonly<{
  /** Parsed git version (e.g. "2.39.5"), or null when git is missing or unparseable. */
  version: string | null;
  /** Minimum git version required for full worktree and change-review features. */
  requiredVersion: string;
  /** True when the installed git version meets or exceeds `requiredVersion`. */
  supported: boolean;
}>;

export type OfficeSnapshot = Readonly<{
  observedAt: string;
  settings: OfficeSettings;
  /** Server calendar totals and reasons why work is waiting. Older servers omit it. */
  costBudget?: CostBudget;
  health: OfficeHealth;
  /** Installed git version checked at server startup. Older servers omit it. */
  git?: GitVersionStatus;
  teams: readonly Team[];
  agents: readonly Agent[];
  tasks: readonly Task[];
  /** Older servers omit it. */
  schedules?: readonly TaskSchedule[];
  /** Older servers omit it. */
  projects?: readonly Project[];
  executions: readonly Execution[];
  approvals: readonly ApprovalRequest[];
  externalSessions: readonly ExternalSession[];
  agentActivities: Readonly<Record<string, AgentActivity>>;
  /** The external CLI session behind each agent working outside the office. Older servers omit it. */
  agentExternalSessions?: Readonly<Record<string, ExternalSession>>;
  /** Keyed by agent; agents who have finished nothing are absent. Older servers omit it. */
  agentWork?: Readonly<Record<string, AgentWorkRecord>>;
  /** Every recorded completion of a task, oldest first. Older servers omit it. */
  taskCompletions?: readonly TaskCompletion[];
}>;

export type CostBudget = Readonly<{
  todayUsage: ExecutionUsage;
  todayPartial: boolean;
  monthlyCostUsd: number;
  officeReason: string | null;
  blockedAgents: Readonly<Record<string, string>>;
}>;
