import { CLI_PROVIDERS } from '@agents-office-app/domain';
import type {
  CliProvider,
  IntegrationId,
  IntegrationReport,
  IntegrationState,
} from '@agents-office-app/domain';

export type IntegrationCell = Readonly<{
  provider: CliProvider;
  label: string;
  state: IntegrationState | 'missing' | 'unknown';
  text: string;
}>;

const PROVIDER_LABELS: Readonly<Record<CliProvider, string>> = {
  claude: 'Claude Code',
  codex: 'Codex',
  agy: 'Antigravity',
};

const STATE_TEXT: Readonly<Record<IntegrationCell['state'], string>> = {
  connected: '接続済み',
  needs_auth: '要サインイン',
  failed: '応答なし',
  disabled: 'CLI で無効',
  missing: '未接続',
  unknown: '未確認',
};

/** When a CLI has the service twice, the most usable entry counts. */
const RANK: readonly IntegrationState[] = ['connected', 'needs_auth', 'disabled', 'failed'];

/** How one service stands in each CLI, as the settings dialog shows it. */
export const describeIntegration = (
  id: IntegrationId,
  report: IntegrationReport | null,
): readonly IntegrationCell[] => {
  const links = report?.services.find((service) => service.id === id)?.links ?? [];
  return CLI_PROVIDERS.map((provider) => {
    const failedToAsk = report?.errors.some((error) => error.provider === provider);
    const state =
      !report || failedToAsk
        ? 'unknown'
        : (RANK.find((rank) =>
            links.some((link) => link.provider === provider && link.state === rank),
          ) ?? 'missing');
    const viaShell = links.some((link) => link.provider === provider && link.kind === 'shell');
    return {
      provider,
      label: PROVIDER_LABELS[provider],
      state,
      text: STATE_TEXT[state] + (state === 'connected' && viaShell ? '（gh）' : ''),
    };
  });
};

export const toggleIntegration = (
  enabled: readonly IntegrationId[],
  id: IntegrationId,
  on: boolean,
): readonly IntegrationId[] =>
  on ? [...new Set([...enabled, id])] : enabled.filter((value) => value !== id);
