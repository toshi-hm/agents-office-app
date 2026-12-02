import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const configPath = (): string => join(Bun.env.CODEX_HOME || join(homedir(), '.codex'), 'config.toml');

/**
 * The MCP server names in codex's configuration right now, read before each run so that a server
 * added after the last check is known. An unreadable file means none.
 */
export const readCodexServers = (path: string = configPath()): readonly string[] => {
  try {
    const { mcp_servers: servers } = Bun.TOML.parse(readFileSync(path, 'utf8')) as { mcp_servers?: unknown };
    return servers && typeof servers === 'object' ? Object.keys(servers) : [];
  } catch {
    return [];
  }
};
