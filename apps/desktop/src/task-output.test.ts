import { describe, expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Execution } from '@agents-office-app/domain';
import { Markdown } from './components/atoms/Markdown.tsx';
import { LogContent } from './components/molecules/LogContent.tsx';
import { formatDuration } from './domain/shared/format-utils.ts';
import { describeTaskTiming } from './domain/task/task-timing.ts';
import { log, task } from './test-fixtures.ts';

const render = (text: string) => renderToStaticMarkup(createElement(Markdown, { text }));

describe('task timing', () => {
  const run = { id: 'e1', startedAt: '2026-01-01T00:00:00.000Z', finishedAt: null } as Execution;
  const at = (time: string) => Date.parse(`2026-01-01T${time}.000Z`);

  test('formats durations', () => {
    expect(formatDuration(8_900)).toBe('8秒');
    expect(formatDuration(160_000)).toBe('2分40秒');
    expect(formatDuration(3_720_000)).toBe('1時間2分');
    expect(formatDuration(-5)).toBe('0秒');
  });

  test('counts up while running, with the silence since the last output', () => {
    const running = task('t1', { status: 'running' });
    expect(describeTaskTiming(running, run, [], at('00:01:05'))).toBe('経過 1分5秒');
    const output = log(1, { executionId: 'e1', timestamp: '2026-01-01T00:01:00.000Z' });
    expect(describeTaskTiming(running, run, [output], at('00:01:05'))).toBe(
      '経過 1分5秒・最後の出力から 5秒',
    );
  });

  test('shows the total once finished and the wait while queued', () => {
    const done = { ...run, finishedAt: '2026-01-01T00:02:40.000Z' };
    expect(describeTaskTiming(task('t1', { status: 'succeeded' }), done, [], at('01:00:00'))).toBe(
      '所要 2分40秒',
    );
    // Waiting starts when it was queued, not when it was first asked (#198).
    const queued = task('t2', {
      status: 'queued',
      createdAt: '2025-12-29T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    expect(describeTaskTiming(queued, undefined, [], at('00:00:07'))).toBe('順番待ち 7秒');
  });
});

describe('agent output', () => {
  test('renders headings, emphasis, lists and tables', () => {
    const html = render(
      '## 見出し\n\n**重要**\n\n- 項目\n\n| 期間 | 本数 |\n|---|---|\n| 7月 | 6 |',
    );
    for (const part of [
      '<h2>見出し</h2>',
      '<strong>重要</strong>',
      '<li>項目</li>',
      '<th>期間</th>',
    ]) {
      expect(html).toContain(part);
    }
  });

  test('folds away the block an agent addresses to the system', () => {
    const html = render('回答\n\n```agents-office\n{"notes":[]}\n```\n\n```ts\nconst a = 1;\n```');
    expect(html).toContain('<summary>社員からシステムへの指示</summary>');
    expect(html.match(/<details/g)).toHaveLength(1);
  });

  test('never loads images, runs HTML or links away from the app', () => {
    const html = render(
      '![x](https://evil.example/a.png) [詳細](https://example.com) <img src="https://evil.example/b">',
    );
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<a ');
    expect(html).toContain('（https://example.com）');
    expect(render('[x](javascript:alert(1))')).not.toContain('javascript:');
  });

  test('keeps a table whole when diagnostics arrive in the middle of it', () => {
    const html = renderToStaticMarkup(
      createElement(LogContent, {
        logs: [
          log(1, { text: '| a |\n|---|\n' }),
          log(2, { stream: 'stderr', text: 'warning\n' }),
          log(3, { text: '| b |\n' }),
        ],
      }),
    );
    expect(html).toContain('<td>b</td>');
    expect(html.indexOf('warning')).toBeGreaterThan(html.indexOf('<td>b</td>'));
  });

  test('formats answers and leaves progress lines as typed', () => {
    const html = renderToStaticMarkup(
      createElement(LogContent, {
        logs: [log(1, { stream: 'system', text: '▶ Read: **a**\n' }), log(2, { text: '**b**' })],
      }),
    );
    expect(html).toContain('▶ Read: **a**');
    expect(html).toContain('<strong>b</strong>');
  });
});
