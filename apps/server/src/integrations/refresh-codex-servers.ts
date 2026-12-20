import type { IntegrationReport } from '@agents-office-app/domain';
import { matchIntegrations } from './match-integrations.ts';
import { parseCodexServers } from './parse-servers.ts';

const TIMEOUT_MS = 10_000;

/**
 * The report with codex's MCP servers replaced by those it will load in `cwd` (its own
 * configuration plus a trusted workspace's), read just before a run. `codex mcp list` does not
 * start the servers, so this takes milliseconds. An older report could miss a server added since,
 * which would then run although its service is off, so a failed listing fails the run.
 */
export const refreshCodexServers = async (
  cwd: string,
  report: IntegrationReport | null,
  signal?: AbortSignal,
): Promise<IntegrationReport | null> => {
  const executable = Bun.which('codex', { PATH: process.env.PATH });
  // Without codex the run fails to start anyway, with its own message.
  if (!executable) return report;
  const child = Bun.spawn([executable, 'mcp', 'list', '--json'], {
    cwd,
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: TIMEOUT_MS,
    signal,
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  signal?.throwIfAborted();
  let listed: ReturnType<typeof parseCodexServers>;
  try {
    if (exitCode !== 0)
      throw new Error((stderr || stdout).trim().slice(0, 300) || 'exit code ' + exitCode);
    listed = parseCodexServers(stdout);
  } catch (error) {
    throw new Error(
      'codex の MCP サーバーを確認できないため、実行を止めました（codex mcp list --json: ' +
        (error instanceof Error ? error.message : String(error)) +
        '）',
      { cause: error },
    );
  }
  const fresh = matchIntegrations(
    { codex: listed },
    {
      ghSignedIn: false,
      checkedAt: new Date().toISOString(),
      errors: [],
    },
  );
  const isCodexServer = (link: { provider: string; kind: string }) =>
    link.provider === 'codex' && link.kind === 'mcp';
  return {
    checkedAt: report?.checkedAt ?? fresh.checkedAt,
    errors: report?.errors.filter((error) => error.provider !== 'codex') ?? [],
    services: fresh.services.map((service) => ({
      id: service.id,
      links: [
        ...(report?.services
          .find((cached) => cached.id === service.id)
          ?.links.filter((link) => !isCodexServer(link)) ?? []),
        ...service.links,
      ],
    })),
  };
};
