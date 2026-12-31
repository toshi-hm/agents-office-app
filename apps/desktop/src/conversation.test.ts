import { describe, expect, test } from 'bun:test';
import type { Execution } from '@agents-office-app/domain';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { TaskConversation } from './components/organisms/TaskConversation.tsx';
import { buildConversation } from './domain/conversation/build-conversation.ts';
import { latestSpeech, speechDurationMs } from './domain/conversation/speech.ts';
import { agent, log, task } from './test-fixtures.ts';

const run = (id: string, patch: Partial<Execution> = {}): Execution => ({
  id,
  taskId: 't1',
  agentId: 'a1',
  slotNo: null,
  provider: 'demo',
  model: '',
  effort: 'medium',
  pid: null,
  status: 'succeeded',
  workspacePath: '/tmp/work',
  startedAt: '2026-11-30T00:00:00.000Z',
  finishedAt: '2026-11-30T00:01:00.000Z',
  inputTokens: null,
  outputTokens: null,
  costUsd: null,
  exitCode: 0,
  summary: null,
  ...patch,
});

describe('buildConversation', () => {
  const handedOut = {
    task: task('t1', {
      prompt: '調べて',
      status: 'succeeded',
      resultSummary: '追加への答え',
      messages: [
        { id: 1, kind: 'reply', text: '詳しい前置き\n最終回答' },
        { id: 2, kind: 'instruction', text: '追加指示A' },
      ],
    }),
    // The first run handed work out and the second reported: two runs before the instruction.
    executions: [
      run('e1', { summary: '分担しました', instructionRevision: 0 }),
      run('e2', {
        startedAt: '2026-11-30T00:02:00.000Z',
        summary: '最終回答',
        instructionRevision: 0,
      }),
      run('e3', {
        startedAt: '2026-11-30T00:04:00.000Z',
        summary: '追加への答え',
        instructionRevision: 1,
      }),
    ],
    subtasks: [],
  };

  test('puts an instruction after the answer it replies to when a request took several runs', () => {
    const texts = (logs: Parameters<typeof buildConversation>[0]['logs']) =>
      buildConversation({ ...handedOut, logs }).map((entry) => entry.kind === 'message' && entry);
    expect(
      texts([
        log(1, { executionId: 'e1', text: '分担しました' }),
        log(2, { executionId: 'e2', text: '最終回答' }),
        log(3, { executionId: 'e3', text: '追加への答え' }),
      ]),
    ).toMatchObject([
      { text: '調べて' },
      { text: '分担しました' },
      { text: '最終回答' },
      { text: '追加指示A', at: '2026-11-30T00:04:00.000Z' },
      { text: '追加への答え' },
    ]);
    // Without logs each run keeps its own answer, in full where a stored reply has it.
    expect(texts([])).toMatchObject([
      { text: '調べて' },
      { text: '分担しました' },
      { text: '詳しい前置き\n最終回答' },
      { text: '追加指示A' },
      { text: '追加への答え' },
    ]);
  });

  test('keeps a first instruction that still waits after the last answer (#222)', () => {
    const { executions, task: base, subtasks } = handedOut;
    const texts = (instructionRevision?: number) =>
      buildConversation({
        task: { ...base, status: 'queued', resultSummary: null, instructionRevision },
        executions: executions.slice(0, 2),
        logs: [
          log(1, { executionId: 'e1', text: '分担しました' }),
          log(2, { executionId: 'e2', text: '最終回答' }),
        ],
        subtasks,
      }).map((entry) => (entry.kind === 'message' ? entry.text : entry.kind));
    expect(texts(1).slice(0, 4)).toEqual(['調べて', '分担しました', '最終回答', '追加指示A']);
    // Requests from before instructions were counted took one run per instruction.
    expect(texts(0).slice(0, 4)).toEqual(['調べて', '分担しました', '追加指示A', '最終回答']);
  });

  test('shows instructions sent before the first run and those still waiting', () => {
    const entries = buildConversation({
      task: task('t1', {
        prompt: '調べて',
        status: 'running',
        messages: [
          { id: 1, kind: 'instruction', text: '開始前の補足' },
          { id: 2, kind: 'instruction', text: '作業中の補足' },
        ],
      }),
      executions: [run('e1', { status: 'active', finishedAt: null, instructionRevision: 1 })],
      logs: [],
      subtasks: [],
    });
    expect(entries.map((e) => (e.kind === 'message' ? e.text : e.kind))).toEqual([
      '調べて',
      '開始前の補足',
      'typing',
      '作業中の補足',
    ]);
  });

  test('alternates the request, answers and follow-up instructions with their speakers', () => {
    const entries = buildConversation({
      task: task('t1', {
        prompt: '調べて',
        status: 'running',
        messages: [
          { id: 1, kind: 'reply', text: '古い返答' },
          { id: 2, kind: 'instruction', text: 'もっと詳しく' },
        ],
      }),
      executions: [
        run('e2', { status: 'active', startedAt: '2026-11-30T00:02:00.000Z', finishedAt: null }),
        run('e1'),
      ],
      logs: [
        log(1, { executionId: 'e1', text: '結果です' }),
        log(2, { executionId: 'e1', stream: 'stderr', text: 'npm test' }),
        log(3, { executionId: 'e2', stream: 'system', text: '起動' }),
      ],
      subtasks: [],
    });

    expect(entries.map((entry) => entry.kind)).toEqual(['message', 'message', 'message', 'typing']);
    const [request, answer, instruction] = entries;
    expect(request).toMatchObject({ speaker: { kind: 'user' }, text: '調べて' });
    expect(answer).toMatchObject({ speaker: { kind: 'agent', agentId: 'a1' }, text: '結果です' });
    expect(answer?.kind === 'message' && answer.workLogs.map((line) => line.text)).toEqual([
      'npm test',
    ]);
    expect(instruction).toMatchObject({ speaker: { kind: 'user' }, text: 'もっと詳しく' });
    expect(entries[3]).toMatchObject({ kind: 'typing', agentId: 'a1' });
  });

  test('falls back to stored replies and the summary when logs are gone', () => {
    const entries = buildConversation({
      task: task('t1', {
        status: 'succeeded',
        resultSummary: '最終結果',
        messages: [
          { id: 1, kind: 'reply', text: '一回目の返答' },
          { id: 2, kind: 'instruction', text: '直して' },
        ],
      }),
      executions: [run('e1'), run('e2', { startedAt: '2026-11-30T00:02:00.000Z' })],
      logs: [],
      subtasks: [],
    });
    expect(entries.map((entry) => (entry.kind === 'message' ? entry.text : entry.kind))).toEqual([
      'やること',
      '一回目の返答',
      '直して',
      '最終結果',
    ]);
  });

  test('shows a handed-over request from the agent who asked, and requests it handed out', () => {
    const child = task('t2', {
      agentId: 'a2',
      parentTaskId: 't1',
      createdAt: '2026-11-30T00:00:30.000Z',
    });
    const entries = buildConversation({
      task: task('t1', { status: 'succeeded', resultSummary: '完了', parentTaskId: 't0' }),
      requesterId: 'boss',
      executions: [run('e1')],
      logs: [],
      subtasks: [child],
    });
    expect(entries[0]).toMatchObject({ speaker: { kind: 'agent', agentId: 'boss' } });
    expect(entries[1]).toMatchObject({ kind: 'handoff', from: 'a1', task: { id: 't2' } });
    expect(entries[2]).toMatchObject({ kind: 'message', text: '完了' });
  });

  test('adds a notice for a failed or stopped request', () => {
    const failed = buildConversation({
      task: task('t1', { status: 'failed', errorMessage: '失敗しました' }),
      executions: [],
      logs: [],
      subtasks: [],
    });
    expect(failed.at(-1)).toMatchObject({ kind: 'notice', tone: 'error', text: '失敗しました' });
  });

  test('explains a restart and how to retry without exposing its internal code', () => {
    const entries = buildConversation({
      task: task('t1', { status: 'failed', errorMessage: 'server_restarted' }),
      executions: [],
      logs: [],
      subtasks: [],
    });
    expect(entries.at(-1)).toMatchObject({
      kind: 'notice',
      tone: 'error',
      text: 'バックエンドが再起動したため、作業が中断されました。「もう一度依頼」からやり直してください。',
    });
    expect(JSON.stringify(entries)).not.toContain('server_restarted');
  });

  test('localizes an old generated success summary when logs are gone', () => {
    const entries = buildConversation({
      task: task('t1', { status: 'succeeded', resultSummary: 'Completed successfully.' }),
      executions: [],
      logs: [],
      subtasks: [],
    });
    expect(entries.at(-1)).toMatchObject({ kind: 'message', text: '作業が完了しました。' });
  });

  test('links a relay to the request before it and the one after it', () => {
    const relay = { steps: [{ agentId: 'a3', prompt: '書く' }], nextTaskId: null };
    const show = (status: 'queued' | 'failed' | 'cancelled') =>
      buildConversation({
        task: task('t1', { status, relay }),
        executions: [],
        logs: [],
        subtasks: [],
        relay: { nextAgentName: '書き手' },
      }).at(-1);
    expect(show('queued')).toMatchObject({
      kind: 'notice',
      text: '完了したら、結果を付けて 書き手 に次の仕事を依頼します',
    });
    expect(show('failed')).toMatchObject({ text: '失敗したため、次の仕事は依頼しません' });
    expect(show('cancelled')).toMatchObject({ text: '停止したため、次の仕事は依頼しません' });

    const linked = buildConversation({
      task: task('t2', { status: 'succeeded', relay: { ...relay, nextTaskId: 't3' } }),
      executions: [],
      logs: [],
      subtasks: [],
      relay: { from: task('t1', { agentId: 'a0' }), next: task('t3', { agentId: 'a3' }) },
    });
    expect(linked[0]).toMatchObject({ kind: 'handoff', relation: 'previous', task: { id: 't1' } });
    expect(linked.at(-1)).toMatchObject({ kind: 'handoff', relation: 'next', task: { id: 't3' } });
  });
});

describe('relay recipients in TaskConversation (#156)', () => {
  test.each([
    ['succeeded', '却下したため、次の仕事は依頼していません'],
    // A follow-up that succeeds hands on, so the notice says so while it runs.
    ['running', '完了したら、結果を付けて 社員a1 に次の仕事を依頼します'],
    ['failed', '失敗したため、次の仕事は依頼しません'],
  ] as const)('a refused relay says what happens next while %s (#236)', (status, notice) => {
    const html = renderToStaticMarkup(
      createElement(TaskConversation, {
        task: task('t1', {
          status,
          relay: { steps: [{ agentId: 'a1', prompt: '書く' }], nextTaskId: null, rejected: true },
        }),
        allTasks: [],
        executions: [],
        logs: [],
        agents: [agent('a1')],
        live: false,
        onOpenTask: () => {},
        onSelectAgent: () => {},
      }),
    );
    expect(html).toContain(notice);
    expect(html.match(/次の仕事/g)).toHaveLength(1);
    expect(html).not.toContain('data-tone="error"');
  });

  test.each(['queued', 'running'] as const)(
    'warns and names the surviving recipient while %s',
    (status) => {
      const html = renderToStaticMarkup(
        createElement(TaskConversation, {
          task: task('t1', {
            status,
            relay: {
              steps: [
                { agentId: 'departed', prompt: '書く' },
                { agentId: 'also-departed', prompt: '確認' },
                { agentId: 'a3', prompt: '見直す' },
              ],
              nextTaskId: null,
            },
          }),
          allTasks: [],
          executions: [],
          logs: [],
          agents: [agent('a1'), agent('a3', { displayName: '見直す社員' })],
          live: false,
          onOpenTask: () => {},
          onSelectAgent: () => {},
        }),
      );
      expect(html).toContain('data-tone="error"');
      expect(html).toContain('次に頼む社員が退職しているため、その工程を飛ばします。');
      expect(html).toContain('完了したら、結果を付けて 見直す社員 に次の仕事を依頼します');
      expect(html).not.toContain('退職した社員 に次の仕事を依頼します');
    },
  );

  test.each(['queued', 'running'] as const)(
    'warns without promising a handoff when all recipients departed while %s',
    (status) => {
      const html = renderToStaticMarkup(
        createElement(TaskConversation, {
          task: task('t1', {
            status,
            relay: { steps: [{ agentId: 'departed', prompt: '書く' }], nextTaskId: null },
          }),
          allTasks: [],
          executions: [],
          logs: [],
          agents: [agent('a1')],
          live: false,
          onOpenTask: () => {},
          onSelectAgent: () => {},
        }),
      );
      expect(html).toContain('data-tone="error"');
      expect(html).toContain('次に頼む社員は全員退職しています。次の仕事は依頼しません');
      expect(html).not.toContain('完了したら');
    },
  );
});

describe('speech bubbles', () => {
  test('say the latest run answer as plain text while the agent works', () => {
    const logs = [
      log(1, { executionId: 'e1', text: '古い' }),
      log(2, { executionId: 'e2', text: '## 見出し\n**大事**な' }),
      log(3, { executionId: 'e2', text: '点です' }),
      log(4, { executionId: 'e2', stream: 'stderr', text: 'noise' }),
    ];
    const speech = latestSpeech(logs, 'working');
    expect(speech).toMatchObject({ key: 'e2:3', text: '見出し\n大事な点です' });
    expect(latestSpeech(logs, 'idle')).toBeNull();
    expect(latestSpeech([log(1, { stream: 'stderr' })], 'working')).toBeNull();
  });

  test.each([
    ['user_id と task_id を直します', 'user_id と task_id を直します'],
    ['MAX_SPEECH_CHARS は 2 * 3 * 4', 'MAX_SPEECH_CHARS は 2 * 3 * 4'],
    ['9:00~10:00 と 11:00~12:00', '9:00~10:00 と 11:00~12:00'],
    ['**user_id**を_強調_して~~消す~~', 'user_idを強調して消す'],
  ])('drop emphasis marks but keep them inside names: %s', (text, expected) => {
    expect(latestSpeech([log(1, { text })], 'working')?.text).toBe(expected);
  });

  test('stay up longer for longer remarks, within limits', () => {
    expect(speechDurationMs('はい')).toBe(4000);
    expect(speechDurationMs('あ'.repeat(100))).toBe(10_000);
    expect(speechDurationMs('あ'.repeat(1000))).toBe(20_000);
  });

  test('keep only the end of a very long remark', () => {
    const speech = latestSpeech([log(1, { text: 'あ'.repeat(700) + '終わり' })], 'working');
    expect(speech?.text.startsWith('…')).toBe(true);
    expect(speech?.text.endsWith('終わり')).toBe(true);
  });
});
