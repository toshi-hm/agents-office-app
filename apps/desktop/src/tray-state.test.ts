import { describe, expect, test } from 'bun:test';
import { ACTIVITY_LABELS, type AgentActivity } from '@agents-office-app/domain';
import {
  TRAY_MAX_ACTIVE_TASKS,
  areTrayStatesEqual,
  buildTrayState,
  serializeTrayState,
} from './domain/office/tray-state.ts';
import { agent, approval, snapshot, task } from './test-fixtures.ts';

describe('buildTrayState', () => {
  test('returns loading while connecting or before the first snapshot arrives', () => {
    expect(buildTrayState(null, 'connecting')).toEqual({ status: 'loading' });
    expect(buildTrayState(null, 'live')).toEqual({ status: 'loading' });
    expect(buildTrayState(snapshot(), 'connecting')).toEqual({ status: 'loading' });
  });

  test('hides stale running data when disconnected or reconnecting', () => {
    const stale = snapshot({
      tasks: [task('t1', { status: 'running', title: '古い仕事' })],
      approvals: [approval('ap1')],
      agentActivities: { a1: 'working', p1: 'error' },
    });

    expect(buildTrayState(stale, 'reconnecting')).toEqual({ status: 'reconnecting' });
    expect(buildTrayState(stale, 'offline')).toEqual({ status: 'offline' });
    expect(buildTrayState(null, 'reconnecting')).toEqual({ status: 'reconnecting' });
    expect(buildTrayState(null, 'offline')).toEqual({ status: 'offline' });
  });

  test('summarizes slots, task counts, error agents, active tasks, and all agents in team order', () => {
    const data = snapshot({
      health: {
        operatingState: 'normal',
        slotsUsed: 3,
        slotsTotal: 4,
        queuedTasks: 2,
        runningExecutions: 3,
        pendingApprovals: 1,
        externalSessionsCount: 0,
      },
      agents: [
        agent('a1', { displayName: '開発太郎', role: 'employee' }),
        agent('m1', { displayName: '開発部長', role: 'dept_manager' }),
        agent('p1', {
          displayName: '社長さん',
          role: 'president',
          teamId: 'exec',
          teamName: '経営',
        }),
      ],
      tasks: [
        task('t-run', {
          agentId: 'a1',
          status: 'running',
          title: '  ログ基盤の\n調査  ',
          updatedAt: '2026-11-26T10:02:00.000Z',
        }),
        task('t-wait', {
          agentId: 'p1',
          status: 'waiting_approval',
          title: 'リリース承認',
          updatedAt: '2026-11-26T10:01:00.000Z',
        }),
        task('t-q1', { agentId: 'm1', status: 'queued', title: '順番待ち1' }),
        task('t-q2', { agentId: 'm1', status: 'queued', title: '順番待ち2' }),
        task('t-done', { agentId: 'a1', status: 'succeeded', title: '終わった仕事' }),
        task('t-fail', { agentId: 'm1', status: 'failed', title: '失敗した仕事' }),
      ],
      approvals: [approval('ap1', { agentId: 'p1', taskId: 't-wait' })],
      agentActivities: {
        a1: 'working',
        m1: 'error',
        p1: 'waiting_approval',
      },
    });

    expect(buildTrayState(data, 'live')).toEqual({
      status: 'ready',
      summary: {
        slotsUsed: 3,
        slotsTotal: 4,
        runningCount: 3,
        pendingApprovals: 1,
        errorCount: 1,
        runningTasks: 1,
        queuedTasks: 2,
        waitingApprovalTasks: 1,
      },
      activeTasks: [
        { agentName: '社長さん', title: 'リリース承認', statusLabel: '承認待ち' },
        { agentName: '開発太郎', title: 'ログ基盤の 調査', statusLabel: '実行中' },
      ],
      hiddenActiveTaskCount: 0,
      agents: [
        { displayName: '社長さん', activityLabel: ACTIVITY_LABELS.waiting_approval },
        { displayName: '開発部長', activityLabel: ACTIVITY_LABELS.error },
        { displayName: '開発太郎', activityLabel: ACTIVITY_LABELS.working },
      ],
    });
  });

  test('limits active tasks to 5 and reports overflow count with waiting_approval prioritized', () => {
    const tasks = [
      task('r1', { status: 'running', title: '実行1', updatedAt: '2026-11-26T10:01:00.000Z' }),
      task('r2', { status: 'running', title: '実行2', updatedAt: '2026-11-26T10:02:00.000Z' }),
      task('r3', { status: 'running', title: '実行3', updatedAt: '2026-11-26T10:03:00.000Z' }),
      task('r4', { status: 'running', title: '実行4', updatedAt: '2026-11-26T10:04:00.000Z' }),
      task('r5', { status: 'running', title: '実行5', updatedAt: '2026-11-26T10:05:00.000Z' }),
      task('w1', {
        status: 'waiting_approval',
        title: '承認1',
        updatedAt: '2026-11-26T10:00:30.000Z',
      }),
      task('w2', {
        status: 'waiting_approval',
        title: '承認2',
        updatedAt: '2026-11-26T10:06:00.000Z',
      }),
    ];

    const state = buildTrayState(snapshot({ tasks }), 'live');
    expect(state.status).toBe('ready');
    if (state.status !== 'ready') return;

    expect(state.activeTasks).toHaveLength(TRAY_MAX_ACTIVE_TASKS);
    expect(state.hiddenActiveTaskCount).toBe(2);
    expect(state.activeTasks.map((item) => item.title)).toEqual([
      '承認2',
      '承認1',
      '実行5',
      '実行4',
      '実行3',
    ]);
  });

  test('leaves archived tasks out of counts and the active list', () => {
    const tasks = [
      task('r1', { status: 'running', title: '実行1' }),
      task('r2', {
        status: 'running',
        title: '片付け済み',
        archivedAt: '2026-11-26T11:00:00.000Z',
      }),
      task('q1', { status: 'queued', archivedAt: '2026-11-26T11:00:00.000Z' }),
    ];

    const state = buildTrayState(snapshot({ tasks }), 'live');
    expect(state.status).toBe('ready');
    if (state.status !== 'ready') return;

    expect(state.summary.runningTasks).toBe(1);
    expect(state.summary.queuedTasks).toBe(0);
    expect(state.activeTasks.map((item) => item.title)).toEqual(['実行1']);
  });

  test('maps every domain AgentActivity using ACTIVITY_LABELS and handles fallbacks', () => {
    const activities: readonly AgentActivity[] = [
      'idle',
      'starting',
      'working',
      'waiting_approval',
      'error',
      'external',
    ];
    const agents = activities.map((activity, index) =>
      agent(`ag-${index}`, { displayName: `担当${index}`, teamId: 'dev' }),
    );
    const agentActivities = Object.fromEntries(
      activities.map((activity, index) => [`ag-${index}`, activity]),
    );
    const data = snapshot({
      agents,
      agentActivities,
      tasks: [task('ghost', { agentId: 'missing', title: '   ', status: 'running' })],
    });

    const state = buildTrayState(data, 'live');
    expect(state.status).toBe('ready');
    if (state.status !== 'ready') return;

    expect(state.agents.map((item) => item.activityLabel)).toEqual(
      activities.map((activity) => ACTIVITY_LABELS[activity]),
    );
    expect(state.activeTasks).toEqual([
      { agentName: '不明', title: '無題', statusLabel: '実行中' },
    ]);
  });

  test('keeps serialized state stable when unrelated snapshot fields change', () => {
    const first = buildTrayState(snapshot({ observedAt: '2026-11-26T10:00:00.000Z' }), 'live');
    const second = buildTrayState(
      snapshot({
        observedAt: '2026-11-26T10:05:00.000Z',
        tasks: [task('done', { status: 'succeeded', title: '完了済み' })],
      }),
      'live',
    );
    const third = buildTrayState(
      snapshot({ agentActivities: { a1: 'error', p1: 'idle' } }),
      'live',
    );

    expect(areTrayStatesEqual(first, second)).toBe(true);
    expect(serializeTrayState(first)).toBe(serializeTrayState(second));
    expect(areTrayStatesEqual(first, third)).toBe(false);
  });
});
