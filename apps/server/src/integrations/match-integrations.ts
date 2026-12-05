import { INTEGRATIONS } from '@agents-office-app/domain';
import type {
  CliProvider,
  IntegrationDefinition,
  IntegrationLink,
  IntegrationReport,
} from '@agents-office-app/domain';
import type { ListedServer } from './parse-servers.ts';

const hostOf = (target: string): string | null => {
  const url = /https?:\/\/[^\s"']+/.exec(target)?.[0];
  if (!url) return null;
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
};

const belongs = (service: IntegrationDefinition, server: ListedServer): boolean => {
  const host = hostOf(server.target);
  // A server with a URL is known by its host alone: a name such as "my-notion-proxy" pointing
  // elsewhere is not the service.
  return host ? service.hosts.includes(host) : service.namePattern.test(server.name);
};

export type ListedByProvider = Readonly<Partial<Record<CliProvider, readonly ListedServer[]>>>;

export const matchIntegrations = (
  listed: ListedByProvider,
  {
    ghSignedIn,
    checkedAt,
    errors,
  }: Pick<IntegrationReport, 'checkedAt' | 'errors'> & { ghSignedIn: boolean },
): IntegrationReport => ({
  checkedAt,
  errors,
  services: INTEGRATIONS.map((service) => {
    const links: IntegrationLink[] = (
      Object.entries(listed) as [CliProvider, readonly ListedServer[]][]
    ).flatMap(([provider, servers]) =>
      servers
        .filter((server) => belongs(service, server))
        .map((server) => ({
          provider,
          kind: 'mcp' as const,
          server: server.name,
          state: server.state,
        })),
    );
    if (service.shellTool === 'gh' && ghSignedIn) {
      for (const provider of ['claude', 'codex', 'agy'] as const) {
        links.push({ provider, kind: 'shell', server: 'gh', state: 'connected' });
      }
    }
    return { id: service.id, links };
  }),
});
