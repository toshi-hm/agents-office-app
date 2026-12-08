import { useCallback, useState } from 'react';
import type { ShortcutBindings } from '../../domain/shell/shortcuts.ts';
import {
  loadShortcutBindings,
  saveShortcutBindings,
} from '../../infrastructure/storage/shortcut-storage.ts';

/** The keys the user chose, kept on this Mac. */
export const useShortcutBindings = () => {
  const [bindings, setBindings] = useState<ShortcutBindings>(loadShortcutBindings);
  const save = useCallback((next: ShortcutBindings) => {
    setBindings(next);
    saveShortcutBindings(next);
  }, []);
  return { bindings, save };
};
