import type { Agent, AgentRole, Team } from '@agents-office-app/domain';

export type TeamGroup = Readonly<{ team: Team; agents: readonly Agent[] }>;

const ROLE_ORDER: Readonly<Record<AgentRole, number>> = {
  president: 0,
  dept_manager: 1,
  employee: 2,
};

/** Heading for the people outside every department: the president. */
export const NO_TEAM_GROUP: Team = Object.freeze({
  id: '',
  name: '社長',
  kind: 'executive',
  color: '#d97706',
  sortOrder: Number.MIN_SAFE_INTEGER,
});

/** One group per team, led by the president, who belongs to no department. */
export const groupAgentsByTeam = (
  teams: readonly Team[],
  agents: readonly Agent[],
): readonly TeamGroup[] => {
  const ordered = [...teams].sort((a, b) => a.sortOrder - b.sortOrder);
  const known = new Set(ordered.map((team) => team.id));
  for (const agent of agents) {
    if (agent.teamId === null || known.has(agent.teamId)) continue;
    known.add(agent.teamId);
    ordered.push({
      id: agent.teamId,
      name: agent.teamName ?? agent.teamId,
      kind: 'department',
      color: agent.avatarColor,
      sortOrder: Number.MAX_SAFE_INTEGER,
    });
  }
  const unaffiliated = agents.filter((agent) => agent.teamId === null);
  const groups = ordered.map((team) => ({
    team,
    agents: agents
      .filter((agent) => agent.teamId === team.id)
      .sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role]),
  }));
  return unaffiliated.length ? [{ team: NO_TEAM_GROUP, agents: unaffiliated }, ...groups] : groups;
};

/** New work goes to the agent the user named, otherwise to the president. */
export const getDefaultTargetAgentId = (
  agents: readonly Agent[],
  selectedId: string | null,
): string => {
  if (selectedId && agents.some((agent) => agent.id === selectedId)) return selectedId;
  return (agents.find((agent) => agent.role === 'president') ?? agents[0])?.id ?? '';
};
