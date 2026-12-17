import type { Database } from 'bun:sqlite';
import { composeRelayPrompt, shouldStartRelay } from '@agents-office-app/domain';
import type { Agent, RelayStep, Task } from '@agents-office-app/domain';
import type { createTaskQueries } from './tasks.ts';

type TaskQueries = ReturnType<typeof createTaskQueries>;

type RelayRow = { taskId: string; steps: string; nextTaskId: string | null };

/** The requests to make after a request succeeds, kept so a restart does not lose them. */
export const createRelayQueries = (
  sql: Database,
  {
    createTask,
    getTaskScope,
    getWorktrees,
    saveWorktrees,
  }: Pick<TaskQueries, 'createTask' | 'getTaskScope' | 'getWorktrees' | 'saveWorktrees'>,
  getResult: (taskId: string) => string,
  requireAgent: (id: string) => Agent,
) => {
  const getRelay = (taskId: string): Task['relay'] => {
    const row = sql
      .query<RelayRow, [string]>('SELECT * FROM task_relays WHERE taskId = ?')
      .get(taskId);
    return row ? { steps: JSON.parse(row.steps) as RelayStep[], nextTaskId: row.nextTaskId } : null;
  };

  /**
   * Makes the next request of a finished one, at most once. Runs inside the transaction that
   * records the finish, so the next request exists exactly when the success does.
   */
  const startRelay = sql.transaction((task: Task): Task | null => {
    const relay = getRelay(task.id);
    if (!relay || !shouldStartRelay({ status: task.status, relay })) return null;
    const [step, ...rest] = relay.steps;
    const next = createTask({
      agentId: step!.agentId,
      title: step!.prompt.trim().split('\n')[0]!.slice(0, 40),
      prompt: composeRelayPrompt(step!.prompt, getResult(task.id) || task.resultSummary || ''),
      projectId: task.projectId ?? null,
      // A project's folders (and worktrees) stay with the work; otherwise the agent's own apply.
      ...(task.projectId ? { workspacePath: task.workspacePath, ...getTaskScope(task.id) } : {}),
      relay: rest,
    });
    const trees = getWorktrees(task.id);
    if (trees.length) saveWorktrees(next.id, trees);
    sql.run('UPDATE task_relays SET nextTaskId = ? WHERE taskId = ?', [next.id, task.id]);
    return next;
  });

  /**
   * Moves an unstarted relay onto a retry, so reopening the failed request cannot start the next
   * step a second time. Already-started relays stay with the request that handed them on.
   */
  const transferRelay = (fromTaskId: string, toTaskId: string): boolean => {
    const row = sql
      .query<Pick<RelayRow, 'steps' | 'nextTaskId'>, [string]>(
        'SELECT steps, nextTaskId FROM task_relays WHERE taskId = ?',
      )
      .get(fromTaskId);
    if (!row || row.nextTaskId) return false;
    const steps = JSON.parse(row.steps) as RelayStep[];
    for (const step of steps) requireAgent(step.agentId);
    const result = sql.run(
      'UPDATE task_relays SET taskId = ? WHERE taskId = ? AND nextTaskId IS NULL',
      [toTaskId, fromTaskId],
    );
    return result.changes > 0;
  };

  return { getRelay, startRelay, transferRelay };
};

/** Saves what to hand on once the task succeeds. Called from `createTask`. */
export const saveRelay = (sql: Database, taskId: string, steps: readonly RelayStep[]) => {
  if (!steps.length) return;
  sql.run('INSERT INTO task_relays (taskId, steps) VALUES (?, ?)', [
    taskId,
    JSON.stringify(steps.map(({ agentId, prompt }) => ({ agentId, prompt }))),
  ]);
};
