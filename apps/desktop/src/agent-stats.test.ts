import type { Execution } from '@agents-office-app/domain';
import { describe, expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { OfficeActions } from './application/actions/office-actions.ts';
import { AgentStatsCard } from './components/molecules/AgentStatsCard.tsx';
import { AgentInspectorBody } from './components/organisms/AgentInspectorBody.tsx';
import { summarizeAgentWork } from './domain/agent/agent-stats.ts';
import { agent, snapshot } from './test-fixtures.ts';

// Noon local time, so a day earlier or later stays within the same local day.
const NOW = new Date(2026, 11, 1, 12, 0, 0).getTime();
const daysAgo = (days: number) => new Date(NOW - days * 86_400_000).toISOString();

const run = (id: string, patch: Partial<Execution>): Execution => ({
  id,
  taskId: 't',
  agentId: 'a1',
  slotNo: 1,
  provider: 'demo',
  model: '',
  effort: 'medium',
  pid: null,
  status: 'succeeded',
  workspacePath: '/tmp',
  startedAt: daysAgo(0),
  finishedAt: daysAgo(0),
  inputTokens: null,
  outputTokens: null,
  costUsd: null,
  exitCode: 0,
  summary: null,
  ...patch,
});

const work = {
  succeeded: 5,
  failed: 1,
  cancelled: 1,
  lastCompletedAt: daysAgo(0),
  // Two successes today, one two days ago and one outside the week.
  recentCompletions: [daysAgo(9), daysAgo(2), daysAgo(0), daysAgo(0)],
};
const executions = [
  run('e1', {
    startedAt: new Date(NOW - 60_000).toISOString(),
    finishedAt: new Date(NOW).toISOString(),
  }),
  run('e2', {
    startedAt: new Date(NOW - 180_000).toISOString(),
    finishedAt: new Date(NOW).toISOString(),
  }),
  run('e3', { status: 'failed', startedAt: daysAgo(3), finishedAt: daysAgo(0) }),
  run('e4', { agentId: 'a2', startedAt: daysAgo(3), finishedAt: daysAgo(0) }),
  run('e5', { status: 'active', finishedAt: null }),
];

describe('agent work stats', () => {
  test('reports the recorded endings and the success rate without stopped work', () => {
    const stats = summarizeAgentWork(work, executions, 'a1', NOW);
    expect(stats.succeeded).toBe(5);
    expect(stats.failed).toBe(1);
    expect(stats.cancelled).toBe(1);
    expect(stats.successRate).toBe(83);
    expect(stats.lastCompletedAt).toBe(daysAgo(0));
  });

  test('averages only the agent’s successful runs', () => {
    expect(summarizeAgentWork(work, executions, 'a1', NOW).averageRunMs).toBe(120_000);
  });

  test('counts completions per local day for the last week, ending today', () => {
    const { daily } = summarizeAgentWork(work, executions, 'a1', NOW);
    expect(daily).toHaveLength(7);
    expect(daily.map(({ count }) => count)).toEqual([0, 0, 0, 0, 1, 0, 2]);
    expect(daily.at(-1)?.label).toBe('今日');
    expect(daily.at(-1)?.date).toBe('2026-12-01');
    expect(daily[0]?.date).toBe('2026-11-25');
    expect(daily[0]?.label).toBe('水');
  });

  test('an agent with no history has no rate or average', () => {
    const stats = summarizeAgentWork(undefined, [], 'a1', NOW);
    expect(stats.successRate).toBeNull();
    expect(stats.averageRunMs).toBeNull();
    expect(stats.lastCompletedAt).toBeNull();
    expect(stats.daily.every(({ count }) => count === 0)).toBe(true);
  });

  test('the card shows the counts and reads the chart out as numbers', () => {
    const stats = summarizeAgentWork(work, executions, 'a1', NOW);
    const html = renderToStaticMarkup(createElement(AgentStatsCard, { stats, now: NOW }));
    expect(html).toContain('実績');
    expect(html).toContain('83%');
    expect(html).toContain('2分0秒');
    expect(html).toContain('直近7日の完了 3件');
    expect(html).toContain('今日 2件');
  });

  test('the inspector still opens when an older server sends no record', () => {
    const noop = () => {};
    const actions: OfficeActions = {
      select: noop,
      openTask: noop,
      decide: noop,
      stopTask: noop,
      archiveTask: noop,
      retryTask: noop,
      resumeTask: noop,
      taskChanges: async () => [],
      sendReservation: () => {},
      cancelReservation: () => {},
      instructTask: async () => true,
      assign: async () => true,
      openTaskModal: noop,
      openAgentModal: noop,
      openSettingsModal: noop,
      openWorktreesModal: noop,
      deleteAgent: noop,
      openInFinder: noop,
      openInTerminal: noop,
      runDemo: noop,
      isBusy: () => false,
    };
    const { agentWork: _omitted, ...older } = snapshot();
    const html = renderToStaticMarkup(
      createElement(AgentInspectorBody, {
        snapshot: older,
        agent: agent('a1'),
        taskId: null,
        logs: [],
        actions,
      }),
    );
    expect(html).toContain('実績');
    expect(html).toContain('まだありません');
  });
});

test('counts only the selected agent’s last seven local days and distinguishes missing usage from zero', () => {
  const stats = summarizeAgentWork(
    undefined,
    [
      run('a', { finishedAt: daysAgo(6), inputTokens: 123, outputTokens: 0, costUsd: 0.001 }),
      run('b', { finishedAt: daysAgo(7), inputTokens: 456 }),
      run('c', { agentId: 'other', inputTokens: 789 }),
      run('d', {}),
    ],
    'a1',
    NOW,
  );
  expect(renderToStaticMarkup(createElement(AgentStatsCard, { stats, now: NOW }))).toContain(
    '入力 123（一部不明） / 出力 0（一部不明） / 費用 $0.001（一部不明）',
  );
});
