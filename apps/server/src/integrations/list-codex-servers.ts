import type { IntegrationReport } from '@agents-office-app/domain';
import { matchIntegrations } from './match-integrations.ts';
import { parseCodexServers } from './parse-servers.ts';

const TIMEOUT_MS = 10_000;

/**
 * codex's servers as it will load them in `cwd` (its own configuration plus a trusted workspace's),
 * read just before a run. `codex mcp list` does not start the servers, so this takes milliseconds.
 * When it cannot be read, `fallback` (the last check) is used.
 */
export const listCodexServers = async (
  cwd: string,
  fallback: IntegrationReport | null,
): Promise<IntegrationReport | null> => {
  try {
    const executable = Bun.which('codex', { PATH: process.env.PATH });
    if (!executable) return fallback;
    const child = Bun.spawn([executable, 'mcp', 'list', '--json'], {
      cwd, stdin: 'ignore', stdout: 'pipe', stderr: 'ignore', timeout: TIMEOUT_MS,
    });
    const [exitCode, stdout] = await Promise.all([child.exited, new Response(child.stdout).text()]);
    if (exitCode !== 0) return fallback;
    return matchIntegrations({ codex: parseCodexServers(stdout) }, {
      ghSignedIn: false, checkedAt: new Date().toISOString(), errors: [],
    });
  } catch {
    return fallback;
  }
};
