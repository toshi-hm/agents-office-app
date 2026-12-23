import { describe, expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { CreateTaskInput, Project } from '@agents-office-app/domain';
import type { OfficeRepository } from './domain/ports/office-repository.ts';
import { createTaskUseCases } from './application/actions/task-use-cases.ts';
import { QuickTaskForm } from './components/molecules/QuickTaskForm.tsx';
import { requestSubmitLabel, resolveProjectSelection } from './domain/project/project-format.ts';
import { applyTemplateToQuickTask } from './domain/task/task-form.ts';
import { TEAMS, agent } from './test-fixtures.ts';

const AT = '2026-12-16T00:00:00.000Z';
const project = (id: string, patch: Partial<Project> = {}): Project => ({
  id,
  name: `案件${id}`,
  directories: [{ path: `/work/${id}`, git: true, github: false }],
  useWorktree: false,
  createdAt: AT,
  updatedAt: AT,
  ...patch,
});

const renderForm = (busy: boolean) =>
  renderToStaticMarkup(
    createElement(QuickTaskForm, {
      agent: agent('a1'),
      projects: [project('p1', { useWorktree: true })],
      busy,
      onAssign: async () => true,
      onOpenTaskModal: () => {},
      voice: () => null,
    }),
  );

describe('quick task form (#76)', () => {
  test('the submit button says what is happening while a request is sent', () => {
    expect(requestSubmitLabel(undefined, false)).toBe('依頼する');
    expect(requestSubmitLabel(project('p1', { useWorktree: true }), false)).toBe('依頼する');
    expect(requestSubmitLabel(undefined, true)).toBe('送信中…');
    expect(requestSubmitLabel(project('p1'), true)).toBe('送信中…');
    expect(requestSubmitLabel(project('p1', { useWorktree: true }), true)).toBe(
      'worktree を作成中…',
    );
    // No git folder means no worktree to check out.
    expect(
      requestSubmitLabel(
        project('p1', {
          useWorktree: true,
          directories: [{ path: '/work/plain', git: false, github: false }],
        }),
        true,
      ),
    ).toBe('送信中…');
  });

  test('a deleted project falls back to none instead of keeping its id', () => {
    const projects = [project('p1'), project('p2')];
    expect(resolveProjectSelection(projects, 'p2')).toEqual({ project: projects[1], value: 'p2' });
    expect(resolveProjectSelection(projects, 'gone')).toEqual({ project: undefined, value: '' });
    expect(resolveProjectSelection(projects, '')).toEqual({ project: undefined, value: '' });
  });

  test('a relay template inserted from QuickTaskForm keeps its relay steps (#158)', () => {
    const agents = [agent('p1', { role: 'president' }), agent('a1'), agent('a2')];
    const inserted = applyTemplateToQuickTask(
      { prompt: '', relay: [] },
      'テーマを調査',
      [
        { agentId: 'a1', prompt: '結果を執筆' },
        { agentId: 'a2', prompt: '最終校正' },
      ],
      agents,
    );
    expect(inserted.prompt).toBe('テーマを調査');
    expect(inserted.relay).toEqual([
      { agentId: 'a1', prompt: '結果を執筆' },
      { agentId: 'a2', prompt: '最終校正' },
    ]);

    // Appending to existing text keeps the relay; a plain template preserves it.
    const appended = applyTemplateToQuickTask(inserted, '補足事項', [], agents);
    expect(appended.prompt).toBe('テーマを調査\n補足事項');
    expect(appended.relay).toEqual(inserted.relay);

    // Steps for deleted agents are dropped, as in the task modal.
    const filtered = applyTemplateToQuickTask(
      { prompt: '', relay: [] },
      '調査',
      [
        { agentId: 'deleted-agent', prompt: '削除済み社員の工程' },
        { agentId: 'a1', prompt: '結果を執筆' },
      ],
      agents,
    );
    expect(filtered.relay).toEqual([{ agentId: 'a1', prompt: '結果を執筆' }]);
  });

  test('assign forwards relay steps inserted from QuickTaskForm to createTask', async () => {
    const created: CreateTaskInput[] = [];
    const api = {
      createTask: async (input: CreateTaskInput) => {
        created.push(input);
        return { id: 't1' };
      },
    } as unknown as OfficeRepository;
    const useCases = createTaskUseCases({
      api,
      store: { refresh: async () => {} } as never,
      bridge: {} as never,
      run: async (_key, action) => {
        await action();
        return true;
      },
      push: () => {},
      visitDesk: () => {},
      showTask: () => {},
      navigationMark: () => 0,
      select: () => {},
    });
    await useCases.assign('p1', 'テーマを調査', undefined, [
      { agentId: 'a1', prompt: '  結果を執筆  ' },
    ]);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      agentId: 'p1',
      prompt: 'テーマを調査',
      relay: [{ agentId: 'a1', prompt: '結果を執筆' }],
    });

    await useCases.assign('p1', '素の依頼');
    expect(created[1]).not.toHaveProperty('relay');
  });

  test('assign leaves the form only once the request was accepted', async () => {
    const steps: string[] = [];
    let accept = false;
    const useCases = createTaskUseCases({
      api: {
        createTask: async () => {
          steps.push('create');
          if (!accept) throw new Error('worktree を作れませんでした');
          return { id: 't1' };
        },
      } as unknown as OfficeRepository,
      store: { refresh: async () => {} } as never,
      bridge: {} as never,
      run: async (_key, action) =>
        action().then(
          () => true,
          () => false,
        ),
      push: () => {},
      visitDesk: () => steps.push('visit'),
      showTask: () => steps.push('show'),
      navigationMark: () => 0,
      select: () => {},
    });
    // Moving to the agent unmounts the form, so a refused request must not do it.
    expect(await useCases.assign('p1', '長い依頼文')).toBe(false);
    expect(steps).toEqual(['create']);
    accept = true;
    expect(await useCases.assign('p1', '長い依頼文')).toBe(true);
    expect(steps).toEqual(['create', 'create', 'visit', 'show']);
  });

  test('renders with agents and teams for relay templates without showing relay steps initially', () => {
    const html = renderToStaticMarkup(
      createElement(QuickTaskForm, {
        agent: agent('p1', { role: 'president' }),
        projects: [],
        busy: false,
        onAssign: async () => true,
        onOpenTaskModal: () => {},
        voice: () => null,
        agents: [agent('p1'), agent('a1')],
        teams: TEAMS,
        templates: (_insert) => createElement('button', { type: 'button' }, '依頼テンプレート'),
      }),
    );
    expect(html).toContain('依頼テンプレート');
    expect(html).not.toContain('完了したら次に頼む');
  });

  test('marks the submit button busy only while sending', () => {
    const idle = renderForm(false);
    expect(idle).toContain('依頼する');
    expect(idle).not.toContain('aria-busy');
    expect(idle).not.toContain('readonly');
    const sending = renderForm(true);
    expect(sending).toContain('aria-busy="true"');
    expect(sending).toContain('送信中…');
    expect(sending).toContain('readOnly');
  });
});
