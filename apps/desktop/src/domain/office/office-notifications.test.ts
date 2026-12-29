import { describe, expect, test } from 'bun:test';
import type { OfficeSnapshot, TaskSchedule } from '@agents-office-app/domain';
import {
  createBudgetNotifier,
  snapshotNotifications,
  type OfficeNotification,
} from './office-notifications.ts';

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

describe('skipped weekly requests (#192)', () => {
  const minute = (value: number) => new Date(2026, 11, 1, 12, value).toISOString();
  const missed = (id: string, patch: Partial<TaskSchedule> = {}) =>
    ({
      id,
      title: `定期${id}`,
      missedAt: new Date(2026, 11, 1, 9).toISOString(),
      missedNoticedAt: minute(10),
      lastRunAt: null,
      lastTaskId: null,
      ...patch,
    }) as TaskSchedule;
  const office = (observedAt: string, schedules: TaskSchedule[] = []) =>
    ({ agents: [], approvals: [], tasks: [], schedules, observedAt }) as unknown as OfficeSnapshot;
  const news = (previous: OfficeSnapshot | null, next: OfficeSnapshot) =>
    snapshotNotifications(previous, next).map(([, notification]) => notification);

  test('are told together, once', () => {
    const next = office(minute(11), [missed('1'), missed('2')]);
    expect(news(office(minute(9)), next)).toEqual([
      {
        kind: 'schedule',
        title: '定期依頼を2件送れませんでした',
        body: '「定期1」ほか1件。「定期依頼」の一覧から今すぐ依頼できます。',
      },
    ]);
    expect(news(next, office(minute(12), [missed('1'), missed('2')]))).toEqual([]);
  });

  test('are told on launch only when just noticed, and not once sent', () => {
    expect(news(null, office(minute(11), [missed('1')]))).toHaveLength(1);
    expect(news(null, office(minute(30), [missed('1')]))).toEqual([]);
    const sent = missed('1', { lastRunAt: minute(10), lastTaskId: 't1' });
    expect(news(office(minute(9)), office(minute(11), [sent]))).toEqual([]);
  });

  test('requests that failed at their time tell why, once; one sent by hand does not (#238)', () => {
    const failed = (id: string, patch: Partial<TaskSchedule> = {}) =>
      missed(id, {
        missedAt: null,
        missedNoticedAt: null,
        runAt: null,
        lastRunAt: minute(10),
        lastScheduledAt: minute(10),
        lastError: 'プロジェクトが見つかりません',
        ...patch,
      });
    const schedules = [
      failed('1'),
      failed('2', { runAt: minute(10) }),
      failed('3', { lastScheduledAt: null }),
    ];
    const next = office(minute(11), schedules);
    // The previous snapshot was made in the same millisecond, just before the failure.
    expect(news(office(minute(10)), next)).toEqual([
      {
        kind: 'schedule',
        title: '定期依頼を送れませんでした',
        body: '「定期1」: プロジェクトが見つかりません',
      },
      {
        kind: 'schedule',
        title: '予約した依頼を送れませんでした',
        body: '「定期2」: プロジェクトが見つかりません',
      },
    ]);
    expect(news(next, office(minute(12), schedules))).toEqual([]);
    expect(news(null, office(minute(30), schedules))).toEqual([]);
  });
});
