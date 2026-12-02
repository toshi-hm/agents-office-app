import { parseThemePreference } from '../../domain/shell/theme.ts';
import type { ThemePreference } from '../../domain/shell/theme.ts';

const STORAGE_KEY = 'agents-office:theme';

export const loadThemePreference = (): ThemePreference => {
  try {
    return parseThemePreference(globalThis.localStorage?.getItem(STORAGE_KEY));
  } catch {
    return 'light';
  }
};

export const saveThemePreference = (preference: ThemePreference): void => {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, preference);
  } catch {
    // Storage is a convenience only.
  }
};
