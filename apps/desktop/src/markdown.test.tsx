import { expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Markdown } from './components/atoms/Markdown.tsx';
import { ConversationEntryItem } from './components/molecules/ConversationEntryItem.tsx';

test.each([
  ['所要時間は3~5分、費用は10~20ドルです。', '所要時間は3~5分、費用は10~20ドルです。'],
  ['~~消す~~', '<del>消す</del>'],
  ['**注意：**この操作は元に戻せません。', '<strong>注意：</strong>この操作は元に戻せません。'],
  ['結果は**「成功」**です。', '結果は<strong>「成功」</strong>です。'],
])('Japanese answers keep ranges and bold text: %s (#282)', (text, html) => {
  expect(renderToStaticMarkup(createElement(Markdown, { text }))).toContain(`<p>${html}</p>`);
});

test('what the user wrote is shown as typed (#281)', () => {
  const text = 'src/*.ts と\ntest/*.ts を直して';
  const html = renderToStaticMarkup(
    createElement(ConversationEntryItem, {
      entry: {
        kind: 'message',
        key: 'm1',
        at: null,
        speaker: { kind: 'user' },
        text,
        workLogs: [],
      } as never,
      daySeparator: null,
      agents: new Map(),
      onOpenTask: () => {},
      onSelectAgent: () => {},
    }),
  );
  expect(html).toContain(`<div class="chat__bubble chat__bubble--mine">${text}</div>`);
});
