import type { IntegrationReport } from '@agents-office-app/domain';
import { matchIntegrations } from './match-integrations.ts';
import { parseCodexServers } from './parse-servers.ts';

const TIMEOUT_MS = 10_000;

/**
 * The report with codex's MCP servers replaced by those it will load in `cwd` (its own
 * configuration plus a trusted workspace's), read just before a run. `codex mcp list` does not
 * start the servers, so this takes milliseconds. When codex cannot answer, `report` is kept.
 */
export const refreshCodexServers = async (
  cwd: string,
  report: IntegrationReport | null,
  signal?: AbortSignal,
): Promise<IntegrationReport | null> => {
  try {
    const executable = Bun.which('codex', { PATH: process.env.PATH });
    if (!executable) return report;
    const child = Bun.spawn([executable, 'mcp', 'list', '--json'], {
      cwd, stdin: 'ignore', stdout: 'pipe', stderr: 'ignore', timeout: TIMEOUT_MS, signal,
    });
    const [exitCode, stdout] = await Promise.all([child.exited, new Response(child.stdout).text()]);
    if (exitCode !== 0) return report;
    const fresh = matchIntegrations({ codex: parseCodexServers(stdout) }, {
      ghSignedIn: false, checkedAt: new Date().toISOString(), errors: [],
    });
    const isCodexServer = (link: { provider: string; kind: string }) => link.provider === 'codex' && link.kind === 'mcp';
    return {
      checkedAt: report?.checkedAt ?? fresh.checkedAt,
      errors: report?.errors.filter((error) => error.provider !== 'codex') ?? [],
      services: fresh.services.map((service) => ({
        id: service.id,
        links: [
          ...(report?.services.find((cached) => cached.id === service.id)?.links.filter((link) => !isCodexServer(link)) ?? []),
          ...service.links,
        ],
      })),
    };
  } catch {
    return report;
  }
};
