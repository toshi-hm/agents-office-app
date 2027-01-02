// @vitest-environment happy-dom
import { afterEach, describe, expect, test } from 'bun:test';
import { PLAN_APPROVAL_TOOL, serializeDelegationPlan } from '@agents-office-app/domain';
import type { OfficeSnapshot, TaskSchedule } from '@agents-office-app/domain';
import { createTauriBridge } from './infrastructure/tauri/create-bridge.ts';
import { mountApp } from './test-app.ts';
import { agent, approval, snapshot, task } from './test-fixtures.ts';

type Backend = Parameters<typeof mountApp>[0];

let app: Awaited<ReturnType<typeof mountApp>>;
let office: OfficeSnapshot;

const open = async (
  initial: OfficeSnapshot,
  backend: Backend = {},
  props?: Parameters<typeof mountApp>[1],
) => {
  office = initial;
  app = await mountApp({ 'GET /api/snapshot': () => office, ...backend }, props);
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

test('a plan whose agent has left says so and must be reassigned (#254)', async () => {
  const pending = approval('ap1', {
    agentId: 'p1',
    toolName: PLAN_APPROVAL_TOOL,
    detail: serializeDelegationPlan([{ to: 'gone', title: '調査', instructions: '調べる' }]),
  });
  const agents = [...snapshot().agents, agent('m1', { role: 'dept_manager', provider: 'claude' })];
  await open(snapshot({ agents, approvals: [pending] }), {
    'POST /api/approvals/ap1/decide': () => ({ approval: { ...pending, status: 'approved' } }),
  });
  const select = document.querySelector<HTMLSelectElement>('[aria-label="担当社員"]')!;
  expect(select.selectedOptions[0]?.textContent).toContain('退職した社員');
  await expect(app.click('許可')).rejects.toThrow('disabled');

  await app.step(() => {
    select.value = 'm1';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(select.textContent).not.toContain('退職した社員');
  await app.click('許可');
  expect(sent('POST /api/approvals/ap1/decide')).toEqual([
    { decision: 'allow', delegations: [{ to: 'm1', title: '調査', instructions: '調べる' }] },
  ]);
});

test('what is written to the president survives looking at an agent, until it is sent (#255)', async () => {
  const label = '社長さんへの依頼内容';
  const created = task('t1', { agentId: 'p1' });
  await open(snapshot(), {
    'POST /api/tasks': () => {
      office = { ...office, tasks: [created] };
      return { task: created };
    },
  });
  await app.type(label, '長い依頼');
  await app.click('社員a1', '.sidebar');
  await press('Escape');
  expect(app.field(label).value).toBe('長い依頼');

  await app.click('依頼する');
  await press('Escape');
  expect(app.field(label).value).toBe('');
});

test('the palette keeps the chosen item when a new request pushes it down (#257)', async () => {
  const found = (id: string) => task(id, { agentId: 'a1', title: `資料 ${id}` });
  await open(snapshot({ tasks: [found('t2'), found('t1')] }));
  await press('k', true);
  const input = document.querySelector<HTMLInputElement>('.palette__input')!;
  await write(input, '資料');
  await app.step(() =>
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })),
  );
  const chosen = () => document.querySelector('.palette [aria-selected=true]')?.textContent;
  expect(chosen()).toContain('資料 t1');
  office = { ...office, tasks: [found('t3'), ...office.tasks] };
  await app.push({ type: 'snapshot', snapshot: office });
  expect(document.querySelectorAll('.palette__item')).toHaveLength(3);
  expect(chosen()).toContain('資料 t1');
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

describe('unsent drafts outlast their form', () => {
  const withReply = () =>
    snapshot({ tasks: [task('t1', { status: 'succeeded', completedAt: '2026-11-26T10:00:00Z' })] });

  test('a reply and a quick request survive another agent and the mini office (#279)', async () => {
    await open(withReply());
    await app.click('社員a1', '.sidebar');
    await app.type('追加指示', '返事の下書き');
    await app.click('かんたん依頼', '[role=tablist]');
    await app.type('社員a1への依頼内容', '次の仕事');

    await app.click('社長さん', '.sidebar');
    await app.click('社員a1', '.sidebar');
    await press('m', true, true);
    expect(document.querySelector('.app')?.getAttribute('data-mode')).toBe('mini');
    await press('m', true, true);

    const value = (label: string) =>
      document.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${label}"]`)?.value;
    expect(value('追加指示')).toBe('返事の下書き');
    expect(value('社員a1への依頼内容')).toBe('次の仕事');
  });

  test('a reply sent while another agent is shown does not come back', async () => {
    const reply = Promise.withResolvers<{ ok: true }>();
    await open(withReply(), { 'POST /api/tasks/t1/instruct': () => reply.promise });
    await app.click('社員a1', '.sidebar');
    await app.type('追加指示', '表も');
    await app.click('送信');
    await app.click('社長さん', '.sidebar');
    await app.step(() => reply.resolve({ ok: true }));
    await app.click('社員a1', '.sidebar');
    expect(app.field('追加指示').value).toBe('');
  });

  test.each([
    ['社長さんへの依頼内容', null, 0],
    ['追加指示', '社員a1', 0],
    [null, null, 1],
  ] as const)(
    'an update waits for %s written in a form not on screen (#280)',
    async (label, from, restarts) => {
      let restarted = 0;
      const bridge = {
        ...createTauriBridge(),
        checkForUpdate: async () => '9.9.9',
        installUpdate: async () => {},
        restartApp: async () => void restarted++,
      };
      await open(withReply(), {}, { bridge });
      if (from) await app.click(from, '.sidebar');
      if (label) await app.type(label, '書きかけ');
      await app.click(from ? '社長さん' : '社員a1', '.sidebar');
      await app.click('アップデート');
      await app.step(() => {});
      expect(restarted).toBe(restarts);
    },
  );
});

describe('the requests handed to subordinates (#278)', () => {
  const parent = task('r', { agentId: 'p1', title: '親の依頼', status: 'succeeded' });
  const child = (agentId: string) =>
    task('s1', { agentId, title: '調査', status: 'succeeded', parentTaskId: 'r' });
  const openChild = async (office: OfficeSnapshot) => {
    await open(office);
    await app.click('社長さん', '.sidebar');
    await app.click('調査', '.inspector .subtasks');
    return document.querySelector('.inspector')!;
  };

  test('open that request, not what the agent does now', async () => {
    const now = task('s2', { agentId: 'a1', title: '別の仕事', status: 'running' });
    const inspector = await openChild(snapshot({ tasks: [now, child('a1'), parent] }));
    expect(inspector.querySelector<HTMLSelectElement>('.conversation-picker')?.value).toBe('s1');
  });

  test('open to be read after the agent was deleted', async () => {
    const inspector = await openChild(snapshot({ tasks: [child('gone'), parent] }));
    expect(inspector.getAttribute('aria-label')).toBe('退職した社員の依頼');
    expect(inspector.textContent).toContain('調査');
  });
});

describe('managing worktrees', () => {
  test('a list asked for after a failed deletion never lands under another project (#284)', async () => {
    const project = (id: string) => ({
      id,
      name: `企画${id}`,
      directories: [{ path: `/repo/${id}`, git: true, github: false }],
      useWorktree: true,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    });
    const worktrees = [
      {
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
      },
    ];
    const late = Promise.withResolvers<object>();
    let asked = 0;
    await open(snapshot({ projects: [project('1'), project('2')] }), {
      'GET /api/projects/1/worktrees': () => (asked++ ? late.promise : { worktrees }),
      'GET /api/projects/2/worktrees': () => ({ worktrees: [] }),
      'DELETE /api/projects/1/worktrees': serverError,
    });
    await app.click('プロジェクト');
    await app.click('「企画1」の worktree を管理');
    const remove = () =>
      app.step(() =>
        [...document.querySelectorAll<HTMLButtonElement>('.worktree-item__actions button')]
          .at(-1)!
          .click(),
      );
    await remove();
    await remove();
    expect(asked).toBe(2);
    const select = document.querySelector<HTMLSelectElement>('#worktree-project-select')!;
    await app.step(() => {
      select.value = '2';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await app.step(() => late.resolve({ worktrees }));
    expect(app.text()).not.toContain('agents-office/one');
  });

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
const press = (key: string, metaKey = false, shiftKey = false) =>
  app.step(() => {
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key, metaKey, shiftKey, bubbles: true, cancelable: true }),
    );
  });
const write = (field: HTMLTextAreaElement | HTMLInputElement, value: string) =>
  app.step(() => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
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

describe('editing a past request (#243)', () => {
  const select = async (label: string, value: string) => {
    const field = [...document.querySelectorAll<HTMLSelectElement>('[role=dialog] select')].find(
      (element) => element.closest('label')?.textContent?.includes(label),
    )!;
    await app.step(() => {
      field.value = value;
      field.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };
  const submit = () =>
    document.querySelector<HTMLButtonElement>('[role=dialog] button[type=submit]')!;

  test('opens without creating anything, edits, and sends once with saved settings and attachments', async () => {
    const original = task('t1', {
      status: 'succeeded',
      title: '調査の件',
      prompt: '調べて\n\n添付ファイル:\n- /files/a.txt',
      provider: 'codex',
      model: '',
      effort: 'high',
      workspacePath: '/work/original',
      relay: { steps: [{ agentId: 'p1', prompt: '続き' }], nextTaskId: null },
    });
    await open(snapshot({ tasks: [original] }), {
      'POST /api/tasks': () => ({ task: task('new') }),
    });
    await app.click('社員a1', '.sidebar');
    await app.click('内容を変えて依頼');
    expect(app.field('依頼内容').value).toBe('調べて');
    expect(app.field('件名（省略可）').value).toBe('調査の件');
    expect(app.field('作業フォルダ').value).toBe('/work/original');
    expect(app.text()).toContain('a.txt');
    expect(sent('POST /api/tasks')).toEqual([]);
    await app.type('依頼内容', '。短く');
    await app.click('依頼する', '[role=dialog]');
    expect(sent('POST /api/tasks')).toEqual([
      {
        title: '調査の件',
        prompt: '調べて。短く\n\n添付ファイル:\n- /files/a.txt',
        agentId: 'a1',
        kind: 'task',
        provider: 'codex',
        model: '',
        effort: 'high',
        workspacePath: '/work/original',
      },
    ]);
    expect(office.tasks[0]).toEqual(original);
    expect(sent('POST /api/schedules')).toEqual([]);
  });

  test('an archived request of a retired agent requires new selections before sending', async () => {
    const original = task('t1', {
      status: 'failed',
      archivedAt: '2026-12-01T00:00:00Z',
      agentId: 'retired',
      projectId: 'deleted',
      model: 'old-model',
      workspacePath: '/removed/tree',
      worktreeTargets: ['/removed/tree'],
    });
    await open(snapshot({ tasks: [original] }));
    await app.click('仕事', '.sidebar [role=tablist]');
    await app.click('アーカイブ', '.sidebar');
    await app.click('仕事t1', '.sidebar');
    await app.click('内容を変えて依頼');
    expect(app.field('作業フォルダ').value).toBe('');
    expect(submit().disabled).toBe(true);
    expect(app.text()).toContain('担当する社員を選び直してください');
    await select('担当する社員', 'a1');
    expect(submit().disabled).toBe(true);
    expect(app.text()).toContain('プロジェクトが削除されています');
    await select('プロジェクト', '');
    expect(submit().disabled).toBe(false);
    expect(sent('POST /api/tasks')).toEqual([]);
    await press('Escape');
    await app.click('仕事を依頼', '.titlebar');
    expect(app.field('依頼内容').value).toBe('');
    expect(app.field('件名（省略可）').value).toBe('');
  });

  test('shows inherited attachment checks and omitted worktree attachment paths (#245-1,3)', async () => {
    await open(
      snapshot({
        tasks: [
          task('t1', {
            status: 'succeeded',
            projectId: 'p1',
            worktreeTargets: ['/old/tree'],
            prompt: '調べて\n\n添付ファイル:\n- /old/tree/a.txt\n- /files/missing.png',
          }),
        ],
      }),
    );
    await app.click('社員a1', '.sidebar');
    await app.click('内容を変えて依頼');
    const dialog = document.querySelector('[role=dialog]')!;
    expect(dialog.textContent).toContain('元のファイルが残っているか確認してください');
    expect(dialog.textContent).toContain('元の場所を確認できないため、次の添付を外しました');
    expect(dialog.textContent).toContain('/old/tree/a.txt');
    expect(dialog.querySelector('button[aria-label="a.txtを外す"]')).toBeNull();
    expect(dialog.querySelector('button[aria-label="missing.pngを外す"]')).not.toBeNull();
  });

  test('changing the assignee keeps a reasked workspace but adopts the new agent settings (#245-4)', async () => {
    await open(
      snapshot({
        tasks: [
          task('t1', {
            status: 'succeeded',
            workspacePath: '/work/original',
            provider: 'codex',
            effort: 'high',
          }),
        ],
      }),
      {
        'POST /api/tasks': () => ({ task: task('new') }),
      },
    );
    await app.click('社員a1', '.sidebar');
    await app.click('内容を変えて依頼');
    await select('担当する社員', 'p1');
    expect(app.field('作業フォルダ').value).toBe('/work/original');
    await app.click('依頼する', '[role=dialog]');
    expect(sent('POST /api/tasks')).toEqual([
      expect.objectContaining({
        agentId: 'p1',
        workspacePath: '/work/original',
        provider: 'demo',
        model: '',
        effort: 'medium',
      }),
    ]);
    await app.click('仕事を依頼', '.titlebar');
    await select('担当する社員', 'a1');
    expect(app.field('作業フォルダ').value).toBe('/Users/someone/work');
  });

  test('a fresh dialog with no agents shows no reselect error (#245-8)', async () => {
    await open(snapshot({ agents: [] }));
    await app.click('仕事を依頼', '.titlebar');
    expect(document.querySelector('[role=dialog]')?.textContent).not.toContain(
      '担当する社員を選び直してください',
    );
    expect(submit().disabled).toBe(true);
  });

  test('an unavailable model blocks submission until a model is selected', async () => {
    await open(snapshot({ tasks: [task('t1', { status: 'cancelled', model: 'removed-model' })] }));
    await app.click('社員a1', '.sidebar');
    await app.click('内容を変えて依頼');
    expect(submit().disabled).toBe(true);
    expect(app.text()).toContain('モデルが選択肢にありません');
    await select('モデル', '');
    expect(submit().disabled).toBe(false);
    await press('Escape');
    expect(sent('POST /api/tasks')).toEqual([]);
  });
});

test('reasking a worktree request retains its project and respects composing submit keys (#243)', async () => {
  const original = task('t1', {
    status: 'succeeded',
    projectId: 'p1',
    worktreeTargets: ['/gone/worktree'],
    workspacePath: '/gone/worktree',
  });
  await open(
    snapshot({
      tasks: [original],
      projects: [
        {
          id: 'p1',
          name: 'プロジェクト1',
          directories: [{ path: '/repo', git: true, github: false }],
          useWorktree: true,
          createdAt: original.createdAt,
          updatedAt: original.updatedAt,
        },
      ],
    }),
    { 'POST /api/tasks': () => ({ task: task('new') }) },
  );
  await app.click('社員a1', '.sidebar');
  await app.click('内容を変えて依頼');
  expect(app.text()).toContain('プロジェクト1');
  expect(app.text()).not.toContain('/gone/worktree');
  await app.step(() =>
    app.field('依頼内容').dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        metaKey: true,
        isComposing: true,
        bubbles: true,
      }),
    ),
  );
  expect(sent('POST /api/tasks')).toEqual([]);
  await app.step(() =>
    app.field('依頼内容').dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        metaKey: true,
        bubbles: true,
      }),
    ),
  );
  expect(sent('POST /api/tasks')).toEqual([expect.objectContaining({ projectId: 'p1' })]);
  expect(sent('POST /api/tasks')[0]).not.toHaveProperty('workspacePath');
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

describe('what was already written survives a change of form', () => {
  test('specifying a quick request in detail carries it over, and sending it empties the quick form', async () => {
    const created = task('t9', { agentId: 'p1', title: '資料を作る', prompt: '資料を作る' });
    await open(snapshot(), { 'POST /api/tasks': () => ({ task: created }) });
    await app.type('社長さんへの依頼内容', '資料を作る');
    await app.click('詳しく指定する');
    expect(dialogText().value).toBe('資料を作る');

    // Going back without sending keeps it where it was.
    await press('Escape');
    expect(app.field('社長さんへの依頼内容').value).toBe('資料を作る');

    await app.click('詳しく指定する');
    await app.click('依頼する', '[role=dialog]');
    expect(sent('POST /api/tasks')).toMatchObject([{ prompt: '資料を作る', agentId: 'p1' }]);
    await press('Escape');
    expect(app.field('社長さんへの依頼内容').value).toBe('');
  });

  test('editing a schedule or a project keeps the new one being written', async () => {
    const project = { id: 'j1', name: '既存', directories: [], useWorktree: false };
    await open(
      snapshot({
        schedules: [
          {
            id: 's1',
            title: '朝の確認',
            prompt: '朝の確認をする',
            agentId: 'a1',
            time: '09:00',
            weekdays: [1],
            enabled: true,
            runAt: null,
            lastRunAt: null,
            lastTaskId: null,
            missedNoticedAt: null,
          } as unknown as TaskSchedule,
        ],
        projects: [project] as unknown as OfficeSnapshot['projects'],
      }),
    );
    await app.click('定期依頼', '.titlebar');
    await write(dialogText(), '書きかけの依頼');
    const edit = (name: string) =>
      app.step(() =>
        document.querySelector<HTMLButtonElement>(`[aria-label="「${name}」を編集"]`)!.click(),
      );
    await edit('朝の確認');
    expect(dialogText().value).toBe('朝の確認をする');
    await app.click('編集をやめる', '[role=dialog]');
    expect(dialogText().value).toBe('書きかけの依頼');
    await press('Escape');

    await app.click('プロジェクト', '.titlebar');
    const name = () => document.querySelector<HTMLInputElement>('[role=dialog] [data-autofocus]')!;
    await write(name(), '書きかけの名前');
    await edit('既存');
    expect(name().value).toBe('既存');
    await app.click('編集をやめる', '[role=dialog]');
    expect(name().value).toBe('書きかけの名前');
  });

  test('the worktree button asks before dropping a project being written', async () => {
    const project = {
      id: 'j1',
      name: '既存',
      directories: [{ path: '/r', git: true, github: false }],
      useWorktree: true,
    };
    await open(snapshot({ projects: [project] as unknown as OfficeSnapshot['projects'] }), {
      'GET /api/projects/j1/worktrees': () => ({ worktrees: [] }),
    });
    const title = () => document.querySelector('[role=dialog] h2')?.textContent;
    const worktrees = () =>
      app.step(() =>
        document
          .querySelector('[aria-label="「既存」の worktree を管理"]')!
          .closest('button')!
          .click(),
      );
    const name = () => document.querySelector<HTMLInputElement>('[role=dialog] [data-autofocus]')!;
    await app.click('プロジェクト', '.titlebar');
    await write(name(), '書きかけの名前');
    await worktrees();
    expect(title()).toBe('プロジェクト');
    expect(name().value).toBe('書きかけの名前');
    await app.click('書きかけを破棄して開く', '[role=dialog]');
    expect(title()).toContain('worktree');

    await press('Escape');
    await app.click('プロジェクト', '.titlebar');
    await worktrees();
    expect(title()).toContain('worktree');
  });
});

test('a dialog without a field takes the focus, so keys never reach the form behind it', async () => {
  await open(snapshot({ tasks: [task('t1', { status: 'succeeded' })] }), {
    'POST /api/tasks/t1/instruct': () => ({ ok: true }),
  });
  const key = (name: string, init: KeyboardEventInit = {}) =>
    app.step(() =>
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init }),
      ),
    );
  await app.click('社員a1', '.sidebar');
  await app.type('追加指示', '書きかけ');
  await app.step(() => app.field('追加指示').focus());
  await key('k', { metaKey: true });
  await write(document.querySelector<HTMLInputElement>('.palette__input')!, '日報');
  await key('Enter');

  const dialog = document.querySelector('[role=dialog]')!;
  expect(dialog.querySelector('h2')?.textContent).toBe('日報');
  expect(document.activeElement).toBe(dialog);
  await key('Tab', { shiftKey: true });
  expect(document.activeElement).not.toBe(dialog);
  expect(dialog.contains(document.activeElement)).toBe(true);
  await key('Enter', { metaKey: true });
  expect(sent('POST /api/tasks/t1/instruct')).toEqual([]);
  await key('Escape');
  expect(document.querySelector('[role=dialog]')).toBeNull();
  expect(app.field('追加指示').value).toBe('書きかけ');
});

test('a lined-up request whose employee was deleted has to be given to someone else', async () => {
  const president = agent('p1', { role: 'president', teamId: null, displayName: '社長さん' });
  await open(snapshot({ agents: [agent('a1'), agent('b1'), president] }), {
    'GET /api/templates': () => ({
      templates: [
        {
          id: 'x',
          name: '調べて書く',
          prompt: '調べる',
          agentId: null,
          relay: [{ agentId: 'b1', prompt: '書く' }],
        },
      ],
    }),
  });
  const choose = (selector: string, value: string) =>
    app.step(() => {
      const select = document.querySelector<HTMLSelectElement>(selector)!;
      select.value = value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
  const assignee = () =>
    document.querySelector<HTMLSelectElement>('.relay-steps select')!.selectedOptions[0]
      ?.textContent;
  const submit = () =>
    document.querySelector<HTMLButtonElement>('.quick-assign button[type=submit]')!;
  await app.click('依頼テンプレート');
  await choose('.template-picker select', 'x');
  await app.click('依頼欄に差し込む');
  expect(assignee()).toContain('社員b1');
  expect(submit().disabled).toBe(false);

  office = { ...office, agents: office.agents.filter(({ id }) => id !== 'b1') };
  await app.push({ type: 'snapshot', snapshot: office });
  expect(assignee()).toBe('選び直してください');
  expect(submit().disabled).toBe(true);
  await choose('.relay-steps select', 'a1');
  expect(submit().disabled).toBe(false);
});

test('an employee is not saved before the chosen picture is ready', async () => {
  const original = globalThis.createImageBitmap;
  const decoded = Promise.withResolvers<ImageBitmap>();
  globalThis.createImageBitmap = (() => decoded.promise) as typeof createImageBitmap;
  try {
    await open(snapshot(), { 'POST /api/agents': () => ({ agent: agent('n1') }) });
    await app.step(() =>
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'n', metaKey: true, shiftKey: true, bubbles: true }),
      ),
    );
    await app.type('名前', '佐藤');
    const input = document.querySelector<HTMLInputElement>('.avatar-field__input')!;
    Object.defineProperty(input, 'files', { value: [new File(['x'], 'a.png')] });
    await app.step(() => input.dispatchEvent(new Event('change', { bubbles: true })));
    const save = () =>
      document.querySelector<HTMLButtonElement>('[role=dialog] button[type=submit]')!;
    expect(save().textContent).toContain('画像を準備中');
    expect(save().disabled).toBe(true);

    await app.step(() => decoded.reject(new Error('unreadable')));
    expect(app.text()).toContain('この画像は読み込めませんでした');
    expect(save().disabled).toBe(false);
  } finally {
    globalThis.createImageBitmap = original;
  }
});
