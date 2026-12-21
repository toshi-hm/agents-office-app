import { expect, test } from 'bun:test';
import type { Execution, TaskCompletion } from '@agents-office-app/domain';
import { buildDailyReport, dailyReportMarkdown } from './domain/task/daily-report.ts';
import { agent, snapshot, task } from './test-fixtures.ts';

const day = new Date(2026, 11, 1);
const nextDay = new Date(2026, 11, 2);
const at = (seconds: number, base: Date = day) =>
  new Date(base.getTime() + seconds * 1000).toISOString();

const execution = (id: string, taskId: string, patch: Partial<Execution> = {}): Execution => ({
  id,
  taskId,
  agentId: 'a1',
  slotNo: null,
  provider: 'demo',
  model: '',
  effort: 'medium',
  pid: null,
  status: 'succeeded',
  workspacePath: '/tmp/work',
  startedAt: at(0),
  finishedAt: at(60),
  exitCode: 0,
  summary: null,
  inputTokens: null,
  outputTokens: null,
  costUsd: null,
  ...patch,
});

const completion = (
  id: number,
  taskId: string,
  completedAt: string,
  patch: Partial<TaskCompletion> = {},
): TaskCompletion => ({
  id,
  taskId,
  agentId: 'a1',
  status: 'succeeded',
  completedAt,
  ...patch,
});

test('localizes saved failures from executions and task fallbacks in Markdown', () => {
  const errors = [
    'server_restarted',
    'Could not start claude in /tmp/work: Executable not found on PATH. Check the CLI installation and workspace path.',
    'agy exited with code 17. Check that agy is installed, signed in, and supports --print in this workspace.',
  ];
  for (const error of errors) {
    for (const hasExecution of [false, true]) {
      const report = buildDailyReport(
        snapshot({
          agents: [agent('a1')],
          tasks: [task('t1', { status: 'failed', completedAt: at(60), errorMessage: error })],
          executions: hasExecution
            ? [execution('e1', 't1', { status: 'failed', summary: error })]
            : [],
        }),
        day,
      );
      const text = dailyReportMarkdown(report);
      expect(text).not.toContain(error);
      expect(text).toContain(error === 'server_restarted' ? 'もう一度依頼' : 'CLI');
    }
  }
});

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
      executions: [
        execution('e1', '1', {
          startedAt: at(-30),
          finishedAt: at(0),
          summary: '一行目\n二行目\n三行目\n四行目',
        }),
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
  expect(text).toContain('- 【完了】仕事1（所要 30秒）');
  expect(text).toContain('三行目');
  expect(text).not.toContain('四行目');
  expect(text).toContain('接続エラー');
  expect(text).toContain('- 【停止済み】仕事3');
  expect(text).not.toContain('仕事3（所要');
  expect(text).not.toContain('費用');
  expect(text).toContain('## 現在の承認待ち\n\n- 佐藤：仕事6');
});

test('includes usage only for the reported task and handles empty days', () => {
  const run = execution('e1', '1', {
    startedAt: at(0),
    finishedAt: at(60),
    inputTokens: 20,
    outputTokens: 5,
    costUsd: 0.01,
  });
  const data = snapshot({
    tasks: [task('1', { status: 'succeeded', completedAt: at(60) })],
    executions: [run, { ...run, id: 'e2', taskId: '2' }],
    taskCompletions: [completion(1, '1', at(60))],
  });
  expect(dailyReportMarkdown(buildDailyReport(data, day))).toContain(
    '入力 20 / 出力 5 / 費用 $0.01',
  );
  expect(dailyReportMarkdown(buildDailyReport(data, new Date(at(-1))))).toContain(
    'この日に終了した仕事はありません。',
  );
});

test('keeps day-1 completion when reopened on day 2 and avoids inflating day-2 duration', () => {
  const monStart = at(10 * 3600);
  const monDone = at(10 * 3600 + 180);
  const tueStart = at(11 * 3600, nextDay);
  const tueDone = at(11 * 3600 + 300, nextDay);

  const monRun = execution('e-mon', 't1', {
    startedAt: monStart,
    finishedAt: monDone,
    summary: '月曜の完了メモ',
    inputTokens: 100,
    outputTokens: 50,
    costUsd: 0.02,
  });
  const tueRun = execution('e-tue', 't1', {
    startedAt: tueStart,
    finishedAt: tueDone,
    summary: '火曜の追加対応メモ',
    inputTokens: 300,
    outputTokens: 80,
    costUsd: 0.05,
  });

  // While reopened and still running on Tuesday (tasks.completedAt is null).
  const whileReopened = snapshot({
    agents: [agent('a1', { displayName: '佐藤' })],
    tasks: [
      task('t1', {
        title: 'API設計',
        status: 'running',
        createdAt: monStart,
        completedAt: null,
        resultSummary: null,
      }),
    ],
    executions: [monRun],
    taskCompletions: [completion(1, 't1', monDone)],
  });
  const monWhileReopened = dailyReportMarkdown(buildDailyReport(whileReopened, day));
  expect(monWhileReopened).toContain('- 【完了】API設計（所要 3分0秒）');
  expect(monWhileReopened).toContain('入力 100 / 出力 50 / 費用 $0.02');
  expect(monWhileReopened).toContain('月曜の完了メモ');

  // After Tuesday finishes too.
  const afterBoth = snapshot({
    agents: [agent('a1', { displayName: '佐藤' })],
    tasks: [
      task('t1', {
        title: 'API設計',
        status: 'succeeded',
        createdAt: monStart,
        completedAt: tueDone,
        resultSummary: '火曜の追加対応メモ',
      }),
    ],
    executions: [tueRun, monRun],
    taskCompletions: [completion(1, 't1', monDone), completion(2, 't1', tueDone)],
  });
  const monText = dailyReportMarkdown(buildDailyReport(afterBoth, day));
  expect(monText).toContain('- 【完了】API設計（所要 3分0秒）');
  expect(monText).toContain('入力 100 / 出力 50 / 費用 $0.02');
  expect(monText).toContain('月曜の完了メモ');
  expect(monText).not.toContain('火曜の追加対応メモ');

  const tueText = dailyReportMarkdown(buildDailyReport(afterBoth, nextDay));
  expect(tueText).toContain('- 【完了】API設計（所要 5分0秒）');
  expect(tueText).not.toContain('25時間');
  expect(tueText).toContain('入力 300 / 出力 80 / 費用 $0.05');
  expect(tueText).toContain('火曜の追加対応メモ');
  expect(tueText).not.toContain('月曜の完了メモ');
});

test('sums only execution runtimes across multiple runs before a single completion', () => {
  const data = snapshot({
    tasks: [
      task('t1', {
        status: 'succeeded',
        createdAt: at(3600),
        completedAt: at(3600 + 900),
      }),
    ],
    executions: [
      execution('e1', 't1', {
        startedAt: at(3600),
        finishedAt: at(3600 + 120),
        summary: '前半',
        inputTokens: 10,
        outputTokens: 5,
        costUsd: 0.01,
      }),
      // 10-minute wait gap between executions is excluded.
      execution('e2', 't1', {
        startedAt: at(3600 + 720),
        finishedAt: at(3600 + 900),
        summary: '後半完了',
        inputTokens: 30,
        outputTokens: 15,
        costUsd: 0.03,
      }),
    ],
    taskCompletions: [completion(1, 't1', at(3600 + 900))],
  });
  const text = dailyReportMarkdown(buildDailyReport(data, day));
  expect(text).toContain('- 【完了】仕事t1（所要 5分0秒）');
  expect(text).toContain('入力 40 / 出力 20 / 費用 $0.04');
  expect(text).toContain('後半完了');
  expect(text).not.toContain('前半');
});

test('reports two separate completions of the same task on the same day without double-counting', () => {
  const firstDone = at(3600 + 120);
  const secondDone = at(7200 + 180);
  const data = snapshot({
    tasks: [
      task('t1', {
        status: 'succeeded',
        createdAt: at(3600),
        completedAt: secondDone,
        resultSummary: '2回目の結果',
      }),
    ],
    executions: [
      execution('e2', 't1', {
        startedAt: at(7200),
        finishedAt: secondDone,
        summary: '2回目の結果',
        inputTokens: 200,
        outputTokens: 40,
        costUsd: 0.04,
      }),
      execution('e1', 't1', {
        startedAt: at(3600),
        finishedAt: firstDone,
        summary: '1回目の結果',
        inputTokens: 50,
        outputTokens: 10,
        costUsd: 0.01,
      }),
    ],
    taskCompletions: [completion(1, 't1', firstDone), completion(2, 't1', secondDone)],
  });
  const report = buildDailyReport(data, day);
  expect(report.groups[0]?.entries).toEqual([
    {
      title: '仕事t1',
      status: '完了',
      summary: ['1回目の結果'],
      duration: '2分0秒',
      usage: '入力 50 / 出力 10 / 費用 $0.01',
    },
    {
      title: '仕事t1',
      status: '完了',
      summary: ['2回目の結果'],
      duration: '3分0秒',
      usage: '入力 200 / 出力 40 / 費用 $0.04',
    },
  ]);
});

test('counts a midnight-spanning execution on the completion day with its full runtime', () => {
  const start = at(23 * 3600 + 55 * 60);
  const done = at(5 * 60, nextDay);
  const data = snapshot({
    tasks: [task('t1', { status: 'succeeded', createdAt: start, completedAt: done })],
    executions: [
      execution('e1', 't1', { startedAt: start, finishedAt: done, summary: '深夜完了' }),
    ],
    taskCompletions: [completion(1, 't1', done)],
  });
  expect(buildDailyReport(data, day).groups).toEqual([]);
  const tueText = dailyReportMarkdown(buildDailyReport(data, nextDay));
  expect(tueText).toContain('- 【完了】仕事t1（所要 10分0秒）');
  expect(tueText).toContain('深夜完了');
});

test('counts a delegated run that finished before midnight toward the next-day completion (#143)', () => {
  const monStart = at(23 * 3600 + 30 * 60);
  const monDelegated = at(23 * 3600 + 40 * 60);
  const tueStart = at(10 * 60, nextDay);
  const tueDone = at(20 * 60, nextDay);
  const data = snapshot({
    tasks: [task('t1', { status: 'succeeded', createdAt: monStart, completedAt: tueDone })],
    executions: [
      execution('e1', 't1', {
        startedAt: monStart,
        finishedAt: monDelegated,
        status: 'succeeded',
        summary: '振り分け',
        inputTokens: 10,
        outputTokens: 5,
        costUsd: 0.01,
      }),
      execution('e2', 't1', {
        startedAt: tueStart,
        finishedAt: tueDone,
        summary: 'まとめ完了',
        inputTokens: 30,
        outputTokens: 15,
        costUsd: 0.03,
      }),
    ],
    taskCompletions: [completion(1, 't1', tueDone)],
  });
  expect(buildDailyReport(data, day).groups).toEqual([]);
  const tueText = dailyReportMarkdown(buildDailyReport(data, nextDay));
  expect(tueText).toContain('- 【完了】仕事t1（所要 20分0秒）');
  expect(tueText).toContain('入力 40 / 出力 20 / 費用 $0.04');
  expect(tueText).toContain('まとめ完了');
});

test('omits duration when a reopened task is cancelled while queued on day 2', () => {
  const monStart = at(10 * 3600);
  const monDone = at(10 * 3600 + 60);
  const tueCancelled = at(11 * 3600, nextDay);
  const data = snapshot({
    tasks: [
      task('t1', {
        status: 'cancelled',
        createdAt: monStart,
        completedAt: tueCancelled,
      }),
    ],
    executions: [
      execution('e1', 't1', { startedAt: monStart, finishedAt: monDone, summary: '初日' }),
    ],
    taskCompletions: [
      completion(1, 't1', monDone, { status: 'succeeded' }),
      completion(2, 't1', tueCancelled, { status: 'cancelled' }),
    ],
  });
  const tueReport = buildDailyReport(data, nextDay);
  expect(tueReport.groups[0]?.entries).toEqual([
    {
      title: '仕事t1',
      status: '停止済み',
      summary: [],
      duration: '',
      usage: '',
    },
  ]);
  const tueText = dailyReportMarkdown(tueReport);
  expect(tueText).toContain('- 【停止済み】仕事t1');
  expect(tueText).not.toContain('所要');
});

test('falls back to tasks.completedAt only when taskCompletions is undefined, not empty array', () => {
  const baseTasks = [
    task('t1', {
      status: 'succeeded',
      createdAt: at(0),
      completedAt: at(120),
      resultSummary: '旧サーバーの結果',
    }),
  ];
  const baseRuns = [execution('e1', 't1', { startedAt: at(0), finishedAt: at(120) })];

  const legacy = buildDailyReport(
    snapshot({ tasks: baseTasks, executions: baseRuns, taskCompletions: undefined }),
    day,
  );
  expect(legacy.groups[0]?.entries).toEqual([
    {
      title: '仕事t1',
      status: '完了',
      summary: ['旧サーバーの結果'],
      duration: '2分0秒',
      usage: '',
    },
  ]);

  const empty = buildDailyReport(
    snapshot({ tasks: baseTasks, executions: baseRuns, taskCompletions: [] }),
    day,
  );
  expect(empty.groups).toEqual([]);
});
