import type { Agent } from '../types/agent.ts';

/**
 * Who `agent` may hand work to: the president reaches every department head and their own team,
 * a department head reaches their team's staff. The demo simulator never receives real work.
 */
export const getDelegates = (agent: Agent, agents: readonly Agent[]): readonly Agent[] =>
  agents.filter((other) => {
    if (other.id === agent.id || other.provider === 'demo' || other.role === 'president') return false;
    if (agent.role === 'president') {
      return other.role === 'dept_manager' || other.teamId === agent.teamId;
    }
    return agent.role === 'dept_manager' && other.role === 'employee' && other.teamId === agent.teamId;
  });
