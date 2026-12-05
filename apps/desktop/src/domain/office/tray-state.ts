import {
  ACTIVITY_LABELS,
  TASK_STATUS_LABELS,
  type OfficeSnapshot,
  type Task,
} from '@agents-office-app/domain';
import { groupAgentsByTeam } from '../agent/group-agents.ts';
import { getPendingApprovals } from '../approval/pending-approvals.ts';
import type { ConnectionState } from './connection.ts';
import { countByActivity } from './office-summary.ts';

export type TraySummary = Readonly<{
  slotsUsed: number;
  slotsTotal: number;
  runningCount: number;
  pendingApprovals: number;
  errorCount: number;
  runningTasks: number;
  queuedTasks: number;
  waitingApprovalTasks: number;
}>;

export type TrayTaskItem = Readonly<{
  agentName: string;
  title: string;
  statusLabel: string;
}>;

export type TrayAgentItem = Readonly<{
  displayName: string;
  activityLabel: string;
}>;

export type TrayState =
  | Readonly<{ status: 'loading' }>
  | Readonly<{ status: 'reconnecting' }>
  | Readonly<{ status: 'offline' }>
  | Readonly<{
      status: 'ready';
      summary: TraySummary;
      activeTasks: readonly TrayTaskItem[];
      hiddenActiveTaskCount: number;
      agents: readonly TrayAgentItem[];
    }>;

export const TRAY_MAX_ACTIVE_TASKS = 5;

const UNKNOWN_AGENT_NAME = '不明';
const UNTITLED_TASK = '無題';

const normalizeLabel = (value: string, fallback: string): string => {
  const normalized = value.replace(/\s+/g, ' ').trim();
  return normalized || fallback;
};

const isTrayActiveTask = (task: Task): boolean =>
  task.status === 'running' || task.status === 'waiting_approval';

const taskPriority = (task: Task): number => (task.status === 'waiting_approval' ? 0 : 1);

const compareActiveTasks = (a: Task, b: Task): number =>
  taskPriority(a) - taskPriority(b) ||
  b.updatedAt.localeCompare(a.updatedAt) ||
  a.createdAt.localeCompare(b.createdAt) ||
  a.id.localeCompare(b.id);

/** Builds the serializable menu bar tray state from the latest snapshot and SSE connection state. */
export const buildTrayState = (
  snapshot: OfficeSnapshot | null,
  connection: ConnectionState,
): TrayState => {
  if (connection === 'reconnecting') return { status: 'reconnecting' };
  if (connection === 'offline') return { status: 'offline' };
  if (connection === 'connecting' || snapshot === null) return { status: 'loading' };

  const agentNames = new Map(snapshot.agents.map((agent) => [agent.id, agent.displayName]));
  const activityCounts = countByActivity(snapshot);
  const pendingApprovals = getPendingApprovals(snapshot.approvals).length;

  let runningTasks = 0;
  let queuedTasks = 0;
  let waitingApprovalTasks = 0;
  const active: Task[] = [];

  for (const task of snapshot.tasks) {
    if (task.archivedAt) continue;
    if (task.status === 'running') {
      runningTasks += 1;
    } else if (task.status === 'queued') {
      queuedTasks += 1;
    } else if (task.status === 'waiting_approval') {
      waitingApprovalTasks += 1;
    }
    if (isTrayActiveTask(task)) {
      active.push(task);
    }
  }

  active.sort(compareActiveTasks);

  const activeTasks: readonly TrayTaskItem[] = active
    .slice(0, TRAY_MAX_ACTIVE_TASKS)
    .map((task) => ({
      agentName: normalizeLabel(
        agentNames.get(task.agentId) ?? UNKNOWN_AGENT_NAME,
        UNKNOWN_AGENT_NAME,
      ),
      title: normalizeLabel(task.title, UNTITLED_TASK),
      statusLabel: TASK_STATUS_LABELS[task.status],
    }));

  const hiddenActiveTaskCount = Math.max(0, active.length - activeTasks.length);

  const orderedAgents = groupAgentsByTeam(snapshot.teams, snapshot.agents).flatMap(
    (group) => group.agents,
  );
  const agents: readonly TrayAgentItem[] = orderedAgents.map((agent) => {
    const activity = snapshot.agentActivities[agent.id] ?? 'idle';
    return {
      displayName: normalizeLabel(agent.displayName, UNKNOWN_AGENT_NAME),
      activityLabel: ACTIVITY_LABELS[activity],
    };
  });

  return {
    status: 'ready',
    summary: {
      slotsUsed: snapshot.health.slotsUsed,
      slotsTotal: snapshot.health.slotsTotal,
      runningCount: snapshot.health.runningExecutions,
      pendingApprovals,
      errorCount: activityCounts.error,
      runningTasks,
      queuedTasks,
      waitingApprovalTasks,
    },
    activeTasks,
    hiddenActiveTaskCount,
    agents,
  };
};

export const serializeTrayState = (state: TrayState): string => JSON.stringify(state);

export const areTrayStatesEqual = (a: TrayState, b: TrayState): boolean =>
  serializeTrayState(a) === serializeTrayState(b);
