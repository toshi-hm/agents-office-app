import type { TaskSchedule } from '@agents-office-app/domain';
import { describe, expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ScheduleModal } from './components/organisms/ScheduleModal.tsx';
import {
  buildScheduleInput,
  createScheduleForm,
  toggleWeekday,
  validateScheduleForm,
} from './domain/schedule/schedule-form.ts';
import { describeWeekdays, formatScheduledTime } from './domain/schedule/schedule-format.ts';
import { TEAMS, agent } from './test-fixtures.ts';

// Tuesday 1 December 2026, local time.
const NOW = new Date(2026, 11, 1, 10, 0);

const schedule = (id: string, patch: Partial<TaskSchedule> = {}): TaskSchedule => ({
  id,
  title: `定期${id}`,
  prompt: '確認する',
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
  createdAt: NOW.toISOString(),
  updatedAt: NOW.toISOString(),
  ...patch,
});

describe('schedule helpers', () => {
  test('names common sets of days and lists the rest from Monday', () => {
    expect(describeWeekdays([0, 1, 2, 3, 4, 5, 6])).toBe('毎日');
    expect(describeWeekdays([5, 4, 3, 2, 1])).toBe('平日');
    expect(describeWeekdays([6, 0])).toBe('土日');
    expect(describeWeekdays([0, 1, 3])).toBe('月・水・日');
  });

  test('says today and tomorrow, and the date and weekday after that', () => {
    expect(formatScheduledTime(new Date(2026, 11, 1, 17, 5), NOW)).toBe('今日 17:05');
    expect(formatScheduledTime(new Date(2026, 11, 2, 9, 0), NOW)).toBe('明日 9:00');
    expect(formatScheduledTime(new Date(2026, 10, 30, 9, 0), NOW)).toBe('昨日 9:00');
    expect(formatScheduledTime(new Date(2026, 11, 4, 9, 0), NOW)).toBe('12/4(金) 9:00');
  });

  test('a new form starts on weekdays at nine for the given agent', () => {
    expect(createScheduleForm('p1')).toEqual({
      title: '',
      prompt: '',
      agentId: 'p1',
      projectId: '',
      time: '09:00',
      weekdays: [1, 2, 3, 4, 5],
    });
    expect(createScheduleForm('p1', schedule('s1', { weekdays: [0] }))).toMatchObject({
      title: '定期s1',
      weekdays: [0],
    });
  });

  test('a title taken from the first line follows a changed request (#283)', () => {
    const saved = schedule('s1', { title: '朝のニュース', prompt: '朝のニュース\n短く' });
    const form = createScheduleForm('a1', saved);
    expect(buildScheduleInput(form).title).toBe('朝のニュース');
    expect(buildScheduleInput({ ...form, prompt: '週次の売上' }).title).toBe('週次の売上');
    const named = createScheduleForm('a1', { ...saved, title: '朝会' });
    expect(buildScheduleInput({ ...named, prompt: '週次の売上' }).title).toBe('朝会');
  });

  test('an assignee who has left must be chosen again', () => {
    const known = new Set(['a1']);
    const form = createScheduleForm('a1', schedule('s1', { agentId: 'gone' }), known);
    expect(form.agentId).toBe('');
    expect(validateScheduleForm(form, known)).toBe('担当する社員を選んでください');
    expect(validateScheduleForm({ ...form, agentId: 'gone' }, known)).toBe(
      '担当する社員を選んでください',
    );
    expect(validateScheduleForm({ ...form, agentId: 'a1' }, known)).toBeNull();
  });

  test('toggles days and keeps them sorted', () => {
    expect(toggleWeekday([1, 5], 3)).toEqual([1, 3, 5]);
    expect(toggleWeekday([1, 3, 5], 3)).toEqual([1, 5]);
  });

  test('explains what is missing and builds the request', () => {
    const form = createScheduleForm('a1');
    expect(validateScheduleForm(form)).toBe('依頼内容を入力してください');
    expect(validateScheduleForm({ ...form, prompt: 'x', weekdays: [] })).toBe(
      '曜日を1つ以上選んでください',
    );
    expect(validateScheduleForm({ ...form, prompt: 'x', time: '' })).toBe('時刻を選んでください');
    expect(validateScheduleForm({ ...form, prompt: 'x' })).toBeNull();
    expect(
      buildScheduleInput({ ...form, prompt: '  朝のメール確認\n詳しく  ', weekdays: [5, 1] }),
    ).toEqual({
      title: '朝のメール確認',
      prompt: '朝のメール確認\n詳しく',
      agentId: 'a1',
      projectId: null,
      time: '09:00',
      weekdays: [1, 5],
    });
  });
});

describe('schedule dialog', () => {
  const handlers = {
    onCreate: async () => {},
    onUpdate: async () => {},
    onDelete: async () => {},
    onRunNow: async () => {},
    onClose: () => {},
  };

  test('lists each schedule with its days, agent and next run', () => {
    const html = renderToStaticMarkup(
      createElement(ScheduleModal, {
        ...handlers,
        schedules: [
          schedule('s1', {
            lastRunAt: new Date(2026, 11, 1, 9, 0).toISOString(),
            lastTaskId: 't1',
          }),
          schedule('s2', { enabled: false, weekdays: [6, 0] }),
          schedule('s3', { agentId: 'gone' }),
          schedule('s4', {
            lastRunAt: new Date(2026, 11, 1, 9, 0).toISOString(),
            lastTaskId: null,
          }),
        ],
        agents: [agent('a1', { displayName: '山田' })],
        teams: TEAMS,
        projects: [],
        defaultAgentId: 'a1',
        now: NOW,
      }),
    );
    expect(html).toContain('平日 09:00・山田');
    expect(html).toContain('次回 明日 9:00');
    expect(html).toContain('前回 1時間前');
    expect(html).toContain('土日 09:00');
    expect(html).toContain('停止中');
    expect(html).toContain('担当者がいません');
    expect(html).toContain('依頼できませんでした');
    expect(html).toContain('新しい定期依頼');
  });

  test('says which run was skipped until a later request (#192)', () => {
    const missedAt = new Date(2026, 11, 1, 9, 0).toISOString();
    const render = (patch: Partial<TaskSchedule>) =>
      renderToStaticMarkup(
        createElement(ScheduleModal, {
          ...handlers,
          schedules: [schedule('s1', { missedAt, missedNoticedAt: missedAt, ...patch })],
          agents: [agent('a1')],
          teams: TEAMS,
          projects: [],
          defaultAgentId: 'a1',
          now: NOW,
        }),
      );
    expect(render({})).toContain('今日 9:00 の回は送れませんでした');
    expect(render({ lastRunAt: NOW.toISOString(), lastTaskId: 't1' })).not.toContain(
      'の回は送れませんでした',
    );
  });

  test('with none yet, offers only the form', () => {
    const html = renderToStaticMarkup(
      createElement(ScheduleModal, {
        ...handlers,
        schedules: [],
        agents: [agent('a1')],
        teams: TEAMS,
        projects: [],
        defaultAgentId: 'a1',
        now: NOW,
      }),
    );
    expect(html).toContain('まだ定期依頼はありません');
    expect(html).toContain('追加する');
    expect(html).toContain('残り 4000 文字');
    expect(html).not.toContain('maxlength="4000"');
  });
});
