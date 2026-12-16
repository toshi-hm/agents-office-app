import { describe, expect, test } from 'bun:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Project } from '@agents-office-app/domain';
import { QuickTaskForm } from './components/molecules/QuickTaskForm.tsx';
import { requestSubmitLabel, resolveProjectSelection } from './domain/project/project-format.ts';
import { agent } from './test-fixtures.ts';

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

  test('marks the submit button busy only while sending', () => {
    const idle = renderForm(false);
    expect(idle).toContain('依頼する');
    expect(idle).not.toContain('aria-busy');
    const sending = renderForm(true);
    expect(sending).toContain('aria-busy="true"');
    expect(sending).toContain('送信中…');
  });
});
