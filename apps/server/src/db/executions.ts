import type { Database } from 'bun:sqlite';
import type { Execution, ExecutionUsage, ProviderKind, Task } from '@agents-office-app/domain';
import {
  readCliProcessIdentity,
  signalCliGroup,
  type CliProcessIdentity,
} from '../cli-process-group.ts';
import { logServerError } from '../log-server-error.ts';
import { now } from './error.ts';
import { expireApprovals } from './expire-approvals.ts';
import { activeStatuses } from './schema.ts';
import type { createTaskQueries } from './tasks.ts';

export const createExecutionQueries = (
  sql: Database,
  {
    setTaskStatus,
    finishTask,
    reopenTask,
    retractCompletion,
    getInstructionRevision,
  }: ReturnType<typeof createTaskQueries>,
) => {
  const getExecution = (id: string) =>
    sql.query<Execution, [string]>('SELECT * FROM executions WHERE id = ?').get(id)!;

  const beginExecution = sql.transaction((id: string, task: Task, slot: number) => {
    sql.run(
      `INSERT INTO executions (id, taskId, agentId, slotNo, provider, model, effort, status,
      workspacePath, startedAt, instructionRevision) VALUES (?, ?, ?, ?, ?, ?, ?, 'starting', ?, ?, ?)`,
      [
        id,
        task.id,
        task.agentId,
        slot,
        task.provider,
        task.model,
        task.effort,
        task.workspacePath,
        now(),
        getInstructionRevision(task.id),
      ],
    );
    setTaskStatus(task.id, 'running');
    return getExecution(id);
  });

  const setExecutionStatus = (
    id: string,
    status: Execution['status'],
    child?: { pid: number; identity: CliProcessIdentity | null },
  ) => {
    if (child)
      sql.run(
        'UPDATE executions SET status = ?, pid = ?, pidCommand = ?, pidStartedAt = ? WHERE id = ?',
        [status, child.pid, child.identity?.command ?? null, child.identity?.startedAt ?? null, id],
      );
    else sql.run('UPDATE executions SET status = ? WHERE id = ?', [status, id]);
  };

  /** Notes that a run was given every instruction so far, and returns that revision. */
  const markInstructionsGiven = (execution: Execution) => {
    const revision = getInstructionRevision(execution.taskId);
    sql.run('UPDATE executions SET instructionRevision = ? WHERE id = ?', [revision, execution.id]);
    return revision;
  };

  const finishExecution = sql.transaction(
    (
      execution: Execution,
      status: 'succeeded' | 'failed' | 'cancelled',
      summary: string | null,
      exitCode: number | null,
    ) => {
      const timestamp = now();
      sql.run(
        'UPDATE executions SET status = ?, finishedAt = ?, summary = ?, exitCode = ? WHERE id = ?',
        [status, timestamp, summary, exitCode, execution.id],
      );
      const approvals = expireApprovals(sql, execution.id, timestamp);
      return { task: finishTask(execution.taskId, status, summary, timestamp), approvals };
    },
  );

  /** Ends a run whose task goes on: it waits for subtasks or is queued for another run. */
  const continueTask = sql.transaction(
    (
      execution: Execution,
      status: 'succeeded' | 'failed',
      taskStatus: 'queued' | 'delegated',
      summary: string | null,
      exitCode: number | null,
    ) => {
      const timestamp = now();
      sql.run(
        'UPDATE executions SET status = ?, finishedAt = ?, summary = ?, exitCode = ? WHERE id = ?',
        [status, timestamp, summary, exitCode, execution.id],
      );
      const approvals = expireApprovals(sql, execution.id, timestamp);
      setTaskStatus(execution.taskId, taskStatus);
      return { approvals };
    },
  );

  const recover = sql.transaction(() => {
    const stale = sql
      .query<
        Execution & {
          instructionRevision: number;
          pidCommand: string | null;
          pidStartedAt: string | null;
        },
        []
      >(`SELECT * FROM executions WHERE status IN (${activeStatuses})`)
      .all();
    for (const execution of stale) {
      const { pid, pidCommand, pidStartedAt } = execution;
      if (pid && pidCommand && pidStartedAt && execution.provider !== 'demo') {
        try {
          const identity = readCliProcessIdentity(pid);
          if (identity?.command === pidCommand && identity.startedAt === pidStartedAt) {
            signalCliGroup(pid, 'SIGKILL');
          }
        } catch (error) {
          logServerError('Could not stop interrupted CLI process group', error);
        }
      }
      finishExecution(execution, 'failed', 'server_restarted', null);
      if (execution.instructionRevision !== getInstructionRevision(execution.taskId)) {
        retractCompletion(execution.taskId);
        reopenTask(execution.taskId);
      }
    }
  });

  const recordSessionId = (id: string, sessionId: string) => {
    sql.run('UPDATE executions SET sessionId = ? WHERE id = ?', [sessionId, id]);
  };

  const clearSessionId = (taskId: string, sessionId: string, executionId?: string) => {
    if (executionId) {
      sql.run(
        'UPDATE executions SET sessionId = NULL WHERE id = ? OR (taskId = ? AND sessionId = ?)',
        [executionId, taskId, sessionId],
      );
    } else {
      sql.run('UPDATE executions SET sessionId = NULL WHERE taskId = ? AND sessionId = ?', [
        taskId,
        sessionId,
      ]);
    }
  };

  /**
   * Returns the latest session ID for this task if every execution since it used the same
   * provider, model and workspace. A model switch breaks the chain so the new model starts fresh.
   */
  const findResumableSession = (execution: Execution) => {
    if (execution.provider === 'demo') return null;
    const prior = sql
      .query<
        {
          provider: ProviderKind;
          model: string;
          workspacePath: string;
          sessionId: string | null;
          instructionRevision: number;
          startedAt: string;
        },
        [string, string]
      >(
        `SELECT provider, model, workspacePath, sessionId, instructionRevision, startedAt
        FROM executions
        WHERE taskId = ? AND id != ?
        ORDER BY startedAt DESC, rowid DESC`,
      )
      .all(execution.taskId, execution.id);
    for (const row of prior) {
      if (
        row.provider !== execution.provider ||
        row.model !== execution.model ||
        row.workspacePath !== execution.workspacePath
      ) {
        return null;
      }
      if (row.sessionId) {
        return {
          sessionId: row.sessionId,
          instructionRevision: row.instructionRevision,
          startedAt: row.startedAt,
        };
      }
    }
    return null;
  };

  /**
   * Turns a session's running total into what `execution` used itself. Runs recorded before #190
   * hold running totals, whose sum exceeds the new total; the largest is the previous total then.
   */
  const withoutEarlierUsage = (
    execution: Execution,
    sessionId: string,
    total: ExecutionUsage,
  ): ExecutionUsage => {
    const earlier = sql
      .query<Pick<ExecutionUsage, 'inputTokens' | 'outputTokens'>, [string, string, string]>(
        `SELECT inputTokens, outputTokens FROM executions
        WHERE taskId = ? AND sessionId = ? AND id != ?`,
      )
      .all(execution.taskId, sessionId, execution.id);
    const own = (key: 'inputTokens' | 'outputTokens') => {
      const value = total[key];
      if (value === null) return null;
      const known = earlier.map((run) => run[key] ?? 0);
      const sum = known.reduce((acc, count) => acc + count, 0);
      return Math.max(0, value - (sum <= value ? sum : Math.max(...known)));
    };
    return { ...total, inputTokens: own('inputTokens'), outputTokens: own('outputTokens') };
  };

  return {
    withoutEarlierUsage,
    recordUsage: (id: string, usage: ExecutionUsage) => {
      sql.run('UPDATE executions SET inputTokens = ?, outputTokens = ?, costUsd = ? WHERE id = ?', [
        usage.inputTokens,
        usage.outputTokens,
        usage.costUsd,
        id,
      ]);
    },
    recordSessionId,
    clearSessionId,
    findResumableSession,
    getExecution,
    beginExecution,
    setExecutionStatus,
    markInstructionsGiven,
    finishExecution,
    continueTask,
    recover,
  };
};
