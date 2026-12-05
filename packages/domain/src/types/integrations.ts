import type { ProviderKind } from './agent.ts';

export const INTEGRATION_IDS = [
  'gmail',
  'googleCalendar',
  'googleDrive',
  'supabase',
  'notion',
  'github',
  'slack',
  'linear',
  'note',
] as const;
export type IntegrationId = (typeof INTEGRATION_IDS)[number];

export type CliProvider = Exclude<ProviderKind, 'demo'>;
export const CLI_PROVIDERS: readonly CliProvider[] = ['claude', 'codex', 'agy'];

/**
 * - connected: registered and signed in (for codex and agy: registered and not refused)
 * - needs_auth: registered, but the user still has to sign in
 * - failed: registered, but it did not answer
 * - disabled: registered and switched off in that CLI
 */
export type IntegrationState = 'connected' | 'needs_auth' | 'failed' | 'disabled';

export type IntegrationLink = Readonly<{
  provider: CliProvider;
  /** `mcp`: a server in the CLI's own configuration. `shell`: a command line tool such as gh. */
  kind: 'mcp' | 'shell';
  /** The server's name in that CLI, or the command. */
  server: string;
  state: IntegrationState;
}>;

export type IntegrationStatus = Readonly<{ id: IntegrationId; links: readonly IntegrationLink[] }>;

export type IntegrationReport = Readonly<{
  checkedAt: string;
  services: readonly IntegrationStatus[];
  /** CLIs that could not be asked, with the reason. */
  errors: readonly Readonly<{ provider: CliProvider | 'gh'; message: string }>[];
}>;
