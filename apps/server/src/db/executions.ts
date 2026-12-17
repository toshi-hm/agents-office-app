import type { Database } from 'bun:sqlite';
import type { Execution, ExecutionUsage, Task } from '@agents-office-app/domain';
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

  return {
    recordUsage: (id: string, usage: ExecutionUsage) => {
      sql.run('UPDATE executions SET inputTokens = ?, outputTokens = ?, costUsd = ? WHERE id = ?', [
        usage.inputTokens,
        usage.outputTokens,
        usage.costUsd,
        id,
      ]);
    },
    getExecution,
    beginExecution,
    setExecutionStatus,
    finishExecution,
    continueTask,
    recover,
  };
};
