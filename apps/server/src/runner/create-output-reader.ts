import { truncateText } from '@agents-office-app/domain';
import type { ExecutionUsage, LogStream, ProviderKind } from '@agents-office-app/domain';

type Json = Readonly<Record<string, unknown>>;
type Emit = (stream: LogStream, text: string) => void;

/** The final answer reported by a CLI event stream. */
export type CliReport = Readonly<{ text: string; failed: boolean }>;

const DETAIL_LIMIT = 160;
const DELTA_FLUSH_MS = 1000;
const DETAIL_KEYS = [
  'command',
  'CommandLine',
  'file_path',
  'Path',
  'path',
  'pattern',
  'query',
  'url',
  'description',
];

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const asObject = (value: unknown): Json => (isObject(value) ? value : {});
const asText = (value: unknown): string => (typeof value === 'string' ? value : '');
const asList = (value: unknown): readonly Json[] =>
  Array.isArray(value) ? value.filter(isObject) : [];

const oneLine = (value: string): string =>
  truncateText(value.replace(/\s+/g, ' ').trim(), DETAIL_LIMIT);

const parseLine = (line: string): Json | null => {
  try {
    const value: unknown = JSON.parse(line);
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
};

const describeTool = (name: string, input: unknown): string => {
  const fields = asObject(input);
  const detail = DETAIL_KEYS.map((key) => asText(fields[key])).find(Boolean) ?? '';
  return `▶ ${name}${detail ? `: ${oneLine(detail)}` : ''}`;
};

const tokens = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;

const readUsage = (event: Json): ExecutionUsage => {
  const usage = asObject(event.usage);
  const cost = event.total_cost_usd;
  const input = tokens(usage.input_tokens);
  const created = tokens(usage.cache_creation_input_tokens ?? 0);
  const read = tokens(usage.cache_read_input_tokens ?? 0);
  return {
    inputTokens:
      event.type === 'turn.completed'
        ? input
        : input === null || created === null || read === null
          ? null
          : tokens(input + created + read),
    outputTokens: tokens(usage.output_tokens),
    costUsd:
      event.type === 'result' && typeof cost === 'number' && Number.isFinite(cost) && cost >= 0
        ? cost
        : null,
  };
};
export const createOutputReader = (
  provider: ProviderKind,
  emit: Emit,
  now: () => number = Date.now,
  onSessionId?: (sessionId: string) => void,
) => {
  let usage: ExecutionUsage | null = null;
  let sessionId: string | null = null;
  let hadProgress = false;
  let buffer = '';
  let report: CliReport | null = null;
  let atLineStart = true;
  /** What the main agent has already said, to avoid printing the final answer twice. */
  let shown = '';
  let thinking = false;
  let partial = '';
  let flushedAt = 0;
  /** Plain errors and CLI diagnostics used to decide whether to switch models. */
  let diagnostics = '';

  const write = (stream: LogStream, text: string) => {
    if (!text) return;
    emit(stream, text);
    atLineStart = text.endsWith('\n');
  };
  const flushPartial = () => {
    if (!partial) return;
    write('stdout', partial);
    partial = '';
    flushedAt = now();
  };
  // Deltas arrive a few characters at a time. Batching them by time keeps the output live
  // without filling the bounded log history with tiny rows.
  const append = (delta: string) => {
    partial += delta;
    if (now() - flushedAt >= DELTA_FLUSH_MS) flushPartial();
  };
  const line = (stream: LogStream, text: string) => {
    flushPartial();
    write(stream, `${atLineStart ? '' : '\n'}${text.replace(/\n$/, '')}\n`);
    thinking = false;
  };
  const recordSession = (value: string) => {
    const trimmed = value.trim();
    if (!trimmed || trimmed.startsWith('-') || /[\s\0]/.test(trimmed) || trimmed === sessionId) {
      return;
    }
    sessionId = trimmed;
    onSessionId?.(trimmed);
  };
  const finish = (text: string, failed: boolean) => {
    report = { text, failed };
    if (failed) line('system', `エラー: ${oneLine(text) || '詳細なし'}`);
    else if (!shown.includes(text.trim())) line('stdout', text);
  };

  const readClaude = (event: Json): boolean => {
    if (typeof event.type !== 'string') return false;
    recordSession(asText(event.session_id));
    const indent = event.parent_tool_use_id ? '  ↳ ' : '';
    const content = asList(asObject(event.message).content);
    if (event.type === 'system' && event.subtype === 'init') {
      line('system', `開始しました（モデル: ${asText(event.model)}）`);
    } else if (event.type === 'system' && event.subtype === 'thinking_tokens' && !thinking) {
      line('system', '考えています…');
      thinking = true;
    } else if (event.type === 'assistant') {
      for (const block of content) {
        if (block.type === 'text') {
          if (asText(block.text).trim()) hadProgress = true;
          if (!indent) shown += `${asText(block.text)}\n`;
          line('stdout', indent + asText(block.text));
        } else if (block.type === 'tool_use') {
          hadProgress = true;
          line('system', indent + describeTool(asText(block.name), block.input));
        }
      }
    } else if (event.type === 'user') {
      for (const block of content.filter((item) => item.is_error === true)) {
        const reason =
          typeof block.content === 'string' ? block.content : JSON.stringify(block.content);
        line('system', `${indent}✗ ツールが失敗しました: ${oneLine(reason ?? '')}`);
      }
    } else if (event.type === 'result') {
      usage = readUsage(event);
      const denied = [...new Set(asList(event.permission_denials).map((d) => asText(d.tool_name)))];
      if (denied.length) line('system', `権限がなく実行できなかったツール: ${denied.join(', ')}`);
      const failed = event.is_error === true;
      // Some failures carry their reason only in `errors`; it decides whether to switch models.
      const reasons =
        failed && Array.isArray(event.errors)
          ? event.errors.map((e) => (typeof e === 'string' ? e : JSON.stringify(e))).join('; ')
          : '';
      finish(
        [asText(event.result), reasons].filter(Boolean).join('; ') ||
          // Without an error the subtype is only the word "success", which is no answer.
          (failed ? asText(event.subtype) : ''),
        failed,
      );
    }
    return true;
  };

  const readAgy = (event: Json): boolean => {
    if (typeof event.event !== 'string') return false;
    const init = asObject(event.init);
    recordSession(
      asText(init.conversation_id) ||
        asText(init.session_id) ||
        asText(event.conversation_id) ||
        asText(event.session_id),
    );
    if (event.event === 'init') {
      line('system', `開始しました（モデル: ${asText(init.model)}）`);
    } else if (event.event === 'step_update') {
      const step = asObject(event.step_update);
      if (step.step_type === 'tool' && step.state === 'ACTIVE') {
        hadProgress = true;
        line('system', describeTool(asText(step.tool_name), asObject(step.tool_info).parameters));
      } else if (step.step_type === 'agent_response') {
        const delta = asText(step.text_delta);
        if (delta.trim()) hadProgress = true;
        shown += delta;
        append(delta);
        if (step.state === 'DONE') {
          flushPartial();
          if (!atLineStart) write('stdout', '\n');
        }
      }
    } else if (event.event === 'result') {
      const result = asObject(event.result);
      const failed = result.status !== 'SUCCESS';
      finish(asText(result.response) || asText(result.error) || asText(result.status), failed);
    }
    return true;
  };

  const readCodex = (event: Json): boolean => {
    const item = asObject(event.item);
    if (event.type === 'thread.started') {
      recordSession(asText(event.thread_id));
    } else if (event.type === 'item.completed' && item.type === 'agent_message') {
      if (asText(item.text).trim()) hadProgress = true;
      finish(asText(item.text), false);
    } else if (event.type === 'item.started' && item.type === 'command_execution') {
      hadProgress = true;
      line('system', describeTool('command', item));
    } else if (event.type === 'turn.completed') {
      usage = readUsage(event);
    } else if (event.type === 'turn.failed' || event.type === 'error') {
      const message =
        event.type === 'turn.failed'
          ? asText(asObject(event.error).message)
          : asText(event.message);
      // Only CLI error lines qualify for model switching, never agent or command output.
      diagnostics = `error: ${message.replace(/\s+/g, ' ')}\n${diagnostics}`.slice(0, 4_000);
      if (event.type === 'turn.failed') finish(message, true);
      else line('system', message);
    }
    return typeof event.type === 'string';
  };

  const read =
    provider === 'codex'
      ? readCodex
      : provider === 'claude'
        ? readClaude
        : provider === 'agy'
          ? readAgy
          : null;
  const readLine = (raw: string, ending = '\n') => {
    const event = parseLine(raw);
    // Anything that is not an event (warnings, plain errors) is shown as it came.
    if (event && read?.(event)) return;
    diagnostics = `${diagnostics}${raw}\n`.slice(-4_000);
    write('stdout', raw + ending);
  };

  return {
    push: (chunk: string) => {
      if (!read) return write('stdout', chunk);
      const lines = (buffer + chunk).split('\n');
      buffer = lines.pop() ?? '';
      for (const raw of lines) if (raw.trim()) readLine(raw);
    },
    end: () => {
      if (buffer.trim()) readLine(buffer, provider === 'codex' ? '' : '\n');
      buffer = '';
      flushPartial();
    },
    usage: () => usage,
    sessionId: (): string | null => sessionId,
    hasProgress: (): boolean => hadProgress,
    report: (): CliReport | null => report,
    diagnostics: (): string => diagnostics,
  };
};
