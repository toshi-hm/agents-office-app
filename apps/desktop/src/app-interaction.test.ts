// @vitest-environment happy-dom
import { afterEach, describe, expect, test } from 'bun:test';
import { PLAN_APPROVAL_TOOL, serializeDelegationPlan } from '@agents-office-app/domain';
import type { OfficeSnapshot, TaskSchedule } from '@agents-office-app/domain';
import { mountApp } from './test-app.ts';
import { agent, approval, snapshot, task } from './test-fixtures.ts';

type Backend = Parameters<typeof mountApp>[0];

let app: Awaited<ReturnType<typeof mountApp>>;
let office: OfficeSnapshot;

const open = async (initial: OfficeSnapshot, backend: Backend = {}) => {
  office = initial;
  app = await mountApp({ 'GET /api/snapshot': () => office, ...backend });
};
const sent = (route: string) =>
  app.requests.filter((request) => request.route === route).map(({ body }) => body);
const serverError = () => Response.json({ error: '保存できません' }, { status: 500 });

afterEach(() => app.unmount());

describe('sending a request', () => {
  const PROMPT = '社長さんへの依頼内容';
  const accept = () => {
    const created = task('t1', { agentId: 'p1', title: '資料を作る', prompt: '資料を作る' });
    office = { ...office, tasks: [created] };
    return { task: created };
  };

  test('success opens the conversation of the new request', async () => {
    await open(snapshot(), { 'POST /api/tasks': accept });
    await app.type(PROMPT, '資料を作る');
    await app.click('依頼する');

    expect(sent('POST /api/tasks')).toEqual([
      { title: '資料を作る', prompt: '資料を作る', agentId: 'p1', kind: 'task' },
    ]);
    expect(app.text()).toContain('仕事を依頼しました');
    expect(app.field('追加指示').value).toBe('');
  });

  test('failure keeps the form and what was typed (#176)', async () => {
    await open(snapshot(), { 'POST /api/tasks': serverError });
    await app.type(PROMPT, '資料を作る');
    await app.click('依頼する');

    expect(app.text()).toContain('保存できません');
    expect(app.text()).toContain('社長に依頼');
    expect(app.field(PROMPT).value).toBe('資料を作る');
  });

  test('takes no input that success would throw away while sending (#179)', async () => {
    const reply = Promise.withResolvers<void>();
    await open(snapshot(), { 'POST /api/tasks': () => reply.promise.then(accept) });
    await app.type(PROMPT, '資料を作る');
    await app.click('依頼する');
    await app.type(PROMPT, '。追記');

    expect(app.field(PROMPT).value).toBe('資料を作る');
    await app.step(() => reply.resolve());
    expect(app.field('追加指示').value).toBe('');
  });
});

describe('approving a plan', () => {
  const plan = { to: 'a1', title: '調査', instructions: '調べる' };
  const pending = approval('ap1', {
    agentId: 'p1',
    toolName: PLAN_APPROVAL_TOOL,
    detail: serializeDelegationPlan([plan]),
  });

  test('rejecting a plan replaces the pending relay notice and keeps it after reloading (#236)', async () => {
    const waiting = task('t1', {
      agentId: 'p1',
      status: 'waiting_approval',
      relay: { steps: [{ agentId: 'a1', prompt: '次の仕事' }], nextTaskId: null },
    });
    await open(snapshot({ tasks: [waiting], approvals: [pending] }), {
      'POST /api/approvals/ap1/decide': () => {
        const rejected = { ...pending, status: 'rejected' as const, decision: 'deny' as const };
        office = {
          ...office,
          approvals: [rejected],
          tasks: [
            {
              ...waiting,
              status: 'succeeded',
              completedAt: waiting.updatedAt,
              relay: { ...waiting.relay!, rejected: true },
            },
          ],
        };
        return { approval: rejected };
      },
    });
    await app.click('社長さん', '.sidebar');
    expect(app.text()).toContain('完了したら、結果を付けて 社員a1 に次の仕事を依頼します');
    await app.click('却下');
    expect(sent('POST /api/approvals/ap1/decide')).toEqual([{ decision: 'deny' }]);
    expect(app.text()).toContain('却下したため、次の仕事は依頼していません');
    expect(app.text()).not.toContain('完了したら');

    const persisted = office;
    await app.unmount();
    await open(persisted);
    await app.click('社長さん', '.sidebar');
    expect(app.text()).toContain('却下したため、次の仕事は依頼していません');
    expect(app.text()).not.toContain('完了したら');
  });

  test('every key typed reaches the approved plan (#175)', async () => {
    await open(snapshot({ approvals: [pending] }), {
      'POST /api/approvals/ap1/decide': () => {
        const approved = { ...pending, status: 'approved' as const };
        office = { ...office, approvals: [approved] };
        return { approval: approved };
      },
    });
    await app.type('件名', 'と報告');
    await app.type('依頼文', '。要点も');
    await app.click('許可');

    expect(sent('POST /api/approvals/ap1/decide')).toEqual([
      {
        decision: 'allow',
        delegations: [{ to: 'a1', title: '調査と報告', instructions: '調べる。要点も' }],
      },
    ]);
    expect(app.text()).toContain('承認待ちはありません');
  });

  test('edits survive looking at another agent (#178)', async () => {
    await open(snapshot({ approvals: [pending] }));
    await app.type('件名', 'と報告');
    await app.click('社員a1', '.sidebar');
    await app.click('社長さん', '.sidebar');

    expect(app.field('件名').value).toBe('調査と報告');
  });
});

describe('sending a follow-up instruction', () => {
  const working = () => snapshot({ tasks: [task('t1')] });

  test('success sends it and empties the box', async () => {
    await open(working(), { 'POST /api/tasks/t1/instruct': () => ({ ok: true }) });
    await app.click('社員a1', '.sidebar');
    await app.type('追加指示', '表も付けて');
    await app.click('送信');

    expect(sent('POST /api/tasks/t1/instruct')).toEqual([{ prompt: '表も付けて' }]);
    expect(app.text()).toContain('追加指示を送りました');
    expect(app.field('追加指示').value).toBe('');
  });

  test('failure keeps what was typed', async () => {
    await open(working(), { 'POST /api/tasks/t1/instruct': serverError });
    await app.click('社員a1', '.sidebar');
    await app.type('追加指示', '表も付けて');
    await app.click('送信');

    expect(app.text()).toContain('保存できません');
    expect(app.field('追加指示').value).toBe('表も付けて');
  });

  test('what is typed while sending stays for the next one (#179)', async () => {
    const reply = Promise.withResolvers<{ ok: true }>();
    await open(working(), { 'POST /api/tasks/t1/instruct': () => reply.promise });
    await app.click('社員a1', '.sidebar');
    await app.type('追加指示', '表も付けて');
    await app.click('送信');
    await app.type('追加指示', '。図も');
    await app.step(() => reply.resolve({ ok: true }));

    expect(app.text()).toContain('追加指示を送りました');
    expect(app.field('追加指示').value).toBe('表も付けて。図も');
  });
});

describe('switching agents', () => {
  test('shows the chosen agent, without the draft written to another', async () => {
    const agents = [...snapshot().agents, agent('a2')];
    await open(snapshot({ agents, agentActivities: { a1: 'idle', a2: 'idle', p1: 'idle' } }));
    await app.click('社員a1', '.sidebar');
    await app.type('社員a1への依頼内容', '下書き');
    await app.click('社員a2', '.sidebar');

    expect(app.field('社員a2への依頼内容').value).toBe('');
    expect(() => app.field('社員a1への依頼内容')).toThrow('0 on screen');
  });
});

describe('managing worktrees', () => {
  test("switching projects never shows the other project's rows (#191)", async () => {
    const project = (id: string) => ({
      id,
      name: `企画${id}`,
      directories: [{ path: `/repo/${id}`, git: true, github: false }],
      useWorktree: true,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    });
    const worktree = {
      target: '/worktrees/one',
      top: '/repo/1',
      branch: 'agents-office/one',
      original: 'main',
      createdAt: '2026-12-01T00:00:00.000Z',
      dirty: false,
      ahead: 1,
      behind: 0,
      github: false,
      inUse: false,
      tasks: [],
    };
    await open(snapshot({ projects: [project('1'), project('2')] }), {
      'GET /api/projects/1/worktrees': () => ({ worktrees: [worktree] }),
      'GET /api/projects/2/worktrees': serverError,
    });
    await app.click('プロジェクト');
    await app.click('「企画1」の worktree を管理');
    expect(app.text()).toContain('agents-office/one');

    const select = document.querySelector<HTMLSelectElement>('#worktree-project-select')!;
    await app.step(() => {
      select.value = '2';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(app.text()).toContain('保存できません');
    expect(app.text()).not.toContain('agents-office/one');
  });
});

/** The text box of the open dialog; its label is not an aria-label. */
const dialogText = () => document.querySelector<HTMLTextAreaElement>('[role=dialog] textarea')!;
const press = (key: string) =>
  app.step(() => {
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
    );
  });
const write = (field: HTMLTextAreaElement, value: string) =>
  app.step(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
      field,
      value,
    );
    field.dispatchEvent(new InputEvent('input', { bubbles: true }));
  });

describe('closing a dialog while it is sending (#195)', () => {
  const buttons = () =>
    [...document.querySelectorAll<HTMLButtonElement>('[role=dialog] button')].filter((button) =>
      ['閉じる', 'キャンセル'].includes(button.getAttribute('aria-label') ?? button.textContent),
    );

  test.each([
    ['仕事を依頼', 'POST /api/tasks', '依頼する'],
    ['定期依頼', 'POST /api/schedules', '追加する'],
  ])('%s stays open until the answer, and shows a failure', async (name, route, submit) => {
    const reply = Promise.withResolvers<Response>();
    await open(snapshot(), { [route]: () => reply.promise });
    await app.click(name, '.titlebar');
    await write(dialogText(), '長い依頼');
    await app.click(submit, '[role=dialog]');
    expect(buttons().map((button) => button.disabled)).toEqual([true, true]);
    await press('Escape');
    expect(dialogText().value).toBe('長い依頼');

    await app.step(() => reply.resolve(serverError()));
    expect(app.text()).toContain('保存できません');
    expect(dialogText().value).toBe('長い依頼');
    expect(buttons().map((button) => button.disabled)).toEqual([false, false]);
    await press('Escape');
    expect(document.querySelector('[role=dialog]')).toBeNull();
  });
});

describe('sending while a pasted picture is being saved (#196)', () => {
  const forms = [
    ['quick request', 'POST /api/tasks', '依頼する', '.inspector'],
    ['instruction', 'POST /api/tasks/t1/instruct', '送信', '.inspector'],
    ['task dialog', 'POST /api/tasks', '依頼する', '[role=dialog]'],
  ] as const;

  test.each(forms)('%s waits for it', async (form, route, submit, within) => {
    const uploads = [Promise.withResolvers<Response>(), Promise.withResolvers<Response>()];
    let next = 0;
    await open(form === 'instruction' ? snapshot({ tasks: [task('t1')] }) : snapshot(), {
      'POST /api/attachments': () => uploads[next++]!.promise,
      [route]: () => ({ task: task('t2') }),
    });
    if (form === 'task dialog') await app.click('仕事を依頼', '.titlebar');
    if (form === 'instruction') await app.click('社員a1', '.sidebar');
    const field =
      form === 'task dialog'
        ? dialogText()
        : app.field(form === 'instruction' ? '追加指示' : '社長さんへの依頼内容');
    await write(field as HTMLTextAreaElement, 'この画像を見て');
    const paste = () =>
      app.step(() => {
        const event = new Event('paste', { bubbles: true, cancelable: true });
        Object.assign(event, { clipboardData: { files: [new File(['x'], 'image.png')] } });
        field.dispatchEvent(event);
      });
    const submitKey = () =>
      app.step(() => {
        field.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true }),
        );
      });

    // A failed save does not leave the form shut.
    await paste();
    expect(app.text()).toContain('添付を保存中…');
    await expect(app.click(submit, within)).rejects.toThrow('disabled');
    await app.step(() => uploads[0]!.resolve(serverError()));
    expect(app.text()).not.toContain('添付を保存中…');

    await paste();
    await submitKey();
    expect(sent(route)).toEqual([]);
    await app.step(() => uploads[1]!.resolve(Response.json({ path: '/files/image.png' })));
    await submitKey();
    expect(sent(route)).toEqual([
      expect.objectContaining({ prompt: expect.stringContaining('- /files/image.png') }),
    ]);
  });
});

test('looking at the task dialog keeps the selected agent and its draft (#197)', async () => {
  await open(snapshot());
  await app.click('社員a1', '.sidebar');
  await app.type('社員a1への依頼内容', '書きかけ');
  await app.click('仕事を依頼', '.titlebar');
  await press('Escape');

  expect(document.querySelector('[role=dialog]')).toBeNull();
  expect(app.field('社員a1への依頼内容').value).toBe('書きかけ');
});

test('a request that starts meanwhile takes neither the draft nor the reply box', async () => {
  const done = task('t1', { status: 'succeeded', completedAt: '2026-11-26T10:00:00.000Z' });
  const first = snapshot({ tasks: [done] });
  await open(first, { 'POST /api/tasks/t1/instruct': () => ({ ok: true }) });
  await app.click('社員a1', '.sidebar');
  await app.type('追加指示', '表も付');
  office = {
    ...first,
    observedAt: '2026-11-26T11:00:01.000Z',
    tasks: [task('t2', { createdAt: '2026-11-26T11:00:00.000Z' }), done],
  };
  await app.push({ type: 'snapshot', snapshot: office });

  expect(app.field('追加指示').value).toBe('表も付');
  await app.type('追加指示', 'けて');
  await app.click('送信');
  expect(sent('POST /api/tasks/t1/instruct')).toEqual([{ prompt: '表も付けて' }]);
  expect(sent('POST /api/tasks/t2/instruct')).toEqual([]);
});

test('the open request loads its own logs even when it was not chosen from a list', async () => {
  await open(snapshot({ tasks: [task('t1', { status: 'succeeded' })] }));
  await app.click('社員a1', '.sidebar');
  expect(app.requests.map(({ route }) => route)).toContain('GET /api/tasks/t1/logs');
});

test('the request of a deleted agent opens to be read, and closes again (#221)', async () => {
  const done = { status: 'succeeded' as const, completedAt: '2026-11-26T10:05:00.000Z' };
  await open(
    snapshot({
      tasks: [
        task('gone', {
          ...done,
          agentId: 'left',
          title: '前任の調査',
          resultSummary: '調査の結果',
        }),
        task('failed', { agentId: 'left', title: '前任の失敗', status: 'failed' }),
        task('t1', { ...done, title: '現職の仕事' }),
      ],
    }),
  );
  await app.click('仕事', '.sidebar [role="tablist"]');
  await app.click('現職の仕事', '.sidebar');
  expect(app.field('追加指示').value).toBe('');

  await app.click('前任の調査', '.sidebar');
  expect(app.text()).toContain('調査の結果');
  expect(app.text()).toContain('担当の社員が退職しているため');
  expect(() => app.field('追加指示')).toThrow('0 on screen');

  await app.click('前任の失敗', '.sidebar');
  await expect(app.click('続きから再開')).rejects.toThrow('0 on screen');
  await expect(app.click('もう一度依頼')).rejects.toThrow('0 on screen');

  await app.click('依頼の表示を閉じる');
  expect(app.text()).not.toContain('担当の社員が退職しているため');
});

describe('choosing a project for later requests (#238)', () => {
  const AT = '2026-12-01T00:00:00.000Z';
  const projects = [
    {
      id: 'p',
      name: '企画',
      directories: [{ path: '/repo', git: true, github: false }],
      useWorktree: true,
      createdAt: AT,
      updatedAt: AT,
    },
  ];
  const schedule = (patch: Partial<TaskSchedule> = {}): TaskSchedule => ({
    id: 's1',
    title: '朝の更新',
    prompt: '更新する',
    agentId: 'a1',
    projectId: 'p',
    time: '09:00',
    weekdays: [1],
    enabled: true,
    lastRunAt: null,
    lastScheduledAt: null,
    lastTaskId: null,
    lastError: null,
    missedAt: null,
    missedNoticedAt: null,
    runAt: null,
    settings: null,
    createdAt: AT,
    updatedAt: AT,
    ...patch,
  });
  const labelled = <T extends HTMLElement>(label: string) => {
    const found = [...document.querySelectorAll('[role=dialog] label')].find(({ textContent }) =>
      textContent?.startsWith(label),
    );
    return (found as HTMLLabelElement).control as T;
  };
  const pick = (id: string) =>
    app.step(() => {
      const select = labelled<HTMLSelectElement>('プロジェクト');
      select.value = id;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });

  test('a weekly request is saved with it, lists it and can be changed', async () => {
    await open(snapshot({ projects }), {
      'POST /api/schedules': () => {
        office = { ...office, schedules: [schedule()] };
        return { schedule: schedule() };
      },
      'PATCH /api/schedules/s1': () => ({ schedule: schedule({ projectId: null }) }),
    });
    await app.click('定期依頼', '.titlebar');
    await write(dialogText(), '更新する');
    await pick('p');
    expect(app.text()).toContain('送るたびに新しい worktree を作ります');
    await app.click('追加する', '[role=dialog]');
    expect(sent('POST /api/schedules')).toEqual([expect.objectContaining({ projectId: 'p' })]);
    expect(app.text()).toContain('・企画');

    await app.click('「朝の更新」を編集');
    expect(labelled<HTMLSelectElement>('プロジェクト').value).toBe('p');
    await pick('');
    await app.click('変更を保存', '[role=dialog]');
    expect(sent('PATCH /api/schedules/s1')).toEqual([expect.objectContaining({ projectId: null })]);
  });

  test('a deleted project is named as such and must be chosen again', async () => {
    const failed = {
      lastRunAt: AT,
      lastScheduledAt: AT,
      lastError: 'プロジェクトが見つかりません',
    };
    await open(
      snapshot({
        projects: [],
        schedules: [schedule(failed), schedule({ ...failed, id: 'r1', runAt: AT })],
      }),
    );
    await app.click('仕事', '.sidebar [role="tablist"]');
    expect(app.text()).toContain('予定の時刻に送れませんでした（プロジェクトが見つかりません）');
    await app.click('定期依頼', '.titlebar');
    expect(app.text()).toContain('依頼できませんでした: プロジェクトが見つかりません');
    expect(app.text()).toContain('・削除されたプロジェクト');

    await app.click('「朝の更新」を編集');
    expect(app.text()).toContain('プロジェクトが削除されています。選び直してください');
    await expect(app.click('変更を保存', '[role=dialog]')).rejects.toThrow('disabled');
    await pick('');
    expect(app.text()).not.toContain('プロジェクトが削除されています');
  });

  test('a reservation is made with it', async () => {
    const reserved = schedule({ id: 'r1', runAt: '2099-01-01T01:00:00.000Z' });
    await open(snapshot({ projects }), {
      'POST /api/schedules': () => {
        office = { ...office, schedules: [reserved] };
        return { schedule: reserved };
      },
    });
    await app.click('仕事を依頼', '.titlebar');
    await write(dialogText(), '更新する');
    await pick('p');
    await app.step(() => labelled<HTMLInputElement>('送信日時を指定').click());
    await app.step(() => {
      const field = document.querySelector<HTMLInputElement>('input[type=datetime-local]')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        field,
        '2099-01-01T10:00',
      );
      field.dispatchEvent(new InputEvent('input', { bubbles: true }));
    });
    await app.click('予約する', '[role=dialog]');
    expect(sent('POST /api/schedules')).toEqual([
      expect.objectContaining({ projectId: 'p', runAt: expect.any(String) }),
    ]);
    await app.click('仕事', '.sidebar [role="tablist"]');
    expect(app.text()).toContain('・企画');
  });
});
