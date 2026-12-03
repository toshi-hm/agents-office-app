import { describe, expect, test } from 'bun:test';
import { createElement, isValidElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { OfficeActions } from './application/actions/office-actions.ts';
import { CurrentTaskCard } from './components/organisms/CurrentTaskCard.tsx';
import { agent, task } from './test-fixtures.ts';

const noop = () => {};
const actions: OfficeActions = {
  select: noop, openTask: noop, decide: noop, stopTask: noop, archiveTask: noop,
  instructTask: async () => true, assign: async () => true, openTaskModal: noop,
  openAgentModal: noop, openSettingsModal: noop, deleteAgent: noop, openInFinder: noop,
  openInTerminal: noop, runDemo: noop, isBusy: () => false,
};

/** Keys given to siblings in the same list of children, anywhere in the tree a component returns. */
const duplicateSiblingKeys = (node: ReactNode): string[] => {
  if (!isValidElement<{ children?: ReactNode }>(node)) return [];
  const children = ([] as ReactNode[]).concat(node.props.children ?? []).flat();
  const keys = children.flatMap((child) => (isValidElement(child) && child.key !== null ? [child.key] : []));
  const duplicates = keys.filter((key, index) => keys.indexOf(key) !== index);
  return [...duplicates, ...children.flatMap(duplicateSiblingKeys)];
};

describe('current task card', () => {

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
