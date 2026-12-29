import { expect, test } from 'bun:test';
import { headBytes } from './text-bytes.ts';

test('headBytes keeps complete UTF-8 characters and literal replacement characters', () => {
  const text = 'a日😀\ufffdz';
  for (let limit = 0; limit <= Buffer.byteLength(text) + 1; limit++) {
    const head = headBytes(text, limit);
    expect(Buffer.byteLength(head)).toBeLessThanOrEqual(limit);
    expect(text.startsWith(head)).toBe(true);
    expect(head).not.toMatch(/[\ud800-\udbff]$/);
  }
  expect(headBytes(text, 3)).toBe('a');
  expect(headBytes(text, 7)).toBe('a日');
  expect(headBytes(text, 11)).toBe('a日😀\ufffd');
  expect(headBytes(text, -1)).toBe('');
});
