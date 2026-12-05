import type { ProfileNote } from '../../profiles/profile-store.ts';

export const REPORT_FENCE = 'agents-office';

export type Delegation = Readonly<{ to: string; title: string; instructions: string }>;
export type OfficeAction = Readonly<Record<string, unknown> & { type: string }>;

export type Report = Readonly<{
  /** The answer without the machine-readable blocks. */
  text: string;
  delegate: readonly Delegation[];
  office: readonly OfficeAction[];
  notes: readonly ProfileNote[];
  /** Why the block could not be used. */
  error: string | null;
}>;

const FENCE = /^( {0,3})(`{3,}|~{3,})(.*)$/;

/**
 * Splits an answer into its prose and its top-level `agents-office` blocks. A block quoted inside
 * another code block is an example, not an instruction.
 */
const splitBlocks = (answer: string) => {
  const prose: string[] = [];
  const blocks: string[] = [];
  let open: { marker: string; isReport: boolean; lines: string[] } | null = null;
  for (const line of answer.split('\n')) {
    const [, indent, marker = '', info = ''] = FENCE.exec(line.replace(/\r$/, '')) ?? [];
    if (!open) {
      // A backtick fence cannot have backticks in its info string: that is inline code.
      const opens = marker !== '' && !(marker.startsWith('`') && info.includes('`'));
      const isReport = opens && indent === '' && info.trim() === REPORT_FENCE;
      if (opens) open = { marker, isReport, lines: [line] };
      else prose.push(line);
      continue;
    }
    open.lines.push(line);
    const closes =
      marker.startsWith(open.marker[0]!) && marker.length >= open.marker.length && !info.trim();
    if (!closes) continue;
    if (open.isReport) blocks.push(open.lines.slice(1, -1).join('\n'));
    else prose.push(...open.lines);
    open = null;
  }
  if (open) prose.push(...open.lines);
  return { text: prose.join('\n').trim(), blocks, unclosed: open?.isReport === true };
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const listOf = <T>(
  value: unknown,
  accepts: (item: Record<string, unknown>) => boolean,
): readonly T[] =>
  Array.isArray(value) ? (value.filter((item) => isObject(item) && accepts(item)) as T[]) : [];

const filled = (value: unknown): boolean => typeof value === 'string' && value.trim().length > 0;

/** Reads the last `agents-office` block of an agent's final answer. */
export const parseReport = (answer: string): Report => {
  const { text, blocks, unclosed } = splitBlocks(answer);
  const empty = { text, delegate: [], office: [], notes: [], error: null };
  // An unfinished last block may be a correction of an earlier one, so none of them is used.
  if (unclosed) return { ...empty, error: 'agents-office ブロックが閉じられていません' };
  const source = blocks.at(-1);
  if (source === undefined) return empty;
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch (error) {
    return {
      ...empty,
      error: `agents-office ブロックの JSON を読めません: ${error instanceof Error ? error.message : error}`,
    };
  }
  if (!isObject(parsed))
    return { ...empty, error: 'agents-office ブロックは JSON のオブジェクトにしてください' };
  const delegate = listOf<Delegation>(
    parsed.delegate,
    (item) => filled(item.to) && filled(item.title) && filled(item.instructions),
  );
  const office = listOf<OfficeAction>(parsed.office, (item) => filled(item.type));
  /** Whether something the agent asked for would silently disappear. */
  const lost = (value: unknown, kept: readonly unknown[]): boolean =>
    value !== undefined && (!Array.isArray(value) || value.length !== kept.length);
  const errors = [
    lost(parsed.delegate, delegate)
      ? 'delegate は配列で、各項目に to、title、instructions が必要です'
      : '',
    lost(parsed.office, office) ? 'office は配列で、各項目に type が必要です' : '',
  ].filter(Boolean);
  return {
    text,
    delegate,
    office,
    notes: listOf<ProfileNote>(parsed.notes, (item) => filled(item.file) && filled(item.text)),
    error: errors.join(' / ') || null,
  };
};
