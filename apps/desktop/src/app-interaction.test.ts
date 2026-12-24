// @vitest-environment happy-dom
import { afterEach, describe, expect, test } from 'bun:test';
import { PLAN_APPROVAL_TOOL, serializeDelegationPlan } from '@agents-office-app/domain';
import type { OfficeSnapshot } from '@agents-office-app/domain';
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
