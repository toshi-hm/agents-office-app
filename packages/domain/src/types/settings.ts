import type { IntegrationId } from './integrations.ts';

export const COMMON_PROMPT_LIMIT = 20_000;

export type OfficeSettings = Readonly<{
  /** Instructions put in front of every task given to a CLI. Empty means none. */
  commonPrompt: string;
  /**
   * Lets Antigravity work on files anywhere on the Mac (claude and codex already can, behind their
   * automatic review). Only the user changes it; no agent action can.
   */
  macFileAccess: boolean;
  /**
   * External services the agents may use. The others are switched off in claude and codex for
   * each run. Only the user changes it; no agent action can.
   */
  integrations: readonly IntegrationId[];
}>;

/** Only the given settings change. */
export type UpdateSettingsInput = Partial<OfficeSettings>;

/** Whether macOS lets the office read a protected place. `null`: it does not exist here. */
export type FileAccessArea = Readonly<{
  id: 'desktop' | 'documents' | 'downloads' | 'fullDisk';
  label: string;
  readable: boolean | null;
}>;
