import type { Database } from 'bun:sqlite';
import type { ApprovalRequest, Execution, ExternalSession, OfficeSnapshot, Task, TaskMessage, Team } from '@agents-office-app/domain';
import { deriveAgentActivities, deriveOfficeHealth } from '@agents-office-app/domain';
import { agentQuery } from './agents.ts';
import { now } from './error.ts';
import { publicAgent, type AgentRow } from './mappers.ts';
import { readSettings } from './settings.ts';

export function buildOfficeSnapshot(sql: Database, externalSessions: readonly ExternalSession[]): OfficeSnapshot {
  const teams = sql.query<Team, []>('SELECT * FROM teams ORDER BY sortOrder').all();
  const agents = sql.query<AgentRow, []>(
    agentQuery + ' WHERE deletedAt IS NULL ORDER BY teams.sortOrder, agents.rowid',
  ).all().map(publicAgent);
  const messages = new Map<string, TaskMessage[]>();
  for (const { taskId, ...message } of sql.query<TaskMessage & { taskId: string }, []>(
    'SELECT id, taskId, kind, text FROM task_context WHERE kind IS NOT NULL ORDER BY id',
  ).all()) {
    const thread = messages.get(taskId) ?? [];
    thread.push(message);
    messages.set(taskId, thread);
  }
  const tasks = sql.query<Task, []>(`SELECT id, title, prompt, kind, status, agentId, provider, model,
    effort, workspacePath, createdAt, updatedAt, completedAt, resultSummary, errorMessage,
    parentTaskId, archivedAt FROM tasks ORDER BY createdAt DESC, rowid DESC`).all().map((task) => {
    const thread = messages.get(task.id);
    return thread ? { ...task, messages: thread } : task;
  });
  const executions = sql.query<Execution, []>('SELECT * FROM executions ORDER BY startedAt DESC, rowid DESC').all();
  const approvals = sql.query<ApprovalRequest, []>('SELECT * FROM approvals ORDER BY createdAt DESC, rowid DESC').all();
  return {
    observedAt: now(), settings: readSettings(sql), agents, teams, tasks, executions, approvals, externalSessions,
    health: deriveOfficeHealth(tasks, executions, approvals, externalSessions),
    agentActivities: deriveAgentActivities(agents, executions, approvals, tasks, externalSessions),
  };
}
