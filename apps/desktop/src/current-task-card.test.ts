import { describe, expect, test } from 'bun:test';
import { createElement, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { OfficeActions } from './application/actions/office-actions.ts';
import { CurrentTaskCard } from './components/organisms/CurrentTaskCard.tsx';
import { TaskSummary } from './components/molecules/TaskSummary.tsx';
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
  sendReservation: () => {},
  cancelReservation: () => {},
  instructTask: async () => true,
  assign: async () => true,
  openTaskModal: noop,
  openAgentModal: noop,
  openSettingsModal: noop,
  openWorktreesModal: noop,
  deleteAgent: noop,
  openInFinder: noop,
  openInTerminal: noop,
  runDemo: noop,
  isBusy: () => false,
};

/** Keys given to siblings in the same list of children, anywhere in the tree a component returns. */
const duplicateSiblingKeys = (node: ReactNode): string[] => {
  if (!isValidElement<{ children?: ReactNode }>(node)) return [];
  const children = ([] as ReactNode[]).concat(node.props.children ?? []).flat();
  const keys = children.flatMap((child) =>
    isValidElement(child) && child.key !== null ? [child.key] : [],
  );
  const duplicates = keys.filter((key, index) => keys.indexOf(key) !== index);
  return [...duplicates, ...children.flatMap(duplicateSiblingKeys)];
};

describe('current task card', () => {
  test('offers retry only for failed and cancelled root requests', () => {
    const render = (current: ReturnType<typeof task>) =>
      renderToStaticMarkup(
        createElement(CurrentTaskCard, {
          task: current,
          history: [current],
          allTasks: [current],
          executions: [],
          agents: [agent('a1')],
          queuedCount: 0,
          logs: [],
          actions,
        }),
      );
    for (const status of ['failed', 'cancelled'] as const) {
      expect(render(task('t1', { status }))).toContain('もう一度依頼</button>');
      expect(render(task('t1', { status, parentTaskId: 'parent' }))).not.toContain('もう一度依頼');
    }
    for (const status of [
      'queued',
      'running',
      'waiting_approval',
      'delegated',
      'succeeded',
    ] as const) {
      expect(render(task('t1', { status }))).not.toContain('もう一度依頼');
    }
  });

  test('retry uses the displayed task ID and is disabled while submitting', () => {
    const retried: string[] = [];
    const current = task('t1', { status: 'failed' });
    const props = {
      task: current,
      history: [current],
      allTasks: [current],
      executions: [],
      agents: [agent('a1')],
      queuedCount: 0,
      logs: [],
      actions: { ...actions, retryTask: (id: string) => retried.push(id) },
    };
    const findButton = (node: ReactNode): { onClick: () => void } | undefined => {
      if (!isValidElement<{ children?: ReactNode; onClick: () => void }>(node)) return;
      if (node.type === 'button' && node.props.children === 'もう一度依頼') return node.props;
      const child =
        isValidElement<Parameters<typeof TaskSummary>[0]>(node) && node.type === TaskSummary
          ? TaskSummary(node.props)
          : node.props.children;
      return [child].flat().map(findButton).find(Boolean);
    };
    const button = findButton(CurrentTaskCard(props));
    expect(button).toBeDefined();
    button?.onClick();
    expect(retried).toEqual(['t1']);
    const busy = {
      ...props,
      actions: { ...props.actions, isBusy: (key: string) => key === 'retry:t1' },
    };
    expect(renderToStaticMarkup(createElement(CurrentTaskCard, busy))).toContain(
      'disabled="">もう一度依頼',
    );
  });

  test('offers resume only for non-archived failed and cancelled root requests', () => {
    const render = (current: ReturnType<typeof task>) =>
      renderToStaticMarkup(
        createElement(CurrentTaskCard, {
          task: current,
          history: [current],
          allTasks: [current],
          executions: [],
          agents: [agent('a1')],
          queuedCount: 0,
          logs: [],
          actions,
        }),
      );
    for (const status of ['failed', 'cancelled'] as const) {
      expect(render(task('t1', { status }))).toContain('続きから再開</button>');
      expect(render(task('t1', { status, parentTaskId: 'parent' }))).not.toContain('続きから再開');
      expect(render(task('t1', { status, archivedAt: '2026-11-26T11:00:00.000Z' }))).not.toContain(
        '続きから再開',
      );
    }
    for (const status of [
      'queued',
      'running',
      'waiting_approval',
      'delegated',
      'succeeded',
    ] as const) {
      expect(render(task('t1', { status }))).not.toContain('続きから再開');
    }
  });

  test('resume uses the displayed task ID and is disabled while submitting', () => {
    const resumed: string[] = [];
    const current = task('t1', { status: 'cancelled' });
    const props = {
      task: current,
      history: [current],
      allTasks: [current],
      executions: [],
      agents: [agent('a1')],
      queuedCount: 0,
      logs: [],
      actions: { ...actions, resumeTask: (id: string) => resumed.push(id) },
    };
    const findButton = (node: ReactNode): { onClick: () => void } | undefined => {
      if (!isValidElement<{ children?: ReactNode; onClick: () => void }>(node)) return;
      if (node.type === 'button' && node.props.children === '続きから再開') return node.props;
      const child =
        isValidElement<Parameters<typeof TaskSummary>[0]>(node) && node.type === TaskSummary
          ? TaskSummary(node.props)
          : node.props.children;
      return [child].flat().map(findButton).find(Boolean);
    };
    const button = findButton(CurrentTaskCard(props));
    expect(button).toBeDefined();
    button?.onClick();
    expect(resumed).toEqual(['t1']);
    const busy = {
      ...props,
      actions: { ...props.actions, isBusy: (key: string) => key === 'resume:t1' },
    };
    expect(renderToStaticMarkup(createElement(CurrentTaskCard, busy))).toContain(
      'disabled="">続きから再開',
    );
  });

  test('the conversation and the reply box do not share a React key', () => {
    const current = task('t1', { status: 'succeeded', completedAt: '2026-11-26T10:05:00.000Z' });
    const props = {
      task: current,
      history: [current],
      allTasks: [current],
      executions: [],
      agents: [agent('a1')],
      queuedCount: 0,
      logs: [],
      actions,
    };
    expect(renderToStaticMarkup(createElement(CurrentTaskCard, props))).toContain('追加の指示');
    expect(duplicateSiblingKeys(CurrentTaskCard(props))).toEqual([]);
  });
});
