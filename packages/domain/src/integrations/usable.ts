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
    report.services.find((service) => service.id === id)?.links.some(
      (link) => link.provider === provider && link.state === 'connected',
    ),
  );
};

/**
 * Server names in one CLI that belong to services the user has not enabled. The claude.ai
 * connectors and the names our setup registers are included even when the check has not seen
 * them, so a failed, unfinished or stale check never lets one through. codex refuses to start when
 * a switched-off name is not in its configuration, so for codex a name counts only when
 * `codexServers` (the names in its configuration now) has it.
 */
export const blockedServers = (
  provider: ProviderKind,
  enabled: readonly IntegrationId[],
  report: IntegrationReport | null,
  codexServers: readonly string[] = [],
): readonly string[] => {
  const disabled = INTEGRATIONS.filter((service) => !enabled.includes(service.id));
  const connectors = provider === 'claude' ? disabled.flatMap((service) => service.claudeConnectorName ?? []) : [];
  const ours = disabled.flatMap((service) => service.serverName ?? []);
  const named = provider === 'claude' ? ours : provider === 'codex' ? ours.filter((name) => codexServers.includes(name)) : [];
  const found = report?.services
    .filter((service) => !enabled.includes(service.id))
    .flatMap((service) => service.links)
    .filter((link) => link.provider === provider && link.kind === 'mcp')
    .map((link) => link.server) ?? [];
  return [...new Set([...connectors, ...named, ...found])];
};
