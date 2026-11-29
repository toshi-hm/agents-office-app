import { describe, expect, test } from 'bun:test';
import type { LogStream, ProviderKind } from '@agents-office-app/domain';
import { createOutputReader } from './create-output-reader.ts';

const collect = (provider: ProviderKind) => {
  const logs: [LogStream, string][] = [];
  const reader = createOutputReader(provider, (stream, text) => logs.push([stream, text]));
  const send = (...events: object[]) => {
    for (const event of events) reader.push(`${JSON.stringify(event)}\n`);
  };
  const text = () => logs.map(([, value]) => value).join('');
  return { reader, logs, send, text };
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
      { ...assistant({ type: 'tool_use', name: 'Bash', input: { command: 'ls' } }), parent_tool_use_id: 'x' },
      assistant({ type: 'text', text: '完了' }),
      { type: 'result', result: '完了', is_error: false, permission_denials: [{ tool_name: 'WebFetch' }] },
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

  test('streams text line by line and announces tools', () => {
    const { send, reader, text } = collect('agy');
    send(
      step({ step_type: 'tool', state: 'ACTIVE', tool_name: 'run_command', tool_info: { parameters: { CommandLine: 'ls' } } }),
      step({ step_type: 'agent_response', state: 'ACTIVE', text_delta: '挨拶\nこん' }),
    );
    expect(text()).toBe('▶ run_command: ls\n挨拶\n');
    send(
      step({ step_type: 'agent_response', state: 'DONE', text_delta: 'にちは' }),
      { event: 'result', result: { status: 'SUCCESS', response: 'こんにちは' } },
    );
    expect(text()).toBe('▶ run_command: ls\n挨拶\nこんにちは\n');
    expect(reader.report()).toEqual({ text: 'こんにちは', failed: false });
  });
});

test('keeps an unfinished agy line when the process ends', () => {
  const { reader, send, text } = collect('agy');
  send({ event: 'step_update', step_update: { step_type: 'agent_response', state: 'ACTIVE', text_delta: '途中' } });
  reader.end();
  expect(text()).toBe('途中');
});

test('passes codex text through unchanged', () => {
  const { reader, logs } = collect('codex');
  reader.push('{"type":"x"} partial');
  reader.end();
  expect(logs).toEqual([['stdout', '{"type":"x"} partial']]);
});
