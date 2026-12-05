import type { Agent } from '@agents-office-app/domain';

export type AgentRow = Agent & { deletedAt?: string | null };

export const publicAgent = (row: AgentRow): Agent => {
  const { deletedAt: _deletedAt, ...result } = row;
  return result;
};
