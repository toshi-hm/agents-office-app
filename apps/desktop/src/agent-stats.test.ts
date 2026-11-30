import type { Execution } from '@agents-office-app/domain';
import { describe, expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AgentStatsCard } from './components/molecules/AgentStatsCard.tsx';
import { summarizeAgentWork } from './lib/view/agent-stats.ts';
import { task } from './test-fixtures.ts';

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
  exitCode: 0,
  summary: null,
  ...patch,
});

const tasks = [
  task('done-today', { status: 'succeeded', completedAt: daysAgo(0) }),
  task('done-today-2', { status: 'succeeded', completedAt: daysAgo(0), archivedAt: daysAgo(0) }),
  task('done-2', { status: 'succeeded', completedAt: daysAgo(2) }),
  task('done-old', { status: 'succeeded', completedAt: daysAgo(30) }),
  task('failed', { status: 'failed', completedAt: daysAgo(1) }),
  task('stopped', { status: 'cancelled', completedAt: daysAgo(1) }),
  task('running', { status: 'running' }),
  task('other', { status: 'succeeded', completedAt: daysAgo(0), agentId: 'a2' }),
];
const executions = [
  run('e1', { startedAt: new Date(NOW - 60_000).toISOString(), finishedAt: new Date(NOW).toISOString() }),
  run('e2', { startedAt: new Date(NOW - 180_000).toISOString(), finishedAt: new Date(NOW).toISOString() }),
  run('e3', { status: 'failed', startedAt: daysAgo(3), finishedAt: daysAgo(0) }),
  run('e4', { agentId: 'a2', startedAt: daysAgo(3), finishedAt: daysAgo(0) }),
  run('e5', { status: 'active', finishedAt: null }),
];

describe('agent work stats', () => {
  test('counts finished work of the agent, archived included', () => {
    const stats = summarizeAgentWork(tasks, executions, 'a1', NOW);
    expect(stats.succeeded).toBe(4);
    expect(stats.failed).toBe(1);
    expect(stats.cancelled).toBe(1);
    expect(stats.successRate).toBe(80);
    expect(stats.lastCompletedAt).toBe(daysAgo(0));
  });

  test('averages only the agent’s successful runs', () => {
    expect(summarizeAgentWork(tasks, executions, 'a1', NOW).averageRunMs).toBe(120_000);
  });

  test('counts completions per local day for the last week, ending today', () => {
    const { daily } = summarizeAgentWork(tasks, executions, 'a1', NOW);
    expect(daily).toHaveLength(7);
    expect(daily.map(({ count }) => count)).toEqual([0, 0, 0, 0, 1, 0, 2]);
    expect(daily.at(-1)?.label).toBe('今日');
    expect(daily.at(-1)?.date).toBe('2026-12-01');
    expect(daily[0]?.date).toBe('2026-11-25');
    expect(daily[0]?.label).toBe('水');
  });

  test('an agent with no history has no rate or average', () => {
    const stats = summarizeAgentWork([], [], 'a1', NOW);
    expect(stats.successRate).toBeNull();
    expect(stats.averageRunMs).toBeNull();
    expect(stats.lastCompletedAt).toBeNull();
    expect(stats.daily.every(({ count }) => count === 0)).toBe(true);
  });

  test('the card shows the counts and reads the chart out as numbers', () => {
    const html = renderToStaticMarkup(createElement(AgentStatsCard, {
      agentId: 'a1', tasks, executions, now: NOW,
    }));
    expect(html).toContain('実績');
    expect(html).toContain('80%');
    expect(html).toContain('2分0秒');
    expect(html).toContain('直近7日の完了 3件');
    expect(html).toContain('今日 2件');
  });
});
