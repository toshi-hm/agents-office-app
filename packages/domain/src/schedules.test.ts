import { describe, expect, test } from 'bun:test';
import {
  SCHEDULE_GRACE_MS,
  isMissedRunOpen,
  isReservationOverdue,
  isScheduleDue,
  isScheduleTime,
  isWeekdayList,
  latestScheduledRun,
  newlyMissedRun,
  nextScheduledRun,
  sortWeekdays,
} from './schedules/index.ts';
import type { TaskSchedule } from './types/schedule.ts';

// Tuesday 1 December 2026, local time.
const at = (day: number, hours: number, minutes = 0) => new Date(2026, 11, day, hours, minutes);
const TUESDAY_0930 = at(1, 9, 30);

const schedule = (patch: Partial<TaskSchedule> = {}): TaskSchedule => ({
  id: 's1',
  title: '朝の確認',
  prompt: 'メールを確認する',
  agentId: 'a1',
  time: '09:00',
  weekdays: [1, 2, 3, 4, 5],
  enabled: true,
  runAt: null,
  settings: null,
  lastRunAt: null,
  lastScheduledAt: null,
  lastTaskId: null,
  projectId: null,
  lastError: null,
  missedAt: null,
  missedNoticedAt: null,
  createdAt: at(1, 8).toISOString(),
  updatedAt: at(1, 8).toISOString(),
  ...patch,
});

describe('schedule input', () => {
  test('accepts 24-hour HH:MM only', () => {
    expect(['00:00', '09:05', '23:59'].every(isScheduleTime)).toBe(true);
    expect(['9:00', '24:00', '12:60', '', 900, '09:00:00'].some(isScheduleTime)).toBe(false);
  });

  test('accepts a non-empty list of distinct weekdays', () => {
    expect(isWeekdayList([0, 6])).toBe(true);
    expect(isWeekdayList([])).toBe(false);
    expect(isWeekdayList([1, 1])).toBe(false);
    expect(isWeekdayList([7])).toBe(false);
    expect(isWeekdayList([1.5])).toBe(false);
    expect(isWeekdayList('1')).toBe(false);
    expect(sortWeekdays([5, 1, 3])).toEqual([1, 3, 5]);
  });
});

describe('schedule timing', () => {
  test('finds the latest and next run on the chosen days', () => {
    expect(latestScheduledRun(schedule(), TUESDAY_0930)).toEqual(at(1, 9));
    expect(nextScheduledRun(schedule(), TUESDAY_0930)).toEqual(at(2, 9));
    // Friday evening: the next weekday run is Monday.
    expect(nextScheduledRun(schedule(), at(4, 18))).toEqual(at(7, 9));
    // Sunday only, seen from Tuesday: last Sunday and next Sunday.
    const sundays = schedule({ weekdays: [0] });
    expect(latestScheduledRun(sundays, TUESDAY_0930)).toEqual(at(-1, 9)); // 29 November
    expect(nextScheduledRun(sundays, TUESDAY_0930)).toEqual(at(6, 9));
  });

  test('a run exactly on time counts as having come', () => {
    expect(latestScheduledRun(schedule(), at(1, 9))).toEqual(at(1, 9));
    expect(nextScheduledRun(schedule(), at(1, 9))).toEqual(at(2, 9));
  });

  test('is due once, after its time and within the grace period', () => {
    expect(isScheduleDue(schedule(), at(1, 8, 59))).toBe(false);
    expect(isScheduleDue(schedule(), at(1, 9))).toBe(true);
    expect(isScheduleDue(schedule(), new Date(at(1, 9).getTime() + SCHEDULE_GRACE_MS))).toBe(true);
    expect(isScheduleDue(schedule(), new Date(at(1, 9).getTime() + SCHEDULE_GRACE_MS + 1))).toBe(
      false,
    );
    expect(isScheduleDue(schedule({ lastScheduledAt: at(1, 9).toISOString() }), TUESDAY_0930)).toBe(
      false,
    );
    expect(isScheduleDue(schedule({ lastScheduledAt: at(0, 9).toISOString() }), at(1, 9, 5))).toBe(
      true,
    );
  });

  test('sending by hand does not use up the next time', () => {
    const handSent = schedule({
      lastRunAt: at(1, 9, 2).toISOString(),
      lastScheduledAt: at(0, 9).toISOString(),
    });
    expect(isScheduleDue(handSent, at(1, 9, 5))).toBe(true);
  });

  test('never runs for a time that passed before it was saved, or while off', () => {
    expect(isScheduleDue(schedule({ updatedAt: at(1, 9, 1).toISOString() }), at(1, 9, 5))).toBe(
      false,
    );
    expect(isScheduleDue(schedule({ enabled: false }), at(1, 9, 5))).toBe(false);
    expect(isScheduleDue(schedule({ weekdays: [0, 6] }), at(1, 9, 5))).toBe(false);
  });
});

test('one-time requests wait for confirmation if missed, even just before startup', () => {
  const request = schedule({ runAt: at(1, 9).toISOString(), weekdays: [] });
  expect(isScheduleDue(request, at(1, 8, 59))).toBe(false);
  expect(isScheduleDue(request, at(1, 9))).toBe(true);
  expect(isReservationOverdue(request, at(1, 9), at(1, 8))).toBe(false);
  expect(isReservationOverdue(request, at(1, 9, 1), at(1, 9, 1))).toBe(true);
  expect(isReservationOverdue(request, at(1, 9, 16), at(1, 8))).toBe(true);
  expect(isScheduleDue({ ...request, lastScheduledAt: at(1, 9).toISOString() }, at(1, 9, 1))).toBe(
    false,
  );
});

describe('skipped weekly runs (#192)', () => {
  const missedAt = at(1, 9).toISOString();

  test('a run counts as skipped once, after its grace period', () => {
    expect(newlyMissedRun(schedule(), at(1, 9, 15))).toBeNull();
    expect(newlyMissedRun(schedule(), at(1, 9, 16))).toEqual(at(1, 9));
    expect(newlyMissedRun(schedule({ missedAt }), at(1, 9, 16))).toBeNull();
    // Closed over two runs: only the latest is reported.
    expect(newlyMissedRun(schedule({ missedAt }), at(3, 12))).toEqual(at(3, 9));
  });

  test('a run that was sent, turned off, or came before saving is not skipped', () => {
    const cases: Partial<TaskSchedule>[] = [
      { lastScheduledAt: at(1, 9, 1).toISOString() },
      { enabled: false },
      { updatedAt: at(1, 9, 1).toISOString() },
      { runAt: missedAt, weekdays: [] },
    ];
    for (const patch of cases) expect(newlyMissedRun(schedule(patch), at(1, 12))).toBeNull();
  });

  test('stays open until a request is sent after it', () => {
    const later = at(1, 12).toISOString();
    expect(isMissedRunOpen(schedule())).toBe(false);
    expect(isMissedRunOpen(schedule({ missedAt }))).toBe(true);
    expect(
      isMissedRunOpen(schedule({ missedAt, lastRunAt: at(0, 9).toISOString(), lastTaskId: 't' })),
    ).toBe(true);
    expect(isMissedRunOpen(schedule({ missedAt, lastRunAt: later, lastTaskId: null }))).toBe(true);
    expect(isMissedRunOpen(schedule({ missedAt, lastRunAt: later, lastTaskId: 't' }))).toBe(false);
  });
});
