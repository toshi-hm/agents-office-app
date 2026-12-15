import { describe, expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CommandPalette } from './components/organisms/CommandPalette.tsx';
import { buildPaletteItems, filterPaletteItems } from './domain/shell/command-palette.ts';
import { runCommand } from './domain/shell/commands.ts';
import type { CommandContext } from './domain/shell/commands.ts';
import { DEFAULT_SHORTCUTS, matchShortcut } from './domain/shell/shortcuts.ts';
import { agent, task } from './test-fixtures.ts';

const agents = [
  agent('a1', { displayName: 'Ｙａｍａｄａ', teamName: '開発部' }),
  agent('a2', { displayName: '佐藤', teamName: '営業部' }),
];
const tasks = [
  task('t1', { title: 'ログイン画面の修正', agentId: 'a1' }),
  task('t2', { title: 'Weekly Report', agentId: 'a2' }),
];
const items = buildPaletteItems(agents, tasks);
const found = (query: string) =>
  filterPaletteItems(items, query).map((item) => `${item.kind}:${item.id}`);

describe('command palette', () => {
  test('lists commands, then agents, then tasks, but not itself', () => {
    const kinds = items.map((item) => item.kind);
    expect(kinds.indexOf('agent')).toBeGreaterThan(kinds.lastIndexOf('command'));
    expect(kinds.indexOf('task')).toBeGreaterThan(kinds.lastIndexOf('agent'));
    expect(found('')).toHaveLength(items.length);
    expect(found('コマンドパレット')).toEqual([]);
  });

  test('ignores full width and case like the task search', () => {
    expect(found('yamada')).toEqual(['agent:a1', 'task:t1']);
    expect(found('ＷＥＥＫＬＹ report')).toEqual(['task:t2']);
    expect(found('日報')).toEqual(['command:open-daily-report']);
    expect(found('設定')).toEqual(['command:open-settings']);
  });

  test('matches the team and the assignee too', () => {
    expect(found('営業部')).toEqual(['agent:a2']);
    expect(found('佐藤 report')).toEqual(['task:t2']);
    expect(found('存在しない')).toEqual([]);
  });

  test('opens with Cmd+K, also from the mini office', () => {
    const event = { key: 'k', metaKey: true, ctrlKey: false, altKey: false, shiftKey: false };
    expect(matchShortcut(event, DEFAULT_SHORTCUTS)).toBe('open-palette');
    const calls: string[] = [];
    const context = {
      mode: 'mini',
      modalOpen: false,
      ready: true,
      changeMode: (next: string, after: () => void) => {
        calls.push(`mode:${next}`);
        after();
      },
      openPalette: () => calls.push('openPalette'),
    } as unknown as CommandContext;
    runCommand('open-palette', context);
    expect(calls).toEqual(['mode:full', 'openPalette']);
  });

  test('shows each command with its key', () => {
    const html = renderToStaticMarkup(
      createElement(CommandPalette, {
        agents,
        tasks,
        bindings: DEFAULT_SHORTCUTS,
        onRun: () => undefined,
      }),
    );
    expect(html).toContain('仕事を依頼');
    expect(html).toContain('⌘N');
    expect(html).toContain('ログイン画面の修正');
  });
});
