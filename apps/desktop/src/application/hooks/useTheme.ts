import { useEffect, useState } from 'react';
import { resolveTheme } from '../../domain/shell/theme.ts';
import type { ThemePreference } from '../../domain/shell/theme.ts';
import {
  loadThemePreference,
  saveThemePreference,
} from '../../infrastructure/storage/theme-storage.ts';

const DARK_QUERY = '(prefers-color-scheme: dark)';

export const useTheme = () => {
  const [preference, setPreference] = useState<ThemePreference>(loadThemePreference);
  const [systemDark, setSystemDark] = useState(() => window.matchMedia(DARK_QUERY).matches);

  useEffect(() => {
    const query = window.matchMedia(DARK_QUERY);
    const handleChange = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    setSystemDark(query.matches);
    query.addEventListener('change', handleChange);
    return () => query.removeEventListener('change', handleChange);
  }, []);

  const theme = resolveTheme(preference, systemDark);
  useEffect(() => {
    document.documentElement.dataset['theme'] = theme;
  }, [theme]);
  useEffect(() => saveThemePreference(preference), [preference]);

  return { preference, setPreference, theme };
};
