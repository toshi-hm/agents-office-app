import { afterEach, beforeEach, expect, test } from 'bun:test';
import { localDayKey } from './local-day.ts';

const originalTz = process.env.TZ;
beforeEach(() => {
  process.env.TZ = 'Asia/Tokyo';
});
afterEach(() => {
  if (originalTz === undefined) delete process.env.TZ;
  else process.env.TZ = originalTz;
});

test('uses the local day, which is ahead of UTC in the morning in Japan', () => {
  expect(localDayKey(new Date('2026-12-22T14:59:59.000Z'))).toBe('2026-12-22');
  expect(localDayKey(new Date('2026-12-22T15:00:00.000Z'))).toBe('2026-12-23');
  expect(localDayKey(new Date('2026-12-31T23:30:00.000Z'))).toBe('2027-01-01');
});
