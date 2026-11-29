import type { AgentActivity } from './agent.ts';
import type { TaskStatus } from './task.ts';

/**
 * Data handed to the macOS widgets as a JSON file.
 * The Swift decoder in `widget/` mirrors this shape; bump `schemaVersion` on breaking changes.
 */
export type WidgetFeed = Readonly<{
  schemaVersion: 1;
  generatedAt: string;
  /** False once the backend has shut down cleanly. */
  serverRunning: boolean;
  slots: Readonly<{ used: number; total: number }>;
  /** Task counts by current status, over every task. */
  taskTotals: Readonly<Record<TaskStatus, number>>;
  agents: readonly WidgetAgent[];
  /** Newest first, capped per status. Use `taskTotals` for the real counts. */
  tasks: readonly WidgetTask[];
  /** Pending approvals, oldest first, capped. */
  approvals: readonly WidgetApproval[];
  pendingApprovalCount: number;
}>;

export type WidgetAgent = Readonly<{
  id: string;
  displayName: string;
  teamName: string;
  /** 社長 / 部長 / 社員 */
  roleLabel: string;
  activity: AgentActivity;
  currentTaskTitle: string | null;
}>;

export type WidgetTask = Readonly<{
  id: string;
  title: string;
  status: TaskStatus;
  agentName: string;
  updatedAt: string;
}>;

export type WidgetApproval = Readonly<{
  id: string;
  agentName: string;
  summary: string;
  createdAt: string;
}>;
