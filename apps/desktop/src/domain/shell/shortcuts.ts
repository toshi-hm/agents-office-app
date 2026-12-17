/** Commands a key can run. Escape is fixed: it always cancels, so it is not listed here. */
export type ShortcutCommand =
  | 'ask-president'
  | 'new-task'
  | 'new-agent'
  | 'open-settings'
  | 'open-schedules'
  | 'open-daily-report'
  | 'open-shortcuts'
  | 'toggle-mini'
  | 'toggle-pin'
  | 'cycle-theme'
  | 'refresh'
  | 'show-agents'
  | 'show-tasks'
  | 'search-tasks'
  | 'show-approval'
  | 'next-agent'
  | 'previous-agent'
  | 'open-palette';

export type ShortcutAction = ShortcutCommand | 'escape';

/** One key combination, such as Cmd+Shift+M. `key` is lower case for letters. */
export type KeyCombo = Readonly<{
  key: string;
  meta: boolean;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
}>;

/** null means the command has no key. */
export type ShortcutBindings = Readonly<Record<ShortcutCommand, KeyCombo | null>>;

export type KeyLike = Readonly<{
  key: string;
  code?: string | undefined;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  isComposing?: boolean | undefined;
  keyCode?: number | undefined;
}>;

export type ShortcutDefinition = Readonly<{
  command: ShortcutCommand;
  label: string;
  group: string;
}>;

/** In the order the shortcut list shows them. */
export const SHORTCUT_DEFINITIONS: readonly ShortcutDefinition[] = [
  { command: 'ask-president', label: '社長に依頼', group: '依頼' },
  { command: 'new-task', label: '仕事を依頼', group: '依頼' },
  { command: 'new-agent', label: '社員を追加', group: '依頼' },
  { command: 'open-schedules', label: '定期依頼を開く', group: '依頼' },
  { command: 'open-daily-report', label: '日報を開く', group: '依頼' },
  { command: 'show-agents', label: '社員の一覧を表示', group: '移動' },
  { command: 'show-tasks', label: '仕事の一覧を表示', group: '移動' },
  { command: 'search-tasks', label: '仕事を検索', group: '移動' },
  { command: 'next-agent', label: '次の社員を選ぶ', group: '移動' },
  { command: 'previous-agent', label: '前の社員を選ぶ', group: '移動' },
  { command: 'show-approval', label: '承認待ちを表示', group: '移動' },
  { command: 'toggle-mini', label: '小さなオフィスと切り替え', group: '表示' },
  { command: 'toggle-pin', label: '最前面に固定', group: '表示' },
  { command: 'cycle-theme', label: 'テーマを切り替え', group: '表示' },
  { command: 'refresh', label: '再読み込み', group: '表示' },
  { command: 'open-settings', label: '設定を開く', group: 'アプリ' },
  { command: 'open-shortcuts', label: 'ショートカット一覧を開く', group: 'アプリ' },
  { command: 'open-palette', label: 'コマンドパレットを開く', group: 'アプリ' },
];

export const SHORTCUT_COMMANDS: readonly ShortcutCommand[] = SHORTCUT_DEFINITIONS.map(
  (definition) => definition.command,
);

export const SHORTCUT_LABELS = Object.fromEntries(
  SHORTCUT_DEFINITIONS.map((definition) => [definition.command, definition.label]),
) as Readonly<Record<ShortcutCommand, string>>;

const combo = (key: string, modifiers: Partial<Omit<KeyCombo, 'key'>> = {}): KeyCombo => ({
  key,
  meta: false,
  ctrl: false,
  alt: false,
  shift: false,
  ...modifiers,
});

export const DEFAULT_SHORTCUTS: ShortcutBindings = {
  // `/` also covers `・`, which the same key types in Japanese input.
  'ask-president': combo('/'),
  'new-task': combo('n', { meta: true }),
  'new-agent': combo('n', { meta: true, shift: true }),
  'open-schedules': combo('e', { meta: true, shift: true }),
  'open-daily-report': null,
  'show-agents': combo('1', { meta: true }),
  'show-tasks': combo('2', { meta: true }),
  'search-tasks': combo('f', { meta: true }),
  'next-agent': combo(']', { meta: true }),
  'previous-agent': combo('[', { meta: true }),
  'show-approval': combo('a', { meta: true, shift: true }),
  // Cmd+Shift+M, so macOS native Cmd+M (Minimize Window) is never shadowed.
  'toggle-mini': combo('m', { meta: true, shift: true }),
  'toggle-pin': combo('p', { meta: true, shift: true }),
  'cycle-theme': combo('l', { meta: true, shift: true }),
  refresh: combo('r', { meta: true }),
  'open-settings': combo(',', { meta: true }),
  'open-shortcuts': combo('/', { meta: true }),
  'open-palette': combo('k', { meta: true }),
};

/** Characters that the same physical key types in Japanese or full-width input. */
const KEY_ALIASES: Readonly<Record<string, string>> = {
  '・': '/',
  '／': '/',
  '？': '?',
  '、': ',',
  '，': ',',
  '。': '.',
  '．': '.',
  '「': '[',
  '」': ']',
  '［': '[',
  '］': ']',
};

const MODIFIER_KEYS = new Set(['Meta', 'Control', 'Alt', 'Shift', 'CapsLock', 'Fn', 'OS']);

/** Option changes the character a key types on macOS, so the physical key names it instead. */
const keyFromCode = (code: string | undefined): string | null => {
  const match = code ? /^(?:Key([A-Z])|Digit([0-9]))$/.exec(code) : null;
  return match ? (match[1] ?? match[2] ?? '').toLowerCase() : null;
};

/** A single character outside ASCII that no alias covers, such as a Cyrillic letter. */
const isForeignChar = (key: string): boolean =>
  key.length === 1 && key.charCodeAt(0) > 0x7f && !(key in KEY_ALIASES);

const normalizeKey = (event: KeyLike): string => {
  // The typed character follows the user's layout (Colemak, Dvorak…), so it wins. The physical
  // key is only a fallback when Option changed the character or the layout has no Latin letters.
  const needsCode = event.altKey || ((event.metaKey || event.ctrlKey) && isForeignChar(event.key));
  const fromCode = needsCode ? keyFromCode(event.code) : null;
  if (fromCode) return fromCode;
  const key = KEY_ALIASES[event.key] ?? event.key;
  return key.length === 1 ? key.toLowerCase() : key;
};

/** A typed symbol such as `?` already carries Shift, so Shift is only kept for letters, digits and named keys. */
const keepsShift = (key: string): boolean => key.length > 1 || /^[a-z0-9]$/.test(key);

const isComposing = (event: KeyLike): boolean =>
  Boolean(event.isComposing) || event.keyCode === 229;

/** The combination a key press makes, or null for a lone modifier or IME input. */
export const comboFromEvent = (event: KeyLike): KeyCombo | null => {
  if (isComposing(event) || MODIFIER_KEYS.has(event.key) || event.key === 'Dead') return null;
  const key = normalizeKey(event);
  if (!key || key === 'Unidentified') return null;
  return {
    key,
    meta: event.metaKey,
    ctrl: event.ctrlKey,
    alt: event.altKey,
    shift: event.shiftKey && keepsShift(key),
  };
};

export const sameCombo = (a: KeyCombo | null, b: KeyCombo | null): boolean =>
  a !== null &&
  b !== null &&
  a.key === b.key &&
  a.meta === b.meta &&
  a.ctrl === b.ctrl &&
  a.alt === b.alt &&
  a.shift === b.shift;

/** Without Cmd or Ctrl a key would type text, so it only counts outside text fields. */
export const isPlainCombo = (value: KeyCombo): boolean => !value.meta && !value.ctrl;

/**
 * Text fields use Control (⌃A, ⌃K…), Option and Cmd with named keys (⌘←, ⌘⌫…) for editing, so
 * only Cmd with a character key acts there.
 */
export const worksInTextFields = (value: KeyCombo): boolean => value.meta && value.key.length === 1;

export const matchShortcut = (
  event: KeyLike,
  bindings: ShortcutBindings = DEFAULT_SHORTCUTS,
): ShortcutAction | null => {
  // While a Japanese IME is composing, Escape and Enter belong to the input method.
  if (isComposing(event)) return null;
  if (event.key === 'Escape') {
    return event.metaKey || event.ctrlKey || event.altKey ? null : 'escape';
  }
  const pressed = comboFromEvent(event);
  if (!pressed) return null;
  return SHORTCUT_COMMANDS.find((command) => sameCombo(bindings[command], pressed)) ?? null;
};

/** Keys the app keeps for itself or that macOS and text editing rely on. */
const RESERVED: readonly KeyCombo[] = [
  combo('Escape'),
  combo('Tab'),
  combo('Tab', { shift: true }),
  combo('Enter'),
  combo('Enter', { meta: true }),
  combo(' '),
  combo('Backspace'),
  combo('Delete'),
  ...['q', 'w', 'h', 'm', 'c', 'v', 'x', 'z', 'a'].map((key) => combo(key, { meta: true })),
  combo('z', { meta: true, shift: true }),
  // Hide Others and Full Screen in the app menu.
  combo('h', { meta: true, alt: true }),
  combo('f', { meta: true, ctrl: true }),
];

export type BindingCheck =
  | Readonly<{ ok: true }>
  | Readonly<{ ok: false; reason: 'reserved' | 'needs-key' }>
  | Readonly<{ ok: false; reason: 'taken'; by: ShortcutCommand }>;

/** Whether `value` can be given to `command` alongside the other bindings. */
export const checkBinding = (
  bindings: ShortcutBindings,
  command: ShortcutCommand,
  value: KeyCombo,
): BindingCheck => {
  // Forms and the chat composer send with Enter in several combinations, before any shortcut.
  if (value.key === 'Enter' || RESERVED.some((reserved) => sameCombo(reserved, value))) {
    return { ok: false, reason: 'reserved' };
  }
  // A plain Shift+key would only type a capital letter; it needs a real key behind it.
  if (isPlainCombo(value) && !value.alt && value.key.length > 1 && !/^F[0-9]+$/.test(value.key)) {
    return { ok: false, reason: 'needs-key' };
  }
  const by = SHORTCUT_COMMANDS.find(
    (other) => other !== command && sameCombo(bindings[other], value),
  );
  return by ? { ok: false, reason: 'taken', by } : { ok: true };
};

export const describeBindingCheck = (check: BindingCheck): string | null => {
  if (check.ok) return null;
  if (check.reason === 'taken') {
    return `「${SHORTCUT_LABELS[check.by]}」で使用中です。先にそちらを変更してください。`;
  }
  return check.reason === 'reserved'
    ? 'このキーはアプリや macOS が使うため割り当てられません。'
    : '文字キーか、⌘ などと組み合わせたキーを押してください。';
};

const KEY_SYMBOLS: Readonly<Record<string, string>> = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Enter: '↩',
  Backspace: '⌫',
  Delete: '⌦',
  Escape: 'Esc',
  Tab: '⇥',
  ' ': 'Space',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
};

/** macOS style, such as ⌘⇧M. */
export const formatCombo = (value: KeyCombo | null): string => {
  if (!value) return '';
  const key =
    KEY_SYMBOLS[value.key] ?? (value.key.length === 1 ? value.key.toUpperCase() : value.key);
  return `${value.ctrl ? '⌃' : ''}${value.alt ? '⌥' : ''}${value.shift ? '⇧' : ''}${value.meta ? '⌘' : ''}${key}`;
};

/** Appends the key to a button title, such as 「設定 (⌘,)」. */
export const withShortcut = (title: string, value: KeyCombo | null): string =>
  value ? `${title} (${formatCombo(value)})` : title;

/**
 * The key shown in the menu bar, in Tauri's accelerator form such as `Cmd+Shift+M`. Only Cmd with
 * a character key: the page already runs those in text fields, so the menu acting on them changes
 * nothing. Keys the menu cannot show are null and stay page-only.
 */
export const menuAccelerator = (value: KeyCombo | null): string | null => {
  if (!value || !worksInTextFields(value) || value.key === '+') return null;
  const modifiers = [value.ctrl && 'Ctrl', value.alt && 'Alt', value.shift && 'Shift', 'Cmd'];
  return [...modifiers.filter(Boolean), value.key.toUpperCase()].join('+');
};

export const menuAccelerators = (
  bindings: ShortcutBindings,
): Readonly<Record<ShortcutCommand, string | null>> =>
  Object.fromEntries(
    SHORTCUT_COMMANDS.map((command) => [command, menuAccelerator(bindings[command])]),
  ) as Record<ShortcutCommand, string | null>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const parseCombo = (value: unknown): KeyCombo | null | undefined => {
  if (value === null) return null;
  if (!isRecord(value) || typeof value['key'] !== 'string' || !value['key']) return undefined;
  return {
    key: value['key'],
    meta: value['meta'] === true,
    ctrl: value['ctrl'] === true,
    alt: value['alt'] === true,
    shift: value['shift'] === true,
  };
};

/** Saved changes over the defaults; anything unreadable falls back to the default. */
export const parseShortcutBindings = (value: unknown): ShortcutBindings => {
  if (!isRecord(value)) return DEFAULT_SHORTCUTS;
  const result: Record<ShortcutCommand, KeyCombo | null> = { ...DEFAULT_SHORTCUTS };
  for (const command of SHORTCUT_COMMANDS) {
    if (!(command in value)) continue;
    const parsed = parseCombo(value[command]);
    // A key saved before it was reserved goes back to none.
    const reserved = parsed && RESERVED.some((combo) => sameCombo(combo, parsed));
    if (parsed !== undefined) result[command] = reserved ? null : parsed;
  }
  // Two commands on one key would leave the later one unreachable; drop the later key.
  SHORTCUT_COMMANDS.forEach((command, index) => {
    const earlier = SHORTCUT_COMMANDS.slice(0, index);
    if (earlier.some((other) => sameCombo(result[other], result[command]))) result[command] = null;
  });
  return result;
};

/** Only the commands whose key differs from the default, so new defaults still reach users. */
export const diffFromDefaults = (
  bindings: ShortcutBindings,
): Partial<Record<ShortcutCommand, KeyCombo | null>> =>
  Object.fromEntries(
    SHORTCUT_COMMANDS.filter((command) => {
      const current = bindings[command];
      const fallback = DEFAULT_SHORTCUTS[command];
      return current === null ? fallback !== null : !sameCombo(current, fallback);
    }).map((command) => [command, bindings[command]]),
  );

export const isDefaultBinding = (bindings: ShortcutBindings, command: ShortcutCommand): boolean =>
  !(command in diffFromDefaults(bindings));

/** Cmd+Enter submits a multi-line prompt. */
export const isSubmitKey = (event: KeyLike): boolean =>
  event.key === 'Enter' && event.metaKey && !event.isComposing && event.keyCode !== 229;

/** Escape clears a search, unless it is cancelling an IME conversion. */
export const isClearSearchKey = (event: KeyLike): boolean =>
  event.key === 'Escape' && !event.isComposing && event.keyCode !== 229;
