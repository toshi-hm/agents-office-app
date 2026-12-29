import type { Agent } from '../types/agent.ts';
import type { DelegationPlanItem } from '../types/execution.ts';

export const MAX_DELEGATIONS = 8;

/**
 * Who `agent` may hand work to. The president belongs to no department and routes work to the
 * department heads; a department without a head is reached through its staff directly. A head
 * reaches their own team's staff. The demo simulator never receives real work, so a head it plays
 * does not count as one.
 */
export const getDelegates = (agent: Agent, agents: readonly Agent[]): readonly Agent[] => {
  const headedTeams = new Set(
    agents
      .filter((other) => other.role === 'dept_manager' && other.provider !== 'demo')
      .map((other) => other.teamId),
  );
  return agents.filter((other) => {
    if (other.id === agent.id || other.provider === 'demo' || other.role === 'president')
      return false;
    if (agent.role === 'president') {
      return other.role === 'dept_manager' || !headedTeams.has(other.teamId);
    }
    return (
      agent.role === 'dept_manager' && other.role === 'employee' && other.teamId === agent.teamId
    );
  });
};

export const serializeDelegationPlan = (items: readonly DelegationPlanItem[]): string =>
  JSON.stringify(items);

export const parseDelegationPlan = (detail: string): readonly DelegationPlanItem[] | null => {
  try {
    const parsed: unknown = JSON.parse(detail);
    if (!Array.isArray(parsed)) return null;
    const items: DelegationPlanItem[] = [];
    for (const entry of parsed) {
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return null;
      const record = entry as Record<string, unknown>;
      if (
        typeof record.to !== 'string' ||
        typeof record.title !== 'string' ||
        typeof record.instructions !== 'string'
      ) {
        return null;
      }
      items.push({ to: record.to, title: record.title, instructions: record.instructions });
    }
    return items;
  } catch {
    return null;
  }
};
