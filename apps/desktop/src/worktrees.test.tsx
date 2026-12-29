import { describe, expect, test } from 'bun:test';
import { createElement, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Project, ProjectWorktree } from '@agents-office-app/domain';
import type { OfficeActions } from './application/actions/office-actions.ts';
import { WorktreeListItem } from './components/molecules/WorktreeListItem.tsx';
import { CurrentTaskCard } from './components/organisms/CurrentTaskCard.tsx';
import { ProjectModal } from './components/organisms/ProjectModal.tsx';
import {
  defaultWorktreePrTitle,
  formatAheadBehind,
  formatWorktreeTime,
  staleMergedWorktrees,
  taskWorktreeTarget,
  worktreeDeleteLoss,
} from './domain/project/worktree-format.ts';
import { createApiClient } from './infrastructure/api/http-client.ts';
import { agent, task } from './test-fixtures.ts';

const noop = () => {};
const actions: OfficeActions = {
  select: noop,
  openTask: noop,
  decide: noop,
  stopTask: noop,
  archiveTask: noop,
  retryTask: noop,
  resumeTask: noop,
  taskChanges: async () => [],
  instructTask: async () => true,
  assign: async () => true,
  openTaskModal: noop,
  openAgentModal: noop,
  openSettingsModal: noop,
  openWorktreesModal: noop,
  deleteAgent: noop,
  openInFinder: noop,
  openInTerminal: noop,
  sendReservation: noop,
  cancelReservation: noop,
  runDemo: noop,
  isBusy: () => false,
};

const sampleWorktree = (patch: Partial<ProjectWorktree> = {}): ProjectWorktree => ({
  target: '/Users/someone/.agents-office/worktrees/repo-1234abcd',
  top: '/Users/someone/repo',
  branch: 'agents-office/repo-1234abcd',
  original: 'main',
  createdAt: '2026-12-15T10:00:00.000Z',
  dirty: false,
  ahead: 2,
  behind: 1,
  github: true,
  inUse: false,
  tasks: [
    {
      id: 't1',
      title: '検索バーを改善',
      status: 'succeeded',
      createdAt: '2026-12-15T10:00:00.000Z',
    },
  ],
  ...patch,
});

describe('worktree domain formatters', () => {
  test('formats ahead/behind divergence and handles missing baseline', () => {
    expect(formatAheadBehind('main', 2, 1)).toBe('main 比: +2 / -1');
    expect(formatAheadBehind('main', 0, 0)).toBe('main と差分なし');
    expect(formatAheadBehind('', 0, 0)).toBe('元ブランチと比較できません');
    expect(formatAheadBehind('main', null, null)).toBe('元ブランチと比較できません');
  });

  test('shows times in local time, not as they are stored', () => {
    const local = new Date(2026, 11, 1, 9, 5);
    expect(formatWorktreeTime(local.toISOString())).toBe('2026/12/01 09:05');
    expect(formatWorktreeTime(undefined)).toBe('不明');
    expect(formatWorktreeTime(new Date(0).toISOString())).toBe('不明');
  });

  test('resolves worktree target from task metadata or legacy path', () => {
    expect(taskWorktreeTarget(task('t1', { projectId: null }))).toBeNull();
    expect(
      taskWorktreeTarget(
        task('t1', { projectId: 'p1', worktreeTargets: ['/Users/a/.agents-office/worktrees/x'] }),
      ),
    ).toBe('/Users/a/.agents-office/worktrees/x');
    expect(
      taskWorktreeTarget(
        task('t1', { projectId: 'p1', workspacePath: '/Users/a/.agents-office/worktrees/legacy' }),
      ),
    ).toBe('/Users/a/.agents-office/worktrees/legacy');
    expect(
      taskWorktreeTarget(task('t1', { projectId: 'p1', workspacePath: '/Users/a/repo' })),
    ).toBeNull();
  });

  test('picks linked task title or branch as default PR title', () => {
    expect(defaultWorktreePrTitle(sampleWorktree())).toBe('検索バーを改善');
    expect(defaultWorktreePrTitle(sampleWorktree({ tasks: [] }))).toBe(
      'agents-office/repo-1234abcd',
    );
  });
});

describe('stale merged worktree selection (#146)', () => {
  test('selects only merged, clean, untouched worktrees', () => {
    const now = new Date('2026-12-21T00:00:00.000Z');
    const merged = sampleWorktree({
      resolved: 'merge',
      mergedCommit: 'abc',
      ahead: 0,
      dirty: false,
      lastActivityAt: '2026-12-01T00:00:00.000Z',
    });
    expect(staleMergedWorktrees([merged], now, 7)).toEqual([merged]);
    expect(staleMergedWorktrees([merged], now, 30)).toEqual([]);
    expect(staleMergedWorktrees([{ ...merged, dirty: true }], now, 7)).toEqual([]);
    expect(staleMergedWorktrees([{ ...merged, inUse: true }], now, 7)).toEqual([]);
    expect(staleMergedWorktrees([{ ...merged, ignored: ['node_modules/'] }], now, 7)).toEqual([]);
  });
});

describe('worktree deletion warnings (#100)', () => {
  test('names the work a deletion would lose', () => {
    expect(worktreeDeleteLoss({ dirty: false, ahead: 0 })).toBeNull();
    expect(worktreeDeleteLoss({ dirty: false, ahead: null, unreachable: 0 })).toBeNull();
    expect(worktreeDeleteLoss({ dirty: true, ahead: null, unreachable: 0 })).toBe(
      '未コミットの変更',
    );
    expect(worktreeDeleteLoss({ dirty: false, ahead: null, unreachable: 2 })).toBe(
      'このブランチだけの 2 コミット',
    );
    expect(worktreeDeleteLoss({ dirty: true, ahead: null, unreachable: 2 })).toBe(
      '未コミットの変更と、このブランチだけの 2 コミット',
    );
    expect(worktreeDeleteLoss({ dirty: false, ahead: null, unreachable: null })).toBe(
      '元ブランチと比較できないコミット',
    );
    expect(worktreeDeleteLoss({ dirty: true, ahead: null, unreachable: null })).toBe(
      '未コミットの変更と、元ブランチと比較できないコミット',
    );
    expect(worktreeDeleteLoss({ dirty: false, ahead: null })).toBe(
      '元ブランチと比較できないコミット',
    );
    expect(worktreeDeleteLoss({ dirty: true, ahead: null })).toBe(
      '未コミットの変更と、元ブランチと比較できないコミット',
    );
    expect(worktreeDeleteLoss({ dirty: true, ahead: 0 })).toBe('未コミットの変更');
    expect(worktreeDeleteLoss({ dirty: false, ahead: 2 })).toBe('未マージの 2 コミット');
    expect(worktreeDeleteLoss({ dirty: true, ahead: 3 })).toBe(
      '未コミットの変更と未マージの 3 コミット',
    );
  });

  test('names ignored files apart from uncommitted changes', () => {
    expect(worktreeDeleteLoss({ dirty: false, ahead: 0, ignored: ['node_modules/'] })).toBe(
      'Git の管理対象外のファイル（node_modules/）',
    );
    expect(
      worktreeDeleteLoss({ dirty: true, ahead: 0, ignored: ['.env', 'a/', 'b/', 'c/', 'd/'] }),
    ).toBe('未コミットの変更と、Git の管理対象外のファイル（.env、a/、b/ ほか 2 件）');
  });

  test('the delete button says what is lost', () => {
    const render = (patch: Partial<ProjectWorktree>) =>
      renderToStaticMarkup(
        createElement(WorktreeListItem, {
          worktree: sampleWorktree(patch),
          highlighted: false,
          busy: false,
          onOpen: noop,
          onCreatePr: async () => true,
          onDelete: noop,
          onOpenTask: noop,
        }),
      );
    expect(render({ dirty: true, ahead: 2 })).toContain(
      'worktree と専用ブランチを削除します（未コミットの変更と未マージの 2 コミットも失われます）',
    );
    expect(render({ dirty: false, ahead: 0 })).toContain(
      'title="worktree と専用ブランチを削除します"',
    );
    const merged = render({ resolved: 'merge', mergedCommit: 'abc', dirty: false, ahead: 0 });
    expect(merged).toContain('マージ済み');
    expect(merged).not.toContain('失われます');
    expect(merged).not.toContain('未コミットの変更あり');
    expect(merged).toContain('main より先のコミットがないため PR を作成できません');
    const edited = render({ resolved: 'merge', mergedCommit: 'abc', dirty: true, ahead: 0 });
    expect(edited).toContain('未コミットの変更あり');
    expect(edited).toContain('未コミットの変更も失われます');
    expect(edited).not.toContain('マージ済み');

    const unknownBaseSafe = render({
      original: '',
      dirty: false,
      ahead: null,
      behind: null,
      unreachable: 0,
    });
    expect(unknownBaseSafe).toContain('title="worktree と専用ブランチを削除します"');
    expect(unknownBaseSafe).not.toContain('失われます');

    const unknownBaseUnpushed = render({
      original: '',
      dirty: false,
      ahead: null,
      behind: null,
      unreachable: 2,
    });
    expect(unknownBaseUnpushed).toContain(
      'worktree と専用ブランチを削除します（このブランチだけの 2 コミットも失われます）',
    );

    const unknownBaseIndeterminate = render({
      original: '',
      dirty: false,
      ahead: null,
      behind: null,
      unreachable: null,
    });
    expect(unknownBaseIndeterminate).toContain(
      'worktree と専用ブランチを削除します（元ブランチと比較できないコミットも失われます）',
    );
  });

  test('the API client asks to force only when told to', async () => {
    const calls: string[] = [];
    const client = createApiClient(
      async () => ({ baseUrl: 'http://127.0.0.1:4318', token: 'secret' }),
      async (url) => {
        calls.push(String(url));
        return Response.json({ ok: true });
      },
    );
    await client.deleteProjectWorktree('p1', '/wt/a');
    await client.deleteProjectWorktree('p1', '/wt/a', true);
    expect(calls).toEqual([
      'http://127.0.0.1:4318/api/projects/p1/worktrees?target=%2Fwt%2Fa',
      'http://127.0.0.1:4318/api/projects/p1/worktrees?target=%2Fwt%2Fa&force=1',
    ]);
  });
});

describe('WorktreeListItem component', () => {
  test('renders branch, linked task, dirty/clean, ahead/behind, and actions', () => {
    const html = renderToStaticMarkup(
      createElement(WorktreeListItem, {
        worktree: sampleWorktree(),
        highlighted: true,
        busy: false,
        onOpen: noop,
        onCreatePr: async () => true,
        onDelete: noop,
        onOpenTask: noop,
      }),
    );
    expect(html).toContain('agents-office/repo-1234abcd');
    expect(html).toContain('検索バーを改善');
    expect(html).toContain('未コミットなし');
    expect(html).toContain('main 比: +2 / -1');
    expect(html).toContain('Finder');
    expect(html).toContain('エディタ');
    expect(html).toContain('PR を作成');
    expect(html).toContain('削除');
    expect(html).toContain('data-highlighted="true"');
  });

  test('disables delete and PR when worktree is in use, and hides PR on non-GitHub repos', () => {
    const inUseHtml = renderToStaticMarkup(
      createElement(WorktreeListItem, {
        worktree: sampleWorktree({ inUse: true, dirty: true }),
        highlighted: false,
        busy: false,
        onOpen: noop,
        onCreatePr: async () => true,
        onDelete: noop,
        onOpenTask: noop,
      }),
    );
    expect(inUseHtml).toContain('使用中');
    expect(inUseHtml).toContain('未コミットの変更あり');
    expect(inUseHtml).toContain('進行中の依頼が使用しているため削除できません');
    expect(inUseHtml).toContain('disabled=""');

    const nonGitHubHtml = renderToStaticMarkup(
      createElement(WorktreeListItem, {
        worktree: sampleWorktree({ github: false }),
        highlighted: false,
        busy: false,
        onOpen: noop,
        onCreatePr: async () => true,
        onDelete: noop,
        onOpenTask: noop,
      }),
    );
    expect(nonGitHubHtml).not.toContain('PR を作成');
  });

  test('keeps PR enabled and shows default-base hint when original branch is unknown (#102)', () => {
    const unknownBaseHtml = renderToStaticMarkup(
      createElement(WorktreeListItem, {
        worktree: sampleWorktree({ original: '', ahead: null, behind: null }),
        highlighted: false,
        busy: false,
        defaultPrOpen: true,
        onOpen: noop,
        onCreatePr: async () => true,
        onDelete: noop,
        onOpenTask: noop,
      }),
    );
    expect(unknownBaseHtml).toContain('元ブランチと比較できません');
    expect(unknownBaseHtml).toContain('ベースブランチは GitHub の既定ブランチになります');
    expect(unknownBaseHtml).toContain('title="ブランチを push して GitHub の PR を作成します"');
    expect(unknownBaseHtml).not.toMatch(
      /disabled=""[^>]*title="ブランチを push して GitHub の PR を作成します"/,
    );

    const knownBaseHtml = renderToStaticMarkup(
      createElement(WorktreeListItem, {
        worktree: sampleWorktree({ original: 'main', ahead: 1, behind: 0 }),
        highlighted: false,
        busy: false,
        defaultPrOpen: true,
        onOpen: noop,
        onCreatePr: async () => true,
        onDelete: noop,
        onOpenTask: noop,
      }),
    );
    expect(knownBaseHtml).not.toContain('ベースブランチは GitHub の既定ブランチになります');
  });

  test('marks active and deleted other-project worktrees and blocks delete/PR for active ones (#102)', () => {
    const activeOtherHtml = renderToStaticMarkup(
      createElement(WorktreeListItem, {
        worktree: sampleWorktree({ otherProject: { id: 'p2', name: 'Project B' } }),
        highlighted: false,
        busy: false,
        onOpen: noop,
        onCreatePr: async () => true,
        onDelete: noop,
        onOpenTask: noop,
      }),
    );
    expect(activeOtherHtml).toContain('別プロジェクト: Project B');
    expect(activeOtherHtml).toContain(
      'title="別プロジェクト「Project B」の worktree のため PR を作成できません"',
    );
    expect(activeOtherHtml).toContain(
      'title="別プロジェクト「Project B」の worktree のため削除できません"',
    );
    expect(activeOtherHtml).toMatch(
      /disabled=""[^>]*title="別プロジェクト「Project B」の worktree のため PR を作成できません"/,
    );
    expect(activeOtherHtml).toMatch(
      /disabled=""[^>]*title="別プロジェクト「Project B」の worktree のため削除できません"/,
    );

    const deletedOtherHtml = renderToStaticMarkup(
      createElement(WorktreeListItem, {
        worktree: sampleWorktree({ otherProject: { id: 'p2', name: null } }),
        highlighted: false,
        busy: false,
        onOpen: noop,
        onCreatePr: async () => true,
        onDelete: noop,
        onOpenTask: noop,
      }),
    );
    expect(deletedOtherHtml).toContain('削除済みプロジェクト');
    expect(deletedOtherHtml).toContain('title="ブランチを push して GitHub の PR を作成します"');
    expect(deletedOtherHtml).not.toContain('disabled=""');
  });
});

describe('worktree navigation links', () => {
  test('ProjectModal shows worktree manager button only for projects with git folders', () => {
    const projects: readonly Project[] = [
      {
        id: 'p-git',
        name: 'Gitプロジェクト',
        directories: [{ path: '/repo', git: true, github: true }],
        useWorktree: true,
        createdAt: '2026-12-15T10:00:00.000Z',
        updatedAt: '2026-12-15T10:00:00.000Z',
      },
      {
        id: 'p-plain',
        name: '通常フォルダ',
        directories: [{ path: '/plain', git: false, github: false }],
        useWorktree: false,
        createdAt: '2026-12-15T10:00:00.000Z',
        updatedAt: '2026-12-15T10:00:00.000Z',
      },
    ];
    const html = renderToStaticMarkup(
      createElement(ProjectModal, {
        projects,
        canBrowse: false,
        onPickDirectory: async () => null,
        onCreate: async () => {},
        onUpdate: async () => {},
        onDelete: async () => {},
        onOpenWorktrees: noop,
        onClose: noop,
      }),
    );
    expect(html).toContain('「Gitプロジェクト」の worktree を管理');
    expect(html).not.toContain('「通常フォルダ」の worktree を管理');
  });

  test('CurrentTaskCard links to the task worktree in the project worktree manager', () => {
    const opened: Array<{ projectId: string; focusTarget?: string }> = [];
    const target = '/Users/someone/.agents-office/worktrees/repo-1234abcd';
    const current = task('t1', {
      status: 'succeeded',
      projectId: 'p1',
      worktreeTargets: [target],
    });
    const props = {
      task: current,
      history: [current],
      allTasks: [current],
      executions: [],
      agents: [agent('a1')],
      queuedCount: 0,
      logs: [],
      actions: {
        ...actions,
        openWorktreesModal: (projectId: string, focusTarget?: string) => {
          opened.push({ projectId, focusTarget });
        },
      },
    };
    const html = renderToStaticMarkup(createElement(CurrentTaskCard, props));
    expect(html).toContain('worktree を管理');

    const findLink = (node: ReactNode): { onClick: () => void } | undefined => {
      if (!isValidElement<{ children?: ReactNode; className?: string; onClick?: () => void }>(node))
        return;
      if (node.type === 'button' && node.props.className?.includes('task-worktree-link')) {
        return node.props as { onClick: () => void };
      }
      return [node.props.children].flat().map(findLink).find(Boolean);
    };
    const button = findLink(CurrentTaskCard(props));
    expect(button).toBeDefined();
    button?.onClick();
    expect(opened).toEqual([{ projectId: 'p1', focusTarget: target }]);
  });
});

describe('worktree API client endpoints', () => {
  test('calls list, delete, open, and pr endpoints on /api/projects/:id/worktrees', async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    const client = createApiClient(
      async () => ({ baseUrl: 'http://127.0.0.1:4318', token: 'secret' }),
      async (url, init) => {
        calls.push({
          url: String(url),
          method: init?.method ?? 'GET',
          ...(typeof init?.body === 'string' ? { body: init.body } : {}),
        });
        if (init?.method === 'GET') {
          return Response.json({ worktrees: [sampleWorktree()] });
        }
        if (
          init?.method === 'POST' &&
          typeof init.body === 'string' &&
          init.body.includes('"cleanup"')
        ) {
          return Response.json({ deleted: [], skipped: [] });
        }
        if (
          init?.method === 'POST' &&
          typeof init.body === 'string' &&
          init.body.includes('"pr"')
        ) {
          return Response.json({
            url: 'https://github.com/org/repo/pull/1',
            branch: 'agents-office/repo-1234abcd',
          });
        }
        return Response.json({ ok: true });
      },
    );

    const list = await client.listProjectWorktrees('p1');
    expect(list).toHaveLength(1);
    await client.openProjectWorktree('p1', '/wt/a', 'editor');
    const pr = await client.createProjectWorktreePr('p1', {
      target: '/wt/a',
      title: 'Fix',
      draft: true,
    });
    expect(pr.url).toBe('https://github.com/org/repo/pull/1');
    await client.deleteProjectWorktree('p1', '/wt/a');
    const cleanup = await client.cleanupStaleMergedWorktrees('p1', 14);
    expect(cleanup.deleted).toEqual([]);
    expect(cleanup.skipped).toEqual([]);

    expect(calls).toEqual([
      { url: 'http://127.0.0.1:4318/api/projects/p1/worktrees', method: 'GET' },
      {
        url: 'http://127.0.0.1:4318/api/projects/p1/worktrees',
        method: 'POST',
        body: JSON.stringify({ action: 'open', target: '/wt/a', app: 'editor' }),
      },
      {
        url: 'http://127.0.0.1:4318/api/projects/p1/worktrees',
        method: 'POST',
        body: JSON.stringify({ action: 'pr', target: '/wt/a', title: 'Fix', draft: true }),
      },
      {
        url: 'http://127.0.0.1:4318/api/projects/p1/worktrees?target=%2Fwt%2Fa',
        method: 'DELETE',
      },
      {
        url: 'http://127.0.0.1:4318/api/projects/p1/worktrees',
        method: 'POST',
        body: JSON.stringify({ action: 'cleanup', olderThanDays: 14 }),
      },
    ]);
  });
});
