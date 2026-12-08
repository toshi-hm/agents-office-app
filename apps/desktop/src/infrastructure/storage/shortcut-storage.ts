import {
  DEFAULT_SHORTCUTS,
  diffFromDefaults,
  parseShortcutBindings,
} from '../../domain/shell/shortcuts.ts';
import type { ShortcutBindings } from '../../domain/shell/shortcuts.ts';

const STORAGE_KEY = 'agents-office:shortcuts';

export const loadShortcutBindings = (): ShortcutBindings => {
  try {
    const saved = globalThis.localStorage?.getItem(STORAGE_KEY);
    return saved ? parseShortcutBindings(JSON.parse(saved)) : DEFAULT_SHORTCUTS;
  } catch {
    return DEFAULT_SHORTCUTS;
  }
};

/** Keeps only the changes, so a later default for an untouched command still applies. */
export const saveShortcutBindings = (bindings: ShortcutBindings): void => {
  try {
    const changes = diffFromDefaults(bindings);
    if (Object.keys(changes).length === 0) globalThis.localStorage?.removeItem(STORAGE_KEY);
    else globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(changes));
  } catch {
    // Storage is a convenience only.
  }
};
