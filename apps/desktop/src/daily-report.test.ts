import { expect, test } from 'bun:test';
import { buildDailyReport, dailyReportMarkdown } from './domain/task/daily-report.ts';
import { agent, snapshot, task } from './test-fixtures.ts';

const day = new Date(2026, 11, 1);
const at = (seconds: number) => new Date(day.getTime() + seconds * 1000).toISOString();

test('groups terminal tasks by employee and local completion date, with current approvals separate', () => {
  const report = buildDailyReport(
    snapshot({
      agents: [agent('a1', { displayName: '佐藤' }), agent('a2', { displayName: '鈴木' })],
      tasks: [
        task('1', {
          status: 'succeeded',
          createdAt: at(-30),
          completedAt: at(0),
          resultSummary: '一行目\n二行目\n三行目\n四行目',
        }),
        task('2', {
          status: 'failed',
          agentId: 'a2',
          completedAt: at(86399),
          errorMessage: '接続エラー',
        }),
        task('3', { status: 'cancelled', completedAt: at(60) }),
        task('4', { status: 'succeeded', completedAt: at(-1) }),
        task('5', { status: 'failed', completedAt: at(86400) }),
        task('6', { status: 'waiting_approval' }),
        task('7'),
      ],
    }),
    day,
  );
  expect(
    report.groups.map((group) => [group.name, group.entries.map((entry) => entry.title)]),
  ).toEqual([
    ['佐藤', ['仕事1', '仕事3']],
    ['鈴木', ['仕事2']],
  ]);
  const text = dailyReportMarkdown(report);
  expect(text).toContain('# 日報 2026-12-01');
  expect(text).toContain('【完了】仕事1（所要 30秒）');
  expect(text).toContain('三行目');
  expect(text).not.toContain('四行目');
  expect(text).toContain('接続エラー');
  expect(text).toContain('【停止済み】');
  expect(text).not.toContain('費用');
  expect(text).toContain('## 現在の承認待ち\n\n- 佐藤：仕事6');
});

test('includes usage only for the reported task and handles empty days', () => {
  const run = {
    ...task('e'),
    taskId: '1',
    status: 'succeeded' as const,
    slotNo: null,
    pid: null,
    startedAt: at(0),
    finishedAt: at(60),
    exitCode: 0,
    summary: null,
    inputTokens: 20,
    outputTokens: 5,
    costUsd: 0.01,
  };
  const data = snapshot({
    tasks: [task('1', { status: 'succeeded', completedAt: at(60) })],
    executions: [run, { ...run, id: 'e2', taskId: '2' }],
  });
  expect(dailyReportMarkdown(buildDailyReport(data, day))).toContain(
    '入力 20 / 出力 5 / 費用 $0.01',
  );
  expect(dailyReportMarkdown(buildDailyReport(data, new Date(at(-1))))).toContain(
    'この日に終了した仕事はありません。',
  );
});
