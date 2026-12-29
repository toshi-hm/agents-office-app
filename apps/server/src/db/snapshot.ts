import type { Database } from 'bun:sqlite';
import { realpathSync } from 'node:fs';
import type {
  AgentWorkRecord,
  ApprovalRequest,
  Execution,
  ExternalSession,
  OfficeSnapshot,
  RelayStep,
  Task,
  TaskCompletion,
  TaskMessage,
  Team,
} from '@agents-office-app/domain';
import { RECENT_COMPLETION_DAYS } from '@agents-office-app/domain';
import { deriveAgentStates, deriveOfficeHealth } from '@agents-office-app/domain';
import { agentQuery } from './agents.ts';
import { now } from './error.ts';
import { publicAgent, type AgentRow } from './mappers.ts';
import { readProjects } from './projects.ts';
import { readSchedules } from './schedules.ts';
import { readSettings } from './settings.ts';
import { readCostBudget } from './cost-budget.ts';

const RESOLVED_TTL_MS = 60_000;
const resolved = new Map<string, { path: string; at: number }>();

/**
 * The physical path of a directory, or the path as given when it cannot be resolved.
 * Results are kept for a minute so snapshots do not touch the disk for every agent each time.
 */
const resolveDirectory = (path: string): string => {
  if (!path) return path;
  const cached = resolved.get(path);
  const at = Date.now();
  if (cached && at - cached.at < RESOLVED_TTL_MS) return cached.path;
  let physical = path;
  try {
    physical = realpathSync(path);
  } catch {
    // Missing or unreadable: compare the path as configured.
  }
  resolved.set(path, { path: physical, at });
  return physical;
};

export const buildOfficeSnapshot = (
  sql: Database,
  externalSessions: readonly ExternalSession[],
): OfficeSnapshot => {
  const teams = sql.query<Team, []>('SELECT * FROM teams ORDER BY sortOrder').all();
  const agents = sql
    .query<AgentRow, []>(
      agentQuery + ' WHERE deletedAt IS NULL ORDER BY teams.sortOrder, agents.rowid',
    )
    .all()
    .map(publicAgent);
  const messages = new Map<string, TaskMessage[]>();
  for (const { taskId, ...message } of sql
    .query<TaskMessage & { taskId: string }, []>(
      "SELECT id, taskId, kind, text FROM task_context WHERE kind IN ('instruction', 'reply') ORDER BY id",
    )
    .all()) {
    const thread = messages.get(taskId) ?? [];
    thread.push(message);
    messages.set(taskId, thread);
  }
  const relays = new Map<string, NonNullable<Task['relay']>>();
  const relayedFrom = new Map<string, string>();
  for (const row of sql
    .query<{ taskId: string; steps: string; nextTaskId: string | null; rejected: number }, []>(
      'SELECT taskId, steps, nextTaskId, rejected FROM task_relays',
    )
    .all()) {
    relays.set(row.taskId, {
      steps: JSON.parse(row.steps) as RelayStep[],
      nextTaskId: row.nextTaskId,
      ...(row.rejected ? { rejected: true } : {}),
    });
    if (row.nextTaskId) relayedFrom.set(row.nextTaskId, row.taskId);
  }
  const tasks = sql
    .query<Task & { worktrees?: string | null }, []>(
      `SELECT id, title, prompt, kind, status, agentId, provider, model,
    effort, workspacePath, createdAt, updatedAt, completedAt, resultSummary, errorMessage,
    parentTaskId, archivedAt, projectId, instructionRevision, worktrees FROM tasks ORDER BY createdAt DESC, rowid DESC`,
    )
    .all()
    .map(({ worktrees, ...task }) => {
      const thread = messages.get(task.id);
      const parsed = worktrees ? (JSON.parse(worktrees) as { top: string; target: string }[]) : [];
      const relay = relays.get(task.id);
      const from = relayedFrom.get(task.id);
      return {
        ...task,
        ...(parsed.length
          ? {
              worktreeTargets: parsed.map(({ target }) => target),
              worktreeSources: parsed.map(({ top, target }) => ({ top, target })),
            }
          : {}),
        ...(thread ? { messages: thread } : {}),
        ...(relay ? { relay } : {}),
        ...(from ? { relayFromTaskId: from } : {}),
      };
    });
  const executions = sql
    .query<Execution, []>(
      `SELECT id, taskId, agentId, slotNo, provider, model, effort, pid,
    status, workspacePath, startedAt, finishedAt, exitCode, summary, instructionRevision, failureReason, inputTokens, outputTokens, costUsd, sessionId
    FROM executions ORDER BY startedAt DESC, rowid DESC`,
    )
    .all();
  const schedules = readSchedules(sql);
  const approvals = sql
    .query<ApprovalRequest, []>('SELECT * FROM approvals ORDER BY createdAt DESC, rowid DESC')
    .all();
  const taskCompletions = sql
    .query<TaskCompletion, []>(
      'SELECT id, taskId, agentId, status, completedAt FROM task_completions ORDER BY completedAt, id',
    )
    .all();
  // lsof reports physical directories, so a workspace set through a symlink is resolved first.
  // Only needed to match external sessions, so the disk is left alone when there are none.
  const resolvedAgents =
    externalSessions.length === 0
      ? agents
      : agents.map((agent) => ({ ...agent, workspacePath: resolveDirectory(agent.workspacePath) }));
  const agentStates = deriveAgentStates(
    resolvedAgents,
    executions,
    approvals,
    tasks,
    externalSessions,
  );
  return {
    observedAt: now(),
    settings: readSettings(sql),
    costBudget: readCostBudget(sql),
    agents,
    teams,
    tasks,
    schedules,
    projects: readProjects(sql),
    executions,
    approvals,
    externalSessions,
    health: deriveOfficeHealth(tasks, executions, approvals, externalSessions),
    agentActivities: agentStates.activities,
    agentExternalSessions: agentStates.externalSessions,
    agentWork: readAgentWork(sql),
    taskCompletions,
  };
};

type WorkDraft = { -readonly [K in keyof AgentWorkRecord]: AgentWorkRecord[K] } & {
  recentCompletions: string[];
};

/** Every agent's finished requests, from the record that reopening a request leaves alone. */
export const readAgentWork = (sql: Database, at = Date.now()): Record<string, AgentWorkRecord> => {
  const work: Record<string, WorkDraft> = {};
  const of = (agentId: string) =>
    (work[agentId] ??= {
      succeeded: 0,
      failed: 0,
      cancelled: 0,
      lastCompletedAt: null,
      recentCompletions: [],
    });
  for (const row of sql
    .query<{ agentId: string; status: string; count: number; last: string }, []>(
      `SELECT agentId, status, COUNT(*) AS count, MAX(completedAt) AS last FROM task_completions
      GROUP BY agentId, status`,
    )
    .all()) {
    const record = of(row.agentId);
    if (row.status === 'succeeded') {
      record.succeeded = row.count;
      record.lastCompletedAt = row.last;
    }
    if (row.status === 'failed') record.failed = row.count;
    if (row.status === 'cancelled') record.cancelled = row.count;
  }
  const since = new Date(at - RECENT_COMPLETION_DAYS * 86_400_000).toISOString();
  for (const { agentId, completedAt } of sql
    .query<{ agentId: string; completedAt: string }, [string]>(
      `SELECT agentId, completedAt FROM task_completions
      WHERE status = 'succeeded' AND completedAt >= ? ORDER BY completedAt, id`,
    )
    .all(since)) {
    of(agentId).recentCompletions.push(completedAt);
  }
  return work;
};
