import { expect, test } from 'bun:test';
import { TITLE_LIMIT, deriveTaskTitle } from './task-title.ts';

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
