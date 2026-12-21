import { expect, test } from 'bun:test';
import { fillRelaySteps, fillTemplate, templateVariables } from './prompt-template.ts';

test('collects distinct names in order, ignoring blank and broken placeholders', () => {
  expect(templateVariables('{{ URL }} {{対象}} {{URL}} {{ }} {{}} {{未完')).toEqual([
    'URL',
    '対象',
  ]);
});

test('collects distinct variable names across prompt and relay steps in order', () => {
  expect(
    templateVariables('{{テーマ}} を調査して', [
      { agentId: 'a1', prompt: '{{テーマ}} の記事を {{トーン}} で書いて' },
      { agentId: 'a2', prompt: '{{トーン}} と {{チェック項目}} を確認して' },
    ]),
  ).toEqual(['テーマ', 'トーン', 'チェック項目']);
});

test('substitutes every occurrence literally in one pass and keeps unknown names', () => {
  expect(fillTemplate('{{ A }}{{A}} {{B}}', new Map([['A', '$&{{B}}']]))).toBe(
    '$&{{B}}$&{{B}} {{B}}',
  );
});

test('expands variables in every relay step prompt while preserving agentId', () => {
  const filled = fillRelaySteps(
    [
      { agentId: 'writer', prompt: '{{ テーマ }} を {{文字数}} 字で執筆' },
      { agentId: 'reviewer', prompt: '{{テーマ}} をレビュー（{{未設定}}）' },
    ],
    new Map([
      ['テーマ', 'TypeScript'],
      ['文字数', '2000'],
    ]),
  );
  expect(filled).toEqual([
    { agentId: 'writer', prompt: 'TypeScript を 2000 字で執筆' },
    { agentId: 'reviewer', prompt: 'TypeScript をレビュー（{{未設定}}）' },
  ]);
});
