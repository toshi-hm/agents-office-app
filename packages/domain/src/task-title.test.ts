import { expect, test } from 'bun:test';
import { TITLE_LIMIT, deriveTaskTitle, tailText, truncateText } from './task-title.ts';

test('uses the first non-blank line, trimmed', () => {
  expect(deriveTaskTitle('\n  最初の行  \n次')).toBe('最初の行');
  expect(deriveTaskTitle('   \n\n')).toBe('');
});

test('keeps a title of exactly the limit and cuts a longer one with an ellipsis', () => {
  expect(deriveTaskTitle('あ'.repeat(TITLE_LIMIT))).toBe('あ'.repeat(TITLE_LIMIT));
  expect(deriveTaskTitle('あ'.repeat(TITLE_LIMIT + 1))).toBe(`${'あ'.repeat(TITLE_LIMIT - 1)}…`);
});

test('never splits an emoji in half (#157)', () => {
  const title = deriveTaskTitle(`${'あ'.repeat(39)}😀😀`);
  expect(/\p{Surrogate}/u.test(title)).toBe(false);
  expect(title).toBe(`${'あ'.repeat(39)}…`);
  expect(deriveTaskTitle(`${'あ'.repeat(39)}😀`)).toBe(`${'あ'.repeat(39)}😀`);
});

test('cuts any text to a limit in characters (#199)', () => {
  expect(truncateText('あい😀', 3)).toBe('あい😀');
  expect(truncateText('あ😀いう', 3)).toBe('あ😀…');
});

test('keeps the end of a long text without starting on half an emoji (#214)', () => {
  expect(tailText('あい😀', 4)).toBe('あい😀');
  expect(tailText('あ😀いう', 4)).toBe('😀いう');
  expect(tailText('あ😀いう', 3)).toBe('いう');
});
