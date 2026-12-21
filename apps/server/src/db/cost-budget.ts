import type { Database } from 'bun:sqlite';
import type { CostBudget, ExecutionUsage } from '@agents-office-app/domain';
import { readSettings } from './settings.ts';

const roundUsd = (n: number): number => Number(n.toFixed(9));

const USAGE_KEYS: readonly (keyof ExecutionUsage)[] = ['inputTokens', 'outputTokens', 'costUsd'];

/** Local calendar boundaries match the scheduler's clock, including DST. */
export const readCostBudget = (sql: Database, at = new Date()): CostBudget => {
  const day = new Date(at.getFullYear(), at.getMonth(), at.getDate()).toISOString();
  const month = new Date(at.getFullYear(), at.getMonth(), 1).toISOString();
  const until = at.toISOString();
  const rows = sql
    .query<
      ExecutionUsage & { agentId: string; at: string; finishedAt: string | null },
      [string, string]
    >(
      `SELECT agentId, inputTokens, outputTokens, costUsd, finishedAt, COALESCE(finishedAt, startedAt) AS at
       FROM executions WHERE COALESCE(finishedAt, startedAt) >= ?
       AND COALESCE(finishedAt, startedAt) <= ?`,
    )
    .all(month, until);
  const today = rows.filter((row) => row.at >= day);
  const total = (key: keyof ExecutionUsage) => {
    const known = today.flatMap((row) => (row[key] === null ? [] : [row[key]]));
    if (!known.length) return null;
    const sum = known.reduce((acc, value) => acc + value, 0);
    return key === 'costUsd' ? roundUsd(sum) : sum;
  };
  const todayUsage = {
    inputTokens: total('inputTokens'),
    outputTokens: total('outputTokens'),
    costUsd: total('costUsd'),
  };
  const monthlyCostUsd = roundUsd(rows.reduce((sum, row) => sum + (row.costUsd ?? 0), 0));
  const limits = readSettings(sql).costLimits;
  const blockedAgents: Record<string, string> = {};
  const dailyCostUsd = roundUsd(todayUsage.costUsd ?? 0);
  const officeReason =
    limits?.dailyUsd != null && dailyCostUsd >= limits.dailyUsd
      ? `1 日の費用上限 $${limits.dailyUsd} に達しました。`
      : limits?.monthlyUsd != null && monthlyCostUsd >= limits.monthlyUsd
        ? `月の費用上限 $${limits.monthlyUsd} に達しました。`
        : null;
  const activeAgentIds = new Set(
    sql
      .query<{ id: string }, []>('SELECT id FROM agents WHERE deletedAt IS NULL')
      .all()
      .map((row) => row.id),
  );
  for (const [agentId, limit] of Object.entries(limits?.agentDailyUsd ?? {})) {
    if (!activeAgentIds.has(agentId)) continue;
    const spent = roundUsd(
      today
        .filter((row) => row.agentId === agentId)
        .reduce((sum, row) => sum + (row.costUsd ?? 0), 0),
    );
    if (spent >= limit) blockedAgents[agentId] = `社員の 1 日の費用上限 $${limit} に達しました。`;
  }
  const finishedToday = today.filter((row) => row.finishedAt !== null);
  const todayPartial = USAGE_KEYS.some(
    (key) =>
      finishedToday.some((row) => row[key] !== null) &&
      finishedToday.some((row) => row[key] === null),
  );
  return {
    todayUsage,
    todayPartial,
    monthlyCostUsd,
    officeReason,
    blockedAgents,
  };
};
