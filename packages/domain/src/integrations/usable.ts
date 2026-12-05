import type { ProviderKind } from '../types/agent.ts';
import { INTEGRATIONS } from './catalog.ts';
import type { IntegrationId, IntegrationReport } from '../types/integrations.ts';

/**
 * Enabled services a CLI is signed in to. Without a report nothing is known, so every enabled
 * service is listed and the agent reports when one turns out to be missing.
 */
export const usableIntegrations = (
  provider: ProviderKind,
  enabled: readonly IntegrationId[],
  report: IntegrationReport | null,
): readonly IntegrationId[] => {
  if (provider === 'demo') return [];
  if (!report) return enabled;
  return enabled.filter((id) =>
    report.services
      .find((service) => service.id === id)
      ?.links.some((link) => link.provider === provider && link.state === 'connected'),
  );
};

/**
 * Server names in one CLI that belong to services the user has not enabled. For claude the
 * claude.ai connectors and the names our setup registers are included even when the report has
 * not seen them, so a failed, unfinished or stale check never lets one through. codex refuses to
 * start when a switched-off name is not in its configuration, so for codex the report must be
 * fresh: the runner lists codex's servers in the task's workspace just before each run.
 */
export const blockedServers = (
  provider: ProviderKind,
  enabled: readonly IntegrationId[],
  report: IntegrationReport | null,
): readonly string[] => {
  const disabled = INTEGRATIONS.filter((service) => !enabled.includes(service.id));
  const named =
    provider === 'claude'
      ? disabled.flatMap((service) =>
          [service.claudeConnectorName ?? [], service.serverName ?? []].flat(),
        )
      : [];
  const found =
    report?.services
      .filter((service) => !enabled.includes(service.id))
      .flatMap((service) => service.links)
      .filter((link) => link.provider === provider && link.kind === 'mcp')
      .map((link) => link.server) ?? [];
  return [...new Set([...named, ...found])];
};
