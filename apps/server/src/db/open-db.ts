import { Database } from 'bun:sqlite';
import type { ExternalSession } from '@agents-office-app/domain';
import { logServerError } from '../log-server-error.ts';
import { createAgentQueries } from './agents.ts';
import { createApprovalQueries } from './approvals.ts';
import { backupOfficeDb } from './backup.ts';
import { createExecutionQueries } from './executions.ts';
import { createLogQueries } from './logs.ts';
import { initializeSchema } from './schema.ts';
import { createProjectQueries } from './projects.ts';
import { createTemplateQueries } from './templates.ts';
import { createScheduleQueries } from './schedules.ts';
import { seedDefaultOffice } from './seed.ts';
import { createSettingsQueries } from './settings.ts';
import { createTaskFlowQueries } from './task-flow.ts';
import { createRelayQueries } from './task-relay.ts';
import { buildOfficeSnapshot } from './snapshot.ts';
import { createTaskQueries } from './tasks.ts';
import { readCostBudget } from './cost-budget.ts';

export const openOfficeDb = (path = ':memory:') => {
  const sql = new Database(path, { strict: true });
  try {
    sql.exec('PRAGMA busy_timeout = 5000');
    if (path !== ':memory:') {
      try {
        backupOfficeDb(sql, path);
      } catch (error) {
        logServerError('Database backup failed', error);
      }
    }
    initializeSchema(sql);
  } catch (error) {
    sql.close();
    throw error;
  }

  const { createAgent, updateAgent, deleteAgent, requireAgent, ...avatars } =
    createAgentQueries(sql);
  seedDefaultOffice(sql, createAgent);
  const tasks = createTaskQueries(sql, requireAgent);
  const { requireTask, setTaskStatus } = tasks;
  const flow = createTaskFlowQueries(sql);
  const executions = createExecutionQueries(sql, tasks);
  const { beginExecution, setExecutionStatus, finishExecution, continueTask, recover } = executions;
  const { getApproval, requestApproval, decideApproval } = createApprovalQueries(
    sql,
    executions,
    setTaskStatus,
  );
  const logs = createLogQueries(sql, requireTask, requireAgent);
  const { getSettings, updateSettings } = createSettingsQueries(sql);
  const projects = createProjectQueries(sql);

  return {
    sql,
    close: () => sql.close(),
    createAgent,
    updateAgent,
    deleteAgent,
    requireAgent,
    ...avatars,
    recordUsage: executions.recordUsage,
    withoutEarlierUsage: executions.withoutEarlierUsage,
    recordSessionId: executions.recordSessionId,
    clearSessionId: executions.clearSessionId,
    findResumableSession: executions.findResumableSession,
    markInstructionsGiven: executions.markInstructionsGiven,
    beginExecution,
    setExecutionStatus,
    finishExecution,
    recover,
    getApproval,
    requestApproval,
    decideApproval,
    ...logs,
    getSettings,
    updateSettings,
    getCostBudget: (at?: Date) => readCostBudget(sql, at),
    getBudgetBlockReason: (agentId: string, at?: Date) => {
      const budget = readCostBudget(sql, at);
      return budget.officeReason ?? budget.blockedAgents[agentId] ?? null;
    },
    ...tasks,
    continueTask,
    ...flow,
    ...createRelayQueries(sql, tasks, flow.getResult, requireAgent),
    ...createTemplateQueries(sql, requireAgent),
    ...createScheduleQueries(sql, requireAgent, projects.requireProject),
    ...projects,
    snapshot: (externalSessions: readonly ExternalSession[] = []) =>
      buildOfficeSnapshot(sql, externalSessions),
  };
};

export type OfficeDb = ReturnType<typeof openOfficeDb>;
