// @vitest-environment happy-dom
import { afterEach, describe, expect, test, vi } from 'bun:test';
import type { OfficeSnapshot, Task } from '@agents-office-app/domain';
import {
  getUnreadIds,
  markResultsRead,
  parseReadResults,
  syncReadResults,
} from './domain/task/read-results.ts';
import { mountApp } from './test-app.ts';
import { agent, approval, snapshot, task } from './test-fixtures.ts';

const KEY = 'agents-office:read-results';
const T1 = '2026-11-26T10:05:00.000Z';
const T2 = '2026-11-26T10:10:00.000Z';
const done = (id: string, patch: Partial<Task> = {}) =>
  task(id, { status: 'succeeded', completedAt: T1, ...patch });

describe('the record of read results', () => {
  const unread = (tasks: readonly Task[], read = {}) => [...getUnreadIds(tasks, read)];

  test('counts only ended, unarchived requests of the user', () => {
    expect(
      unread([
        done('mine'),
        done('sub', { parentTaskId: 'mine' }),
        done('old', { archivedAt: T2 }),
        task('running'),
      ]),
    ).toEqual(['mine']);
  });

  test('a request that ends again is unread again', () => {
    const read = markResultsRead({}, [done('a')]);
    expect(unread([done('a')], read)).toEqual([]);
    expect(unread([done('a', { completedAt: T2 })], read)).toEqual(['a']);
  });

  test('starts with everything read, then drops only missing tasks', () => {
    const first = syncReadResults(null, [done('a'), task('b')]);
    expect(first).toEqual({ a: T1 });
    expect(syncReadResults(first, [done('a'), done('b')])).toBe(first);
    expect(syncReadResults(first, [done('b')])).toEqual({});
    expect(syncReadResults(first, [])).toBe(first);
  });

  test('ignores broken values', () => {
    for (const value of [null, 'x', 3, ['a']]) expect(parseReadResults(value)).toBeNull();
    expect(parseReadResults({ a: T1, b: 1 })).toEqual({ a: T1 });
  });
});

describe('unread results on screen', () => {
  let app: Awaited<ReturnType<typeof mountApp>>;
  let office: OfficeSnapshot;
  const open = async (initial: OfficeSnapshot) => {
    office = initial;
    app = await mountApp({ 'GET /api/snapshot': () => office });
  };
  const update = async (tasks: readonly Task[], patch: Partial<OfficeSnapshot> = {}) => {
    const observedAt = new Date(Date.parse(office.observedAt) + 1000).toISOString();
    office = { ...office, ...patch, observedAt, tasks: [...tasks] };
    await app.push({ type: 'snapshot', snapshot: office });
  };
  const finish = (finished: Task) => app.push({ type: 'task_finished', task: finished });
  const showTasks = () => app.click('仕事', '.sidebar [role="tablist"]');
  const marked = () =>
    [...document.querySelectorAll('.task-row')]
      .filter((row) => row.textContent?.includes('未確認'))
      .map((row) => row.querySelector('.row__title')?.textContent);
  const stored = () => JSON.parse(localStorage.getItem(KEY) ?? 'null') as unknown;
  const press = (key: string, modifiers: KeyboardEventInit = {}) =>
    app.step(() => {
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...modifiers }),
      );
    });
  const setVisibility = (state: DocumentVisibilityState) =>
    app.step(() => {
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
      document.dispatchEvent(new Event('visibilitychange'));
    });

  afterEach(async () => {
    vi.restoreAllMocks();
    await app.unmount();
  });

  test('what was over at the first start is read; what ends later is not, until opened', async () => {
    await open(snapshot({ tasks: [done('old'), task('t1')] }));
    await showTasks();
    expect(marked()).toEqual([]);

    await finish(done('t1'));
    expect(marked()).toEqual(['仕事t1']);
    await app.click('仕事t1', '.sidebar');
    expect(marked()).toEqual([]);
    expect(stored()).toEqual({ old: T1, t1: T1 });
  });

  test('what ended while the app was closed is unread, and missing tasks are dropped', async () => {
    localStorage.setItem(KEY, JSON.stringify({ old: T1, gone: T1 }));
    await open(snapshot({ tasks: [done('old'), done('t1')] }));
    await showTasks();
    expect(marked()).toEqual(['仕事t1']);
    expect(stored()).toEqual({ old: T1 });
  });

  test('the record survives while the first snapshot has not arrived', async () => {
    localStorage.setItem(KEY, JSON.stringify({ old: T1 }));
    app = await mountApp({});
    expect(stored()).toEqual({ old: T1 });
  });

  test.each(['broken', 'unavailable'])('works with a %s record', async (kind) => {
    if (kind === 'broken') localStorage.setItem(KEY, '{broken');
    else {
      const deny = () => {
        throw new Error('denied');
      };
      vi.stubGlobal('localStorage', { getItem: deny, setItem: deny, clear: () => {} });
    }
    await open(snapshot({ tasks: [done('old'), task('t1')] }));
    await showTasks();
    expect(marked()).toEqual([]);
    await finish(done('t1'));
    expect(marked()).toEqual(['仕事t1']);
    await app.click('仕事t1', '.sidebar');
    expect(marked()).toEqual([]);
    if (kind === 'broken') expect(stored()).toEqual({ old: T1, t1: T1 });
  });

  test('ending on screen is read; behind another tab or in a hidden window it is not', async () => {
    await open(snapshot({ tasks: [task('t1')] }));
    await app.click('社員a1', '.sidebar');
    await showTasks();
    await finish(done('t1'));
    expect(marked()).toEqual([]);

    await update([task('t1')]);
    await app.click('社員の設定', '.inspector');
    await finish(done('t1', { completedAt: T2 }));
    expect(marked()).toEqual(['仕事t1']);
    await app.click('依頼の会話', '.inspector');
    expect(marked()).toEqual([]);

    await update([task('t1')]);
    await setVisibility('hidden');
    await finish(done('t1', { completedAt: '2026-11-26T10:20:00.000Z' }));
    expect(marked()).toEqual(['仕事t1']);
    await setVisibility('visible');
    expect(marked()).toEqual([]);
  });

  test.each([
    ['settings', () => app.click('設定', '.titlebar')],
    ['the task form', () => app.click('仕事を依頼', '.titlebar')],
    ['the command palette', () => press('k', { metaKey: true })],
  ])('ending behind %s stays unread until it closes', async (_name, cover) => {
    await open(snapshot({ tasks: [task('t1')] }));
    await app.click('社員a1', '.sidebar');
    await showTasks();
    await cover();
    expect(document.querySelector('[aria-modal=true]')).not.toBeNull();
    await finish(done('t1'));
    expect(marked()).toEqual(['仕事t1']);
    expect(stored()).toEqual({});

    await press('Escape');
    expect(document.querySelector('[aria-modal=true]')).toBeNull();
    expect(marked()).toEqual([]);
    expect(stored()).toEqual({ t1: T1 });
  });

  test('the row kept in the unread list goes once another request is shown', async () => {
    localStorage.setItem(KEY, '{}');
    await open(snapshot({ tasks: [done('t1'), done('t2'), done('t3')] }));
    await showTasks();
    await app.click('未確認3', '.filter');
    await app.click('仕事t1', '.sidebar');
    const show = (id: string) =>
      app.step(() => {
        const picker = document.querySelector<HTMLSelectElement>('.conversation-picker')!;
        picker.value = id;
        picker.dispatchEvent(new Event('change', { bubbles: true }));
      });
    const rows = () =>
      [...document.querySelectorAll('.task-row .row__title')].map((title) => title.textContent);
    expect(rows()).toEqual(['仕事t1', '仕事t2', '仕事t3']);
    await show('t2');
    expect(rows()).toEqual(['仕事t3']);
    // Going back does not bring the row back either.
    await show('t1');
    expect(rows()).toEqual(['仕事t3']);

    await app.click('すべて', '.filter');
    expect(document.querySelector('.task-row[aria-expanded=true]')?.textContent).toContain(
      '仕事t1',
    );
  });

  test('the unread filter counts, keeps the row just opened, and marks all as read', async () => {
    localStorage.setItem(KEY, '{}');
    await open(snapshot({ tasks: [done('t1'), done('t2'), done('t3'), task('t4')] }));
    await showTasks();
    await app.click('未確認3', '.filter');
    expect(marked()).toEqual(['仕事t1', '仕事t2', '仕事t3']);
    expect(document.querySelectorAll('.task-row')).toHaveLength(3);

    await app.click('仕事t1', '.sidebar');
    expect(marked()).toEqual(['仕事t2', '仕事t3']);
    expect(document.querySelectorAll('.task-row')).toHaveLength(3);

    await app.click('すべて確認済みにする', '.sidebar');
    expect(document.querySelectorAll('.task-row')).toHaveLength(0);
    expect(document.querySelector('.task-search__count')?.textContent).toBe(
      '未確認の結果はありません',
    );
    expect(stored()).toEqual({ t1: T1, t2: T1, t3: T1 });
  });

  test('a toast opens the conversation of its request, not the current one', async () => {
    const other = task('t2', { title: '別の仕事' });
    await open(snapshot({ tasks: [task('t1'), other] }));
    await showTasks();
    await finish(done('t1'));
    await app.click('仕事が完了しました', '.toasts');
    expect(document.querySelector<HTMLSelectElement>('.conversation-picker')?.value).toBe('t1');
    expect(marked()).toEqual([]);

    await app.push({
      type: 'approval_requested',
      approval: approval('ap1', { taskId: 't2' }),
    });
    await app.click('承認を待っています', '.toasts');
    expect(document.querySelector<HTMLSelectElement>('.conversation-picker')?.value).toBe('t2');
  });

  test('a toast in the mini office brings the conversation up in the full one', async () => {
    await open(snapshot({ tasks: [task('t1')], agents: [agent('a1')] }));
    await app.click('小さなオフィス', '.titlebar');
    expect(document.querySelector('.app')?.getAttribute('data-mode')).toBe('mini');
    await finish(done('t1'));
    await app.click('仕事が完了しました', '.toasts');
    expect(document.querySelector('.app')?.getAttribute('data-mode')).toBe('full');
    expect(app.field('追加指示').value).toBe('');
    expect(stored()).toEqual({ t1: T1 });
  });
});
