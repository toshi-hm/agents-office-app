import { describe, expect, test } from 'bun:test';
import {
  SLOT_COUNT,
  acquireSlot,
  countOccupiedSlots,
  createSlotLedger,
  deriveAgentActivities,
  deriveAgentStates,
  parseDelegationPlan,
  serializeDelegationPlan,
  deriveOfficeHealth,
  releaseSlot,
  type Agent,
  type ApprovalRequest,
  type Execution,
  type ExternalSession,
  type Task,
} from './index.ts';

describe('SlotLedger', () => {
  test('acquires up to 4 slots and rejects the 5th', () => {
    let ledger = createSlotLedger();
    expect(countOccupiedSlots(ledger)).toBe(0);

    for (let i = 1; i <= SLOT_COUNT; i += 1) {
      const res = acquireSlot(ledger, {
        executionId: `exec-${i}`,
        agentId: `agent-${i}`,
        taskId: `task-${i}`,
      });
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.slotNo).toBe(i);
        ledger = res.ledger;
      }
    }

    expect(countOccupiedSlots(ledger)).toBe(4);
    const fifth = acquireSlot(ledger, {
      executionId: 'exec-5',
      agentId: 'agent-5',
      taskId: 'task-5',
    });
    expect(fifth.ok).toBe(false);
    if (!fifth.ok) {
      expect(fifth.code).toBe('no_free_slot');
    }
  });

  test('rejects busy agent and releases slot cleanly', () => {
    const base = createSlotLedger();
    const first = acquireSlot(base, {
      executionId: 'exec-1',
      agentId: 'agent-1',
      taskId: 'task-1',
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;

    const dupAgent = acquireSlot(first.ledger, {
      executionId: 'exec-2',
      agentId: 'agent-1',
      taskId: 'task-2',
    });
    expect(dupAgent.ok).toBe(false);
    if (!dupAgent.ok) {
      expect(dupAgent.code).toBe('agent_busy');
    }

    const freed = releaseSlot(first.ledger, 'exec-1');
    expect(countOccupiedSlots(freed)).toBe(0);
  });
});

test('the error state follows the request run last, not the one made last', () => {
  const agent = { id: 'a1', provider: 'demo' } as Agent;
  const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
  const run = (status: Task['status'], minutesAgo: number) =>
    ({ agentId: 'a1', status, updatedAt: at(minutesAgo) }) as Task;
  // Newest request first, as the snapshot lists them.
  const activity = (...tasks: Task[]) => deriveAgentActivities([agent], [], [], tasks, [])['a1'];
  expect(activity(run('succeeded', 30), run('failed', 1))).toBe('error');
  expect(activity(run('failed', 2), run('succeeded', 1))).toBe('idle');
});

describe('deriveAgentActivities & deriveOfficeHealth', () => {
  const agent: Agent = {
    id: 'agent-1',
    displayName: 'Claude 開発担当',
    role: 'employee',
    teamId: 'team-dev',
    teamName: '開発部',
    provider: 'claude',
    model: 'claude-sonnet-4-6',
    effort: 'high',
    workspacePath: '/Users/user/work',
    avatarColor: '#4f7cac',
    statusNote: null,
    createdAt: '2026-11-26T00:00:00.000Z',
    updatedAt: '2026-11-26T00:00:00.000Z',
  };

  test('maps pending approval > active execution > external session > idle', () => {
    const exec: Execution = {
      id: 'exec-1',
      taskId: 'task-1',
      agentId: 'agent-1',
      slotNo: 1,
      provider: 'claude',
      model: 'claude-sonnet-4-6',
      effort: 'high',
      pid: 12345,
      status: 'active',
      workspacePath: '/Users/user/work',
      startedAt: '2026-11-26T00:00:00.000Z',
      finishedAt: null,
      inputTokens: null,
      outputTokens: null,
      costUsd: null,
      exitCode: null,
      summary: null,
    };

    const approval: ApprovalRequest = {
      id: 'appr-1',
      executionId: 'exec-1',
      taskId: 'task-1',
      agentId: 'agent-1',
      toolName: 'Bash',
      summary: 'Run tests',
      detail: 'bun test',
      status: 'pending',
      decision: null,
      createdAt: '2026-11-26T00:00:05.000Z',
      decidedAt: null,
    };

    const task: Task = {
      id: 'task-1',
      title: 'テスト実行',
      prompt: 'テストを実行して',
      kind: 'task',
      status: 'waiting_approval',
      agentId: 'agent-1',
      provider: 'claude',
      model: 'claude-sonnet-4-6',
      effort: 'high',
      workspacePath: '/Users/user/work',
      createdAt: '2026-11-26T00:00:00.000Z',
      updatedAt: '2026-11-26T00:00:05.000Z',
      completedAt: null,
      resultSummary: null,
      errorMessage: null,
    };

    const external: ExternalSession = {
      pid: 99999,
      provider: 'claude',
      command: 'claude',
      cwd: '/Users/user/work/agents-office',
      observedAt: '2026-11-26T00:00:05.000Z',
    };

    expect(deriveAgentActivities([agent], [exec], [approval], [task], [])['agent-1']).toBe(
      'waiting_approval',
    );
    expect(deriveAgentActivities([agent], [exec], [], [task], [])['agent-1']).toBe('working');
    expect(deriveAgentActivities([agent], [], [], [], [external])['agent-1']).toBe('external');
    expect(deriveAgentActivities([agent], [], [], [], [])['agent-1']).toBe('idle');
    expect(deriveAgentStates([agent], [], [], [], [external]).externalSessions).toEqual({
      'agent-1': external,
    });
    expect(deriveAgentStates([agent], [exec], [], [task], [external]).externalSessions).toEqual({});

    const health = deriveOfficeHealth([task], [exec], [approval], [external]);
    expect(health.slotsUsed).toBe(1);
    expect(health.slotsTotal).toBe(4);
    expect(health.pendingApprovals).toBe(1);
    expect(health.externalSessionsCount).toBe(1);
  });

  test('does not match a sibling directory that only shares a prefix', () => {
    const app: Agent = { ...agent, workspacePath: '/Users/user/work/app' };
    const session = (cwd: string): ExternalSession => ({
      pid: 1,
      provider: 'claude',
      command: 'claude',
      cwd,
      observedAt: '2026-11-26T00:00:05.000Z',
    });
    const match = (cwd: string) =>
      deriveAgentActivities([app], [], [], [], [session(cwd)])['agent-1'];
    expect(match('/Users/user/work/app-tools')).toBe('idle');
    expect(match('/Users/user/work/app')).toBe('external');
    expect(match('/Users/user/work/app/src')).toBe('external');
  });

  test('marks nobody for a session whose directory is unknown', () => {
    const unknownCwdSession: ExternalSession = {
      pid: 77777,
      provider: 'claude',
      command: 'claude',
      cwd: null,
      observedAt: '2026-11-26T00:00:05.000Z',
    };

    const activities = deriveAgentActivities([agent], [], [], [], [unknownCwdSession]);
    expect(activities['agent-1']).toBe('idle');
  });

  test('gives a session to the agent with the deepest matching workspace, one each', () => {
    const outer: Agent = { ...agent, id: 'outer', workspacePath: '/Users/user/work' };
    const inner: Agent = { ...agent, id: 'inner', workspacePath: '/Users/user/work/app' };
    const session: ExternalSession = {
      pid: 1,
      provider: 'claude',
      command: 'claude',
      cwd: '/Users/user/work/app/src',
      observedAt: '2026-11-26T00:00:05.000Z',
    };
    const { activities, externalSessions } = deriveAgentStates(
      [outer, inner],
      [],
      [],
      [],
      [session],
    );
    expect(activities).toEqual({ outer: 'idle', inner: 'external' });
    expect(externalSessions).toEqual({ inner: session });
  });
});

describe('delegation plan serialization', () => {
  test('round-trips valid plans and rejects malformed payloads', () => {
    const plan = [
      { to: 'agent-note-lead', title: 'note調査', instructions: '最新記事を調べる' },
      { to: 'agent-yt-analyst', title: 'YouTube調査', instructions: '再生傾向をまとめる' },
    ] as const;
    expect(parseDelegationPlan(serializeDelegationPlan(plan))).toEqual(plan);
    expect(parseDelegationPlan('not json')).toBeNull();
    expect(parseDelegationPlan('{}')).toBeNull();
    expect(parseDelegationPlan('[{"to":"a","title":"t"}]')).toBeNull();
    expect(parseDelegationPlan('[null]')).toBeNull();
  });
});
