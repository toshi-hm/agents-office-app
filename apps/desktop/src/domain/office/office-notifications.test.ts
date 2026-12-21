import { describe, expect, test } from 'bun:test';
import type { OfficeSnapshot } from '@agents-office-app/domain';
import { createBudgetNotifier, type OfficeNotification } from './office-notifications.ts';

const makeSnapshot = (costBudget?: OfficeSnapshot['costBudget']): OfficeSnapshot =>
  ({
    agents: [{ id: 'agent-demo', displayName: 'デモ社員' }],
    costBudget,
  }) as unknown as OfficeSnapshot;

describe('createBudgetNotifier', () => {
  test('notifies once per pause and re-notifies after clearing', () => {
    const sent: OfficeNotification[] = [];
    const notify = createBudgetNotifier((n) => sent.push(n));

    const blocked = makeSnapshot({
      todayUsage: { inputTokens: 10, outputTokens: 5, costUsd: 5 },
      todayPartial: false,
      monthlyCostUsd: 5,
      officeReason: '1 日の費用上限 $5 に達しました。',
      blockedAgents: { 'agent-demo': '社員の 1 日の費用上限 $3 に達しました。' },
    });

    notify(blocked);
    notify(blocked);
    expect(sent).toHaveLength(2);
    expect(sent[0]).toMatchObject({
      kind: 'budget',
      title: 'オフィスの費用上限に達しました',
    });
    expect(sent[1]).toMatchObject({
      kind: 'budget',
      agentId: 'agent-demo',
      title: 'デモ社員の費用上限に達しました',
    });

    notify(
      makeSnapshot({
        todayUsage: { inputTokens: 10, outputTokens: 5, costUsd: 5 },
        todayPartial: false,
        monthlyCostUsd: 5,
        officeReason: null,
        blockedAgents: {},
      }),
    );
    notify(blocked);
    expect(sent).toHaveLength(4);
  });
});
