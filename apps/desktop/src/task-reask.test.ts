import { describe, expect, test } from 'bun:test';
import { appendAttachments, splitAttachments } from './domain/task/attachments.ts';
import { taskFormFromTask } from './domain/task/task-form.ts';
import { TaskSummary } from './components/molecules/TaskSummary.tsx';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { task } from './test-fixtures.ts';

describe('past request form (#243)', () => {
  test('copies all form settings and leaves relay and reservation empty', () => {
    const original = task('t1', {
      projectId: 'p1',
      provider: 'codex',
      model: 'custom',
      effort: 'high',
    });
    expect(taskFormFromTask(original)).toEqual({
      title: original.title,
      prompt: original.prompt,
      agentId: original.agentId,
      provider: 'codex',
      model: 'custom',
      effort: 'high',
      projectId: 'p1',
      workspacePath: original.workspacePath,
      runAt: null,
      relay: [],
    });
    expect(taskFormFromTask({ ...original, worktreeTargets: ['/tmp/tree'] })).toMatchObject({
      workspacePath: '',
      projectId: 'p1',
    });
    expect(taskFormFromTask({ ...original, worktreeTargets: [] }).workspacePath).toBe(
      original.workspacePath,
    );
  });

  test('splits only a trailing attachment list and appends it exactly once', () => {
    const quoted = '引用\n\n添付ファイル:\n- /quoted.txt\n\n調べて';
    const saved = appendAttachments(quoted, ['/files/a.txt', '/files/b.txt']);
    const split = splitAttachments(saved);
    expect(split).toEqual({ prompt: quoted, paths: ['/files/a.txt', '/files/b.txt'] });
    expect(appendAttachments(split.prompt, split.paths)).toBe(saved);
    expect(splitAttachments(quoted)).toEqual({ prompt: quoted, paths: [] });
    expect(splitAttachments('本文のみ')).toEqual({ prompt: '本文のみ', paths: [] });
  });

  test('offers editing only for finished root requests, including archived and retired ones', () => {
    for (const status of [
      'queued',
      'running',
      'waiting_approval',
      'delegated',
      'succeeded',
      'failed',
      'cancelled',
    ] as const) {
      for (const parentTaskId of [null, 'parent']) {
        const html = renderToStaticMarkup(
          createElement(TaskSummary, {
            task: task('t1', { status, parentTaskId, archivedAt: '2026-12-01' }),
            agentDeleted: true,
            queuedCount: 0,
            stopBusy: false,
            retryBusy: false,
            resumeBusy: false,
            onStop: () => {},
            onRetry: () => {},
            onResume: () => {},
            onEditRequest: () => {},
          }),
        );
        expect(html.includes('内容を変えて依頼')).toBe(
          !parentTaskId && ['succeeded', 'failed', 'cancelled'].includes(status),
        );
      }
    }
  });
});
