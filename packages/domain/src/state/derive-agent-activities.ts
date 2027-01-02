import type {
  Agent,
  AgentActivity,
  ApprovalRequest,
  Execution,
  ExternalSession,
  Task,
} from '../types/index.ts';
import { ACTIVE_EXECUTION_STATUSES } from './active-statuses.ts';
import { matchExternalSessions } from './match-external-sessions.ts';

const RECENT_ERROR_WINDOW_MS = 5 * 60_000;

export type AgentStates = Readonly<{
  activities: Readonly<Record<string, AgentActivity>>;
  /** The external CLI session behind each agent marked `external`. */
  externalSessions: Readonly<Record<string, ExternalSession>>;
}>;

export const deriveAgentStates = (
  agents: readonly Agent[],
  executions: readonly Execution[],
  approvals: readonly ApprovalRequest[],
  tasks: readonly Task[],
  externalSessions: readonly ExternalSession[],
): AgentStates => {
  const result: Record<string, AgentActivity> = {};
  const idleCandidates: Agent[] = [];

  for (const agent of agents) {
    if (approvals.some((a) => a.agentId === agent.id && a.status === 'pending')) {
      result[agent.id] = 'waiting_approval';
      continue;
    }

    const activeExec = executions.find(
      (e) => e.agentId === agent.id && ACTIVE_EXECUTION_STATUSES.has(e.status),
    );
    if (activeExec) {
      result[agent.id] =
        activeExec.status === 'waiting_approval'
          ? 'waiting_approval'
          : activeExec.status === 'reserved' || activeExec.status === 'starting'
            ? 'starting'
            : 'working';
      continue;
    }

    // A follow-up runs an older request again, so the newest request is not always the last one run.
    const latestTask = tasks
      .filter((t) => t.agentId === agent.id)
      .reduce<Task | undefined>(
        (latest, t) => (latest && latest.updatedAt >= t.updatedAt ? latest : t),
        undefined,
      );
    if (latestTask?.status === 'failed') {
      const failedAt = Date.parse(latestTask.updatedAt);
      if (Number.isFinite(failedAt) && Date.now() - failedAt < RECENT_ERROR_WINDOW_MS) {
        result[agent.id] = 'error';
        continue;
      }
    }

    result[agent.id] = 'idle';
    if (agent.provider !== 'demo') idleCandidates.push(agent);
  }

  const matched = matchExternalSessions(idleCandidates, externalSessions);
  for (const agentId of matched.keys()) {
    result[agentId] = 'external';
  }

  return Object.freeze({
    activities: Object.freeze(result),
    externalSessions: Object.freeze(Object.fromEntries(matched)),
  });
};

export const deriveAgentActivities = (
  ...args: Parameters<typeof deriveAgentStates>
): Readonly<Record<string, AgentActivity>> => deriveAgentStates(...args).activities;
