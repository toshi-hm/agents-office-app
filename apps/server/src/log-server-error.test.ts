import { expect, spyOn, test } from 'bun:test';
import { logServerError } from './log-server-error.ts';

test('logs the error name and timestamped frames without the message', () => {
  const stderr = spyOn(console, 'error').mockImplementation(() => {});
  try {
    const error = new TypeError('private prompt\n    at fake (private-token:1:1)');
    logServerError('HTTP request handling failed', error);
    const lines = stderr.mock.calls.map(([line]) => line as string);
    const timestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z /;
    expect(lines.every((line) => timestamp.test(line))).toBe(true);
    expect(lines[0]).toEndWith('HTTP request handling failed (TypeError)');
    expect(lines.slice(1).some((line) => line.includes('log-server-error.test.ts'))).toBe(true);
    expect(lines.join('\n')).not.toContain('private');
  } finally {
    stderr.mockRestore();
  }
});

test('logs a fixed label for non-Error values', () => {
  const stderr = spyOn(console, 'error').mockImplementation(() => {});
  try {
    logServerError('Backend shutdown failed', 'private token');
    expect(stderr.mock.calls).toHaveLength(1);
    expect(stderr.mock.calls[0]?.[0]).toEndWith('Backend shutdown failed (non-Error thrown)');
  } finally {
    stderr.mockRestore();
  }
});
