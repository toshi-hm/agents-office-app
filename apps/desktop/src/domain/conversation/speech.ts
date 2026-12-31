import type { AgentActivity, ExecutionLog } from '@agents-office-app/domain';
import { stripAnsi } from './log-segments.ts';

/** What a working agent is saying right now, shown as a speech bubble in the office. */
export type Speech = Readonly<{
  /** Changes whenever the agent says something new, so the bubble shows again. */
  key: string;
  text: string;
  /** How long the bubble stays up. */
  durationMs: number;
  /** The id of the latest line, so the newest remark in the office can be found. */
  order: number;
}>;

const SPEAKING: ReadonlySet<AgentActivity> = new Set(['starting', 'working', 'waiting_approval']);
const MAX_SPEECH_CHARS = 600;
const BASE_MS = 3000;
const PER_CHAR_MS = 70;
const MIN_MS = 4000;
const MAX_MS = 20_000;

/** Longer remarks stay up longer, within limits, so they can be read. */
export const speechDurationMs = (text: string): number =>
  Math.min(MAX_MS, Math.max(MIN_MS, BASE_MS + [...text].length * PER_CHAR_MS));

/** Markdown marks and code fences read badly in a small bubble. */
const toPlainText = (text: string): string =>
  stripAnsi(text)
    .replace(/```[\s\S]*?(```|$)/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, '')
    .replace(/(\*{1,3}|~~)(?=\S)(.+?)(?<=\S)\1/g, '$2')
    // Inside a word an underscore belongs to a name such as `user_id`.
    .replace(/(?<!\w)(_{1,3})(?=\S)(.+?)(?<=\S)\1(?!\w)/g, '$2')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

/** The latest answer text of the agent's latest run, or null when it has nothing to say. */
export const latestSpeech = (
  logs: readonly ExecutionLog[],
  activity: AgentActivity,
): Speech | null => {
  if (!SPEAKING.has(activity)) return null;
  const latest = logs.reduce<ExecutionLog | undefined>(
    (found, log) => (!found || log.id > found.id ? log : found),
    undefined,
  );
  if (!latest) return null;
  const lines = logs
    .filter((log) => log.executionId === latest.executionId && log.stream === 'stdout')
    .sort((a, b) => a.id - b.id);
  const last = lines.at(-1);
  if (!last) return null;
  const plain = toPlainText(lines.map((log) => log.text).join(''));
  if (!plain) return null;
  const chars = [...plain];
  const text =
    chars.length > MAX_SPEECH_CHARS ? `…${chars.slice(-MAX_SPEECH_CHARS).join('')}` : plain;
  return {
    key: `${latest.executionId}:${last.id}`,
    text,
    durationMs: speechDurationMs(text),
    order: last.id,
  };
};
