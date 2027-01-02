// @vitest-environment happy-dom
import { afterEach, expect, test } from 'bun:test';
import type { ChangeSummary } from '@agents-office-app/domain';
import { mountApp } from './test-app.ts';
import { snapshot, task } from './test-fixtures.ts';

let app: Awaited<ReturnType<typeof mountApp>>;
afterEach(() => app.unmount());

const card: ChangeSummary = {
  branch: 'agents-office/test',
  original: 'main',
  version: 'v1',
  files: ['日本語 空白.txt', 'binary'],
  additions: 1,
  deletions: 1,
};
const preview: ChangeSummary = {
  ...card,
  preview: {
    truncated: true,
    files: [
      {
        file: card.files[0]!,
        patch: '@@ -1 +1 @@\n-before\n+<img src=x onerror=alert(1)>',
        binary: false,
        truncated: true,
        undecodable: false,
      },
      { file: 'binary', patch: '', binary: true, truncated: false, undecodable: false },
    ],
  },
};
const open = async (post: Parameters<typeof mountApp>[0][string]) => {
  app = await mountApp({
    'GET /api/snapshot': () =>
      snapshot({ tasks: [task('t1', { status: 'succeeded', projectId: 'project' })] }),
    'GET /api/tasks/t1/changes': () => [card],
    'POST /api/tasks/t1/changes': post,
  });
  await app.click('社員a1', '.sidebar');
};

test('shows a collapsible text patch per file, with symbols, limits and binary notices', async () => {
  await open((body) => [Reflect.get(body as object, 'action') === 'preview' ? preview : card]);
  await app.click('差分を見る');
  const toggle = document.querySelector<HTMLButtonElement>('[aria-expanded][aria-controls]')!;
  expect(toggle.getAttribute('aria-expanded')).toBe('true');
  expect(app.requests.at(-1)?.body).toEqual({
    branch: card.branch,
    version: 'v1',
    action: 'preview',
  });
  const details = document.querySelector<HTMLDetailsElement>('.change-preview details')!;
  expect(details.open).toBe(false);
  await app.step(() => details.querySelector('summary')!.click());
  expect(details.open).toBe(true);
  expect(document.querySelector('.change-preview__added')?.textContent).toContain('+<img');
  expect(document.querySelector('.change-preview__deleted')?.textContent).toContain('-before');
  expect(document.querySelector('.change-preview img')).toBeNull();
  expect(document.querySelector('.change-preview pre')?.getAttribute('tabindex')).toBe('0');
  expect(app.text()).toContain('バイナリファイルの差分は表示できません');
  expect(app.text()).toContain('100 ファイル・1 ファイル 32 KiB・合計 256 KiB');
  expect(app.text()).toContain('このファイルの差分は途中で省略しました');
  await app.click('差分を閉じる');
  expect(document.querySelector('.change-preview')).toBeNull();
  await app.click('差分をエディタで開く');
  expect(app.requests.at(-1)?.body).toMatchObject({ action: 'diff' });
  await app.click('日本語 空白.txt', '.change-card');
  expect(app.requests.at(-1)?.body).toMatchObject({ action: 'open', file: card.files[0] });
});

test('colours only changed lines and explains omitted and undecodable files', async () => {
  const file = { binary: false, truncated: false, undecodable: false };
  const header = 'diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n';
  const files = [
    { ...file, file: 'x', patch: `${header}--- old\n+++ new\n${header}+last` },
    { ...file, file: 'omitted', patch: '', truncated: true },
    { ...file, file: 'sjis', patch: '@@ -0,0 +1 @@\n+\ufffd', undecodable: true },
  ];
  await open((body) => [
    Reflect.get(body as object, 'action') === 'preview'
      ? { ...card, preview: { files, truncated: true } }
      : card,
  ]);
  await app.click('差分を見る');
  const [changed, omitted, sjis] = document.querySelectorAll('.change-preview details');
  const lines = (name: string) =>
    [...changed!.querySelectorAll(`.change-preview__${name}`)].map((el) => el.textContent?.trim());
  expect(lines('added')).toEqual(['+++ new', '+last']);
  expect(lines('deleted')).toEqual(['--- old']);
  expect(omitted!.querySelector('pre')).toBeNull();
  expect(omitted!.textContent).toContain('合計の表示上限に達したため');
  expect(sjis!.textContent).toContain('UTF-8 として読めない');
  expect(sjis!.textContent).toContain('差分をエディタで開く');
});

test('hides stale patches while a new action is pending and after a version conflict', async () => {
  const response = Promise.withResolvers<Response>();
  await open((body) =>
    Reflect.get(body as object, 'action') === 'preview' ? [preview] : response.promise,
  );
  await app.click('差分を見る');
  expect(document.querySelector('.change-preview')).not.toBeNull();
  await app.click('破棄');
  await app.click('作業ツリーと専用ブランチを削除しますか？');
  expect(document.querySelector('.change-preview')).toBeNull();
  await app.step(() =>
    response.resolve(Response.json({ error: '変更内容が更新されました' }, { status: 409 })),
  );
  expect(app.text()).toContain('変更内容が更新されました');
  expect(document.querySelector('.change-preview')).toBeNull();
  await app.click('再読み込み');
  expect(document.querySelector('.change-preview')).toBeNull();
  expect(app.text()).toContain('差分を見る');
});

test('opening a file or the editor keeps the diff being read, until it fails (#256)', async () => {
  let failing = false;
  await open((body) => {
    if (failing) return Response.json({ error: '変更内容が更新されました' }, { status: 409 });
    return [Reflect.get(body as object, 'action') === 'preview' ? preview : card];
  });
  await app.click('差分を見る');
  const details = document.querySelector<HTMLDetailsElement>('.change-preview details')!;
  await app.step(() => details.querySelector('summary')!.click());
  await app.click('差分をエディタで開く');
  await app.click('日本語 空白.txt', '.change-card');
  expect(document.querySelector('.change-preview details')).toBe(details);
  expect(details.open).toBe(true);

  failing = true;
  await app.click('差分をエディタで開く');
  expect(document.querySelector('.change-preview')).toBeNull();
});

test('opening a diff at the end of the conversation does not scroll past it (#253)', async () => {
  await open((body) => [Reflect.get(body as object, 'action') === 'preview' ? preview : card]);
  const log = document.querySelector<HTMLElement>('.chat__scroll')!;
  Object.defineProperty(log, 'scrollHeight', { configurable: true, value: 500 });
  // Following jumps to the end again when the conversation changes; reading a diff ends that.
  await app.click('差分を見る');
  log.scrollTop = 120;
  await app.push({
    type: 'snapshot',
    snapshot: snapshot({
      tasks: [task('t1', { status: 'succeeded', projectId: 'project', resultSummary: '長い追記' })],
    }),
  });
  expect(log.scrollTop).toBe(120);
});

test('a successful action with another version never keeps the previous preview', async () => {
  await open((body) => [
    Reflect.get(body as object, 'action') === 'preview' ? preview : { ...card, version: 'v2' },
  ]);
  await app.click('差分を見る');
  await app.click('日本語 空白.txt', '.change-card');
  expect(document.querySelector('.change-preview')).toBeNull();
  await app.click('差分を見る');
  expect(app.requests.at(-1)?.body).toMatchObject({ action: 'preview', version: 'v2' });
});

test('a worktree that cannot be read says why and leaves the others usable', async () => {
  const broken = {
    ...card,
    branch: 'agents-office/moved',
    files: [],
    error: 'feature/x に切り替わっています',
  };
  app = await mountApp({
    'GET /api/snapshot': () =>
      snapshot({ tasks: [task('t1', { status: 'succeeded', projectId: 'project' })] }),
    'GET /api/tasks/t1/changes': () => [broken, card],
  });
  await app.click('社員a1', '.sidebar');
  const [first, second] = document.querySelectorAll('.change-card');
  expect(first?.querySelector('[role=alert]')?.textContent).toContain('feature/x');
  expect(first?.textContent).not.toContain('破棄');
  expect(second?.textContent).toContain('元のブランチへマージ');
});

test('discarding names the files Git ignores before they are lost', async () => {
  app = await mountApp({
    'GET /api/snapshot': () =>
      snapshot({ tasks: [task('t1', { status: 'succeeded', projectId: 'project' })] }),
    'GET /api/tasks/t1/changes': () => [{ ...card, files: [], ignored: ['result.csv'] }],
    'POST /api/tasks/t1/changes': () => [{ ...card, resolved: 'discard' }],
  });
  await app.click('社員a1', '.sidebar');
  await app.click('破棄', '.change-card');
  const confirm = document.querySelector<HTMLButtonElement>('.change-card .button--danger')!;
  expect(confirm.textContent).toContain('result.csv');
  await app.step(() => confirm.click());
  expect(app.requests.at(-1)?.body).toEqual({
    branch: card.branch,
    version: 'v1',
    action: 'discard',
    discardIgnored: true,
  });
});
