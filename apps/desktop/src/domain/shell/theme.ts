export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_ORDER: readonly ThemePreference[] = ['light', 'dark', 'system'];
export const THEME_LABELS: Readonly<Record<ThemePreference, string>> = {
  light: 'ライト',
  dark: 'ダーク',
  system: 'システム',
};

/** The warm light theme is the default (D-018). */
export const parseThemePreference = (value: unknown): ThemePreference =>
  value === 'dark' || value === 'system' ? value : 'light';

export const resolveTheme = (preference: ThemePreference, systemDark: boolean): ResolvedTheme => {
  if (preference === 'system') return systemDark ? 'dark' : 'light';
  return preference;
};

export const nextTheme = (preference: ThemePreference): ThemePreference =>
  THEME_ORDER[(THEME_ORDER.indexOf(preference) + 1) % THEME_ORDER.length]!;
