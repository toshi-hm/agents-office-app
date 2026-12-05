import {
  ROLE_LABELS,
  type OfficeSnapshot,
  type Task,
  type TaskStatus,
  type WidgetFeed,
} from '../types/index.ts';
import { createArchivedCheck } from './archived-tasks.ts';

export const WIDGET_TASKS_PER_STATUS = 20;
export const WIDGET_APPROVAL_LIMIT = 20;
const WIDGET_TEXT_LIMIT = 200;
const UNKNOWN_AGENT_NAME = '不明';

const clip = (text: string): string => {
  const characters = Array.from(text);
  return characters.length > WIDGET_TEXT_LIMIT
    ? `${characters.slice(0, WIDGET_TEXT_LIMIT - 1).join('')}…`
    : text;
};

/** Tasks that occupy an agent right now, most urgent first. */
const CURRENT_TASK_PRIORITY: readonly TaskStatus[] = ['waiting_approval', 'running', 'delegated'];

const findCurrentTask = (tasks: readonly Task[], agentId: string): Task | undefined =>
  CURRENT_TASK_PRIORITY.map((status) =>
    tasks.find((task) => task.agentId === agentId && task.status === status),
  ).find((task) => task !== undefined);

/** Reduces a snapshot to what the widgets show. Prompts, paths and logs are left out. */
export const buildWidgetFeed = (snapshot: OfficeSnapshot, serverRunning = true): WidgetFeed => {
  const agentNames = new Map(snapshot.agents.map((agent) => [agent.id, agent.displayName]));
  const agentName = (id: string): string => agentNames.get(id) ?? UNKNOWN_AGENT_NAME;

  const taskTotals: Record<TaskStatus, number> = {
    queued: 0,
    running: 0,
    waiting_approval: 0,
    delegated: 0,
    succeeded: 0,
    failed: 0,
    cancelled: 0,
  };
  // Archived tasks are hidden in the app, so the widgets leave them out too.
  // Subtasks of an archived request count as archived, as they do in the app.
  const isArchived = createArchivedCheck(snapshot.tasks);
  const newestFirst = snapshot.tasks
    .filter((task) => !isArchived(task))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const listed = newestFirst.filter((task) => {
    taskTotals[task.status] += 1;
    return taskTotals[task.status] <= WIDGET_TASKS_PER_STATUS;
  });

  const pending = snapshot.approvals
    .filter((approval) => approval.status === 'pending')
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  return {
    schemaVersion: 1,
    generatedAt: snapshot.observedAt,
    serverRunning,
    slots: { used: snapshot.health.slotsUsed, total: snapshot.health.slotsTotal },
    taskTotals,
    agents: snapshot.agents.map((agent) => {
      const current = findCurrentTask(newestFirst, agent.id);
      return {
        id: agent.id,
        displayName: agent.displayName,
        teamName: agent.teamName ?? '',
        roleLabel: ROLE_LABELS[agent.role],
        activity: snapshot.agentActivities[agent.id] ?? 'idle',
        currentTaskTitle: current ? clip(current.title) : null,
      };
    }),
    tasks: listed.map((task) => ({
      id: task.id,
      title: clip(task.title),
      status: task.status,
      agentName: agentName(task.agentId),
      updatedAt: task.updatedAt,
    })),
    approvals: pending.slice(0, WIDGET_APPROVAL_LIMIT).map((approval) => ({
      id: approval.id,
      agentName: agentName(approval.agentId),
      summary: clip(approval.summary),
      createdAt: approval.createdAt,
    })),
    pendingApprovalCount: pending.length,
  };
};
