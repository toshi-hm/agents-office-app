import { describe, expect, test } from 'bun:test';
import sample from '../../../widget/Fixtures/widget-feed.sample.json';
import { buildWidgetFeed, WIDGET_TASKS_PER_STATUS } from './state/index.ts';
import type { Agent, OfficeSnapshot, Task, TaskStatus } from './types/index.ts';

const agent: Agent = {
  id: 'a1',
  displayName: '担当A',
  role: 'employee',
  teamId: 't1',
  teamName: '開発部',
  provider: 'demo',
  model: '',
  effort: 'medium',
  workspacePath: '/private/workspace',
  avatarColor: '#000000',
  statusNote: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const task = (index: number, status: TaskStatus): Task => ({
  id: `${status}-${index}`,
  title: `仕事 ${index}`,
  prompt: 'secret prompt',
  kind: 'task',
  status,
  agentId: agent.id,
  provider: 'demo',
  model: '',
  effort: 'medium',
  workspacePath: agent.workspacePath,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
  completedAt: null,
  resultSummary: null,
  errorMessage: null,
});

const snapshot = (tasks: readonly Task[]): OfficeSnapshot => ({
  observedAt: '2026-01-02T00:00:00.000Z',
  settings: {
    commonPrompt: '',
    macFileAccess: false,
    integrations: [],
    logRetentionDays: 30,
    autoDeleteMergedWorktree: false,
    planApproval: false,
  },
  health: {
    operatingState: 'normal',
    slotsUsed: 1,
    slotsTotal: 4,
    queuedTasks: 0,
    runningExecutions: 1,
    pendingApprovals: 0,
    externalSessionsCount: 0,
  },
  teams: [],
  agents: [agent],
  tasks,
  executions: [],
  approvals: [],
  externalSessions: [],
  agentActivities: { [agent.id]: 'working' },
  agentWork: {},
});

describe('buildWidgetFeed', () => {
  test('counts every task while listing a capped, newest-first set per status', () => {
    const done = Array.from({ length: WIDGET_TASKS_PER_STATUS + 5 }, (_, i) =>
      task(i, 'succeeded'),
    );
    const feed = buildWidgetFeed(snapshot([...done, task(0, 'running')]));

    expect(feed.taskTotals.succeeded).toBe(WIDGET_TASKS_PER_STATUS + 5);
    expect(feed.taskTotals.running).toBe(1);
    const listed = feed.tasks.filter((item) => item.status === 'succeeded');
    expect(listed).toHaveLength(WIDGET_TASKS_PER_STATUS);
    expect(listed[0]?.id).toBe(`succeeded-${WIDGET_TASKS_PER_STATUS + 4}`);
    expect(feed.tasks.some((item) => item.id === 'running-0')).toBe(true);
  });

  test('reports the task an agent is busy with and leaves prompts and paths out', () => {
    const feed = buildWidgetFeed(snapshot([task(1, 'running'), task(2, 'waiting_approval')]));

    expect(feed.agents[0]).toMatchObject({ activity: 'working', currentTaskTitle: '仕事 2' });
    expect(JSON.stringify(feed)).not.toContain('secret prompt');
    expect(JSON.stringify(feed)).not.toContain('/private/workspace');
  });

  test('counts delegated tasks and leaves archived tasks out', () => {
    const archived = { ...task(1, 'succeeded'), archivedAt: '2026-01-02T00:00:00.000Z' };
    const feed = buildWidgetFeed(snapshot([archived, task(2, 'delegated')]));

    expect(feed.taskTotals.delegated).toBe(1);
    expect(feed.taskTotals.succeeded).toBe(0);
    expect(feed.tasks.map((item) => item.id)).toEqual(['delegated-2']);
    expect(feed.agents[0]?.currentTaskTitle).toBe('仕事 2');
  });

  test('leaves out subtasks of an archived request', () => {
    const parent = { ...task(1, 'succeeded'), archivedAt: '2026-01-02T00:00:00.000Z' };
    const child = { ...task(2, 'succeeded'), parentTaskId: parent.id };
    const grandchild = { ...task(3, 'failed'), parentTaskId: child.id };
    const feed = buildWidgetFeed(snapshot([parent, child, grandchild, task(4, 'succeeded')]));

    expect(feed.tasks.map((item) => item.id)).toEqual(['succeeded-4']);
    expect(feed.taskTotals.succeeded).toBe(1);
    expect(feed.taskTotals.failed).toBe(0);
  });

  test('marks a stopped backend', () => {
    expect(buildWidgetFeed(snapshot([]), false).serverRunning).toBe(false);
  });

  test('does not include error details containing paths', () => {
    const path = '/private/error-workspace';
    const failed = { ...task(1, 'failed'), errorMessage: `Failed to run in ${path}` };
    const feed = buildWidgetFeed(snapshot([failed]));
    expect(feed.tasks[0]?.status).toBe('failed');
    expect(feed.tasks[0]).not.toHaveProperty('errorMessage');
    expect(JSON.stringify(feed)).not.toContain(path);
  });

  test('the Swift sample fixture has the same keys as a generated feed', () => {
    const feed = buildWidgetFeed(snapshot([task(1, 'running')]));

    expect(Object.keys(sample).sort()).toEqual(Object.keys(feed).sort());
    expect(Object.keys(sample.agents[0] ?? {}).sort()).toEqual(
      Object.keys(feed.agents[0] ?? {}).sort(),
    );
    expect(Object.keys(sample.tasks[0] ?? {}).sort()).toEqual(
      Object.keys(feed.tasks[0] ?? {}).sort(),
    );
    expect(Object.keys(sample.taskTotals).sort()).toEqual(Object.keys(feed.taskTotals).sort());
  });
});
