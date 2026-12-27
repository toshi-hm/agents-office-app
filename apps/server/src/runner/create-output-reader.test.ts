import { describe, expect, test } from 'bun:test';
import type { LogStream, ProviderKind } from '@agents-office-app/domain';
import { isModelUnavailable } from './detect-unavailable.ts';
import { createOutputReader } from './create-output-reader.ts';

const collect = (provider: ProviderKind) => {
  const logs: [LogStream, string][] = [];
  const clock = { now: 10_000 };
  const reader = createOutputReader(
    provider,
    (stream, text) => logs.push([stream, text]),
    () => clock.now,
  );
  const send = (...events: object[]) => {
    for (const event of events) reader.push(`${JSON.stringify(event)}\n`);
  };
  const text = () => logs.map(([, value]) => value).join('');
  return { reader, logs, send, text, clock };
};

const assistant = (...content: object[]) => ({ type: 'assistant', message: { content } });

describe('claude events', () => {
  test('shows each step as soon as it arrives', () => {
    const { logs, send, reader } = collect('claude');
    send({ type: 'system', subtype: 'init', model: 'claude-opus-5-5' });
    expect(logs).toEqual([['system', '開始しました（モデル: claude-opus-5-5）\n']]);
    send(
      { type: 'system', subtype: 'thinking_tokens' },
      { type: 'system', subtype: 'thinking_tokens' },
      assistant({ type: 'text', text: '読みます。' }),
      assistant({ type: 'tool_use', name: 'Read', input: { file_path: '/tmp/note.txt' } }),
    );
    expect(logs.slice(1)).toEqual([
      ['system', '考えています…\n'],
      ['stdout', '読みます。\n'],
      ['system', '▶ Read: /tmp/note.txt\n'],
    ]);
    expect(reader.report()).toBeNull();
  });

  test('reports the final answer once, with refused tools and subagent steps', () => {
    const { send, reader, text } = collect('claude');
    send(
      {
        ...assistant({ type: 'tool_use', name: 'Bash', input: { command: 'ls' } }),
        parent_tool_use_id: 'x',
      },
      assistant({ type: 'text', text: '完了' }),
      {
        type: 'result',
        result: '完了',
        is_error: false,
        permission_denials: [{ tool_name: 'WebFetch' }],
      },
    );
    expect(text()).toBe('  ↳ ▶ Bash: ls\n完了\n権限がなく実行できなかったツール: WebFetch\n');
    expect(reader.report()).toEqual({ text: '完了', failed: false });
  });

  test('shows a final answer that differs from the progress messages', () => {
    const { send, text } = collect('claude');
    send(
      assistant({ type: 'text', text: '調べます。' }),
      { ...assistant({ type: 'text', text: '結論' }), parent_tool_use_id: 'x' },
      { type: 'result', result: '結論', is_error: false },
    );
    expect(text()).toBe('調べます。\n  ↳ 結論\n結論\n');
  });

  test('marks an error result as failed', () => {
    const { send, reader, text } = collect('claude');
    send({ type: 'result', result: 'limit reached', is_error: true });
    expect(text()).toBe('エラー: limit reached\n');
    expect(reader.report()?.failed).toBe(true);
  });

  test('keeps the reasons an error result lists', () => {
    const { send, reader } = collect('claude');
    send({
      type: 'result',
      subtype: 'error_during_execution',
      is_error: true,
      errors: ['usage limit reached'],
    });
    expect(reader.report()).toEqual({ text: 'usage limit reached', failed: true });
  });

  test('joins split chunks and keeps lines that are not events', () => {
    const { reader, text } = collect('claude');
    reader.push('{"type":"assistant","message":{"content":[{"type":"te');
    expect(text()).toBe('');
    reader.push('xt","text":"a"}]}}\nplain warning\nlast');
    reader.end();
    expect(text()).toBe('a\nplain warning\nlast\n');
  });
});

describe('agy events', () => {
  const step = (fields: object) => ({ event: 'step_update', step_update: fields });

  const delta = (text_delta: string) =>
    step({ step_type: 'agent_response', state: 'ACTIVE', text_delta });

  test('streams text and announces tools', () => {
    const { send, reader, text, clock } = collect('agy');
    send(
      step({
        step_type: 'tool',
        state: 'ACTIVE',
        tool_name: 'run_command',
        tool_info: { parameters: { CommandLine: 'ls' } },
      }),
      delta('こん'),
    );
    expect(text()).toBe('▶ run_command: ls\nこん');
    clock.now += 100;
    send(delta('にち'));
    expect(text()).toBe('▶ run_command: ls\nこん');
    // A paragraph without a newline still appears once a second has passed.
    clock.now += 1000;
    send(delta('は'));
    expect(text()).toBe('▶ run_command: ls\nこんにちは');
    send(step({ step_type: 'agent_response', state: 'DONE', text_delta: '。' }), {
      event: 'result',
      result: { status: 'SUCCESS', response: 'こんにちは。' },
    });
    expect(text()).toBe('▶ run_command: ls\nこんにちは。\n');
    expect(reader.report()).toEqual({ text: 'こんにちは。', failed: false });
  });

  test('keeps buffered text when the process ends', () => {
    const { reader, send, text } = collect('agy');
    send(delta('途'), delta('中'));
    reader.end();
    expect(text()).toBe('途中');
  });
});

test('passes codex text through unchanged', () => {
  const { reader, logs } = collect('codex');
  reader.push('{"type":"x"} partial');
  reader.end();
  expect(logs).toEqual([['stdout', '{"type":"x"} partial']]);
});

test('reads Claude result usage including USD', () => {
  const { reader } = collect('claude');
  reader.push(
    '{"type":"result","subtype":"success","is_error":false,"result":"OK","total_cost_usd":0.0036084000000000008,"usage":{"input_tokens":2,"cache_creation_input_tokens":17448,"cache_read_input_tokens":11660,"output_tokens":4}}\n',
  );
  expect(reader.usage()).toEqual({
    inputTokens: 29110,
    outputTokens: 4,
    costUsd: 0.0036084000000000008,
  });
});

test('keeps Codex final answer separate from turn usage', () => {
  const { reader, text } = collect('codex');
  reader.push(
    '{"type":"item.completed","item":{"id":"item_0","type":"agent_message","text":"OK"}}\n{"type":"turn.com',
  );
  reader.push('pleted","usage":{"input_tokens":148,"cached_input_tokens":128,"output_tokens":0}}');
  reader.end();
  expect(reader.report()?.text).toBe('OK');
  expect(text()).toBe('OK\n');
  expect(reader.usage()).toEqual({ inputTokens: 148, outputTokens: 0, costUsd: null });
});

test('Codex logs intermediate messages and reports only the last answer', () => {
  const { reader, send, text } = collect('codex');
  for (const message of ['確認します。', 'OK']) {
    send({ type: 'item.completed', item: { type: 'agent_message', text: message } });
  }
  send({
    type: 'turn.completed',
    usage: {
      input_tokens: 19936,
      cached_input_tokens: 6784,
      cache_write_input_tokens: 0,
      output_tokens: 5,
      reasoning_output_tokens: 0,
    },
  });
  reader.end();
  expect(text()).toBe('確認します。\nOK\n');
  expect(reader.report()).toEqual({ text: 'OK', failed: false });
  expect(reader.usage()).toEqual({ inputTokens: 19936, outputTokens: 5, costUsd: null });
});

test('Codex usage limits in either error event trigger model switching', () => {
  const message = 'Request failed\nYou have reached your usage limit';
  for (const event of [
    { type: 'error', message },
    { type: 'turn.failed', error: { message } },
  ]) {
    const { reader, send } = collect('codex');
    send(event);
    reader.end();
    expect(isModelUnavailable('codex', reader.diagnostics())).toBe(true);
  }
});

describe('session ID capture', () => {
  test('captures session_id from claude init immediately and tracks progress', () => {
    const seen: string[] = [];
    const reader = createOutputReader(
      'claude',
      () => {},
      () => 0,
      (id) => seen.push(id),
    );
    reader.push(
      `${JSON.stringify({ type: 'system', subtype: 'init', model: 'claude-sonnet-5-5', session_id: 'claude-s1' })}\n`,
    );
    expect(seen).toEqual(['claude-s1']);
    expect(reader.sessionId()).toBe('claude-s1');
    expect(reader.hasProgress()).toBe(false);
    reader.push(`${JSON.stringify(assistant({ type: 'text', text: '了解しました' }))}\n`);
    expect(reader.hasProgress()).toBe(true);
  });

  test('captures thread_id from codex thread.started immediately', () => {
    const seen: string[] = [];
    const reader = createOutputReader(
      'codex',
      () => {},
      () => 0,
      (id) => seen.push(id),
    );
    reader.push(`${JSON.stringify({ type: 'thread.started', thread_id: 'codex-t1' })}\n`);
    expect(seen).toEqual(['codex-t1']);
    expect(reader.sessionId()).toBe('codex-t1');
    expect(reader.hasProgress()).toBe(false);
  });

  test('captures conversation_id from agy init immediately', () => {
    const seen: string[] = [];
    const reader = createOutputReader(
      'agy',
      () => {},
      () => 0,
      (id) => seen.push(id),
    );
    reader.push(
      `${JSON.stringify({ event: 'init', init: { model: 'gemini-4-neon', conversation_id: 'agy-c1' } })}\n`,
    );
    expect(seen).toEqual(['agy-c1']);
    expect(reader.sessionId()).toBe('agy-c1');
    expect(reader.hasProgress()).toBe(false);
  });

  test('ignores malformed session IDs that start with a dash or contain whitespace', () => {
    const seen: string[] = [];
    const reader = createOutputReader(
      'claude',
      () => {},
      () => 0,
      (id) => seen.push(id),
    );
    reader.push(
      `${JSON.stringify({ type: 'system', subtype: 'init', session_id: '--dangerously-skip-permissions' })}\n`,
    );
    reader.push(
      `${JSON.stringify({ type: 'system', subtype: 'init', session_id: 'bad id with spaces' })}\n`,
    );
    expect(seen).toEqual([]);
    expect(reader.sessionId()).toBeNull();
  });
});

test('a long tool detail is not cut through an emoji (#214)', () => {
  const { send, text } = collect('claude');
  const command = `${'a'.repeat(158)}😀😀`;
  send(assistant({ type: 'tool_use', name: 'Bash', input: { command } }));
  expect(text()).toBe(`▶ Bash: ${command}\n`);
  send(assistant({ type: 'tool_use', name: 'Bash', input: { command: `${command}b` } }));
  expect(text()).toEndWith(`▶ Bash: ${'a'.repeat(158)}😀…\n`);
});
