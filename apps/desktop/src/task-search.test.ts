import { describe, expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TaskSearchField } from './components/molecules/TaskSearchField.tsx';
import { TaskListPanel } from './components/organisms/TaskListPanel.tsx';
import type { OfficeActions } from './application/actions/office-actions.ts';
import { isClearSearchKey } from './domain/shell/shortcuts.ts';
import { parseTaskQuery, searchTasks } from './domain/task/task-search.ts';
import { agent, snapshot, task } from './test-fixtures.ts';

const names = new Map([
  ['a1', '山田'],
  ['a2', '佐藤'],
]);
const tasks = [
  task('login', { title: 'ログイン画面の修正', prompt: 'エラー表示を直す', agentId: 'a1' }),
  task('report', {
    title: '週次レポート',
    prompt: '売上をまとめる',
    agentId: 'a2',
    status: 'succeeded',
    resultSummary: 'Revenue は前週比 +12%',
  }),
  task('deploy', {
    title: '本番へ反映',
    prompt: 'リリース',
    agentId: 'a2',
    status: 'failed',
    errorMessage: 'Permission denied',
  }),
];
const ids = (query: string) => searchTasks(tasks, query, names).map(({ id }) => id);

describe('task search', () => {
  test('an empty or blank query keeps every task', () => {
    expect(ids('')).toEqual(['login', 'report', 'deploy']);
    expect(ids('   ')).toEqual(['login', 'report', 'deploy']);
  });

  test('finds words in the title, request, result, error and assignee', () => {
    expect(ids('ログイン')).toEqual(['login']);
    expect(ids('売上')).toEqual(['report']);
    expect(ids('revenue')).toEqual(['report']);
    expect(ids('permission')).toEqual(['deploy']);
    expect(ids('佐藤')).toEqual(['report', 'deploy']);
  });

  test('every word must match, separated by half- or full-width spaces', () => {
    expect(ids('佐藤 リリース')).toEqual(['deploy']);
    expect(ids('佐藤　レポート')).toEqual(['report']);
    expect(ids('山田 レポート')).toEqual([]);
  });

  test('ignores case and full-width letters', () => {
    expect(ids('ＲＥＶＥＮＵＥ')).toEqual(['report']);
    expect(parseTaskQuery('  Ａｂｃ　DEF ')).toEqual(['abc', 'def']);
  });

  test('Escape clears the search but not while an IME is converting', () => {
    const key = { key: 'Escape', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false };
    expect(isClearSearchKey(key)).toBe(true);
    expect(isClearSearchKey({ ...key, isComposing: true })).toBe(false);
    expect(isClearSearchKey({ ...key, keyCode: 229 })).toBe(false);
    expect(isClearSearchKey({ ...key, key: 'a' })).toBe(false);
  });

  test('the field offers a clear button only while something is typed', () => {
    const empty = renderToStaticMarkup(
      createElement(TaskSearchField, { query: '', onChange: () => {} }),
    );
    expect(empty).toContain('aria-label="仕事を検索"');
    expect(empty).not.toContain('検索をクリア');
    const typed = renderToStaticMarkup(
      createElement(TaskSearchField, { query: 'abc', onChange: () => {} }),
    );
    expect(typed).toContain('検索をクリア');
  });

  test('the task list shows the search field above the filters', () => {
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
    const html = renderToStaticMarkup(
      createElement(TaskListPanel, {
        snapshot: snapshot({ agents: [agent('a1'), agent('a2')], tasks }),
        actions,
      }),
    );
    expect(html.indexOf('仕事を検索')).toBeLessThan(html.indexOf('仕事の絞り込み'));
    expect(html).toContain('ログイン画面の修正');
    // The status region is there before the first search, so its first message is announced.
    expect(html).toContain('aria-live="polite"');
  });
});
