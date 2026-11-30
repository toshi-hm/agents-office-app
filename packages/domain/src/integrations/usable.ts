import type { ProviderKind } from '../types/agent.ts';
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

/** Server names in one CLI that belong to services the user has not enabled. */
export const blockedServers = (
  provider: ProviderKind,
  enabled: readonly IntegrationId[],
  report: IntegrationReport | null,
): readonly string[] =>
  report?.services
    .filter((service) => !enabled.includes(service.id))
    .flatMap((service) => service.links)
    .filter((link) => link.provider === provider && link.kind === 'mcp')
    .map((link) => link.server) ?? [];
