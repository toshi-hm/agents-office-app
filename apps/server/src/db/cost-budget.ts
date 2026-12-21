import type { Database } from 'bun:sqlite';
import type { CostBudget, ExecutionUsage } from '@agents-office-app/domain';
import { readSettings } from './settings.ts';

/** Local calendar boundaries match the scheduler's clock, including DST. */
export const readCostBudget = (sql: Database, at = new Date()): CostBudget => {
  const day = new Date(at.getFullYear(), at.getMonth(), at.getDate()).toISOString();
  const month = new Date(at.getFullYear(), at.getMonth(), 1).toISOString();
  const until = at.toISOString();
  const rows = sql
    .query<ExecutionUsage & { agentId: string; at: string }, [string, string]>(
      `SELECT agentId, inputTokens, outputTokens, costUsd, COALESCE(finishedAt, startedAt) AS at
       FROM executions WHERE COALESCE(finishedAt, startedAt) >= ?
       AND COALESCE(finishedAt, startedAt) <= ?`,
    )
    .all(month, until);
  const today = rows.filter((row) => row.at >= day);
  const total = (key: keyof ExecutionUsage) => {
    const known = today.flatMap((row) => (row[key] === null ? [] : [row[key]]));
    return known.length ? known.reduce((sum, value) => sum + value, 0) : null;
  };
  const todayUsage = {
    inputTokens: total('inputTokens'),
    outputTokens: total('outputTokens'),
    costUsd: total('costUsd'),
  };
  const monthlyCostUsd = rows.reduce((sum, row) => sum + (row.costUsd ?? 0), 0);
  const limits = readSettings(sql).costLimits;
  const blockedAgents: Record<string, string> = {};
  const dailyCostUsd = todayUsage.costUsd ?? 0;
  const officeReason =
    limits?.dailyUsd != null && dailyCostUsd >= limits.dailyUsd
      ? `1 日の費用上限 $${limits.dailyUsd} に達しました。`
      : limits?.monthlyUsd != null && monthlyCostUsd >= limits.monthlyUsd
        ? `月の費用上限 $${limits.monthlyUsd} に達しました。`
        : null;
  for (const [agentId, limit] of Object.entries(limits?.agentDailyUsd ?? {})) {
    const spent = today
      .filter((row) => row.agentId === agentId)
      .reduce((sum, row) => sum + (row.costUsd ?? 0), 0);
    if (spent >= limit) blockedAgents[agentId] = `社員の 1 日の費用上限 $${limit} に達しました。`;
  }
  return {
    todayUsage,
    todayPartial: today.some((row) =>
      ['inputTokens', 'outputTokens', 'costUsd'].some(
        (key) => row[key as keyof ExecutionUsage] === null,
      ),
    ),
    monthlyCostUsd,
    officeReason,
    blockedAgents,
  };
};
