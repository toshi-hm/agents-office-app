import { expect, test } from 'bun:test';
import { templateVariables, fillTemplate } from './prompt-template.ts';
test('collects distinct names in order, ignoring blank and broken placeholders', () => {
  expect(templateVariables('{{ URL }} {{対象}} {{URL}} {{ }} {{}} {{未完')).toEqual([
    'URL',
    '対象',
  ]);
});
test('substitutes every occurrence literally in one pass and keeps unknown names', () => {
  expect(fillTemplate('{{ A }}{{A}} {{B}}', new Map([['A', '$&{{B}}']]))).toBe(
    '$&{{B}}$&{{B}} {{B}}',
  );
});
