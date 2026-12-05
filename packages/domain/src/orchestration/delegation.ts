import type { Agent } from '../types/agent.ts';

/**
 * Who `agent` may hand work to. The president belongs to no department and routes work to the
 * department heads; a department without a head is reached through its staff directly. A head
 * reaches their own team's staff. The demo simulator never receives real work.
 */
export const getDelegates = (agent: Agent, agents: readonly Agent[]): readonly Agent[] => {
  const headedTeams = new Set(
    agents.filter((other) => other.role === 'dept_manager').map((other) => other.teamId),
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
