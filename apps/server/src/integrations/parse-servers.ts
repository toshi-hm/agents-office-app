import type { IntegrationState } from '@agents-office-app/domain';

/** One MCP server as a CLI lists it. `target` is its URL, or its command for a local server. */
export type ListedServer = Readonly<{ name: string; target: string; state: IntegrationState }>;

const CLAUDE_LINE = /^(.+?): (.+) - (.+)$/;

const claudeState = (status: string): IntegrationState => {
  if (/connected/i.test(status)) return 'connected';
  if (/auth/i.test(status)) return 'needs_auth';
  if (/disabled/i.test(status)) return 'disabled';
  return 'failed';
};

/** `claude mcp list`: `name: url-or-command - ✔ Connected`. */
export const parseClaudeServers = (output: string): readonly ListedServer[] =>
  output.split('\n').flatMap((line) => {
    const match = CLAUDE_LINE.exec(line.trim());
    return match ? [{ name: match[1]!, target: match[2]!, state: claudeState(match[3]!) }] : [];
  });

type CodexServer = {
  name?: unknown;
  enabled?: unknown;
  auth_status?: unknown;
  transport?: { url?: unknown; command?: unknown; env?: { PATH?: unknown } | null };
};

const onPath = (command: string, path: string | undefined): boolean =>
  Bun.which(command, { PATH: path ?? process.env.PATH }) !== null;

/**
 * `codex mcp list --json`. It does not contact the servers, so a signed-in one counts as connected.
 * A local server whose command is a bare name not found on PATH would only fail at run time, so it
 * counts as failed. A command with a path depends on the server's own directory and is not checked.
 */
export const parseCodexServers = (
  output: string,
  exists: (command: string, path: string | undefined) => boolean = onPath,
): readonly ListedServer[] => {
  const parsed: unknown = JSON.parse(output);
  if (!Array.isArray(parsed)) throw new Error('codex mcp list did not return a list');
  return (parsed as CodexServer[]).flatMap((server) => {
    if (typeof server.name !== 'string') return [];
    const target = [server.transport?.url, server.transport?.command].find(
      (value) => typeof value === 'string',
    );
    const { url, command, env } = server.transport ?? {};
    // The server's own PATH, when it sets one, is where codex looks for the command. A relative
    // entry depends on where the server starts, so such a PATH is not checked.
    const path = typeof env?.PATH === 'string' ? env.PATH : undefined;
    const checkable =
      typeof url !== 'string' &&
      typeof command === 'string' &&
      !command.includes('/') &&
      !path?.split(':').some((entry) => !entry.startsWith('/'));
    const missing = checkable && !exists(command as string, path);
    const state: IntegrationState =
      server.enabled === false
        ? 'disabled'
        : missing
          ? 'failed'
          : server.auth_status === 'not_logged_in'
            ? 'needs_auth'
            : 'connected';
    return [{ name: server.name, target: (target as string | undefined) ?? '', state }];
  });
};

/**
 * `agy mcp list` prints one server per line; its exact layout is not documented, so the first
 * word is taken as the name and the whole line is searched for the URL.
 */
export const parseAgyServers = (output: string): readonly ListedServer[] =>
  output.split('\n').flatMap((line) => {
    const text = line.trim();
    const name = /^[-*•]?\s*([\w.-]+)/.exec(text)?.[1];
    if (!name || /^no mcp servers/i.test(text) || /^(name|servers?)\b/i.test(text)) return [];
    const state: IntegrationState = /disabled/i.test(text) ? 'disabled' : 'connected';
    return [{ name: name.replace(/:$/, ''), target: text, state }];
  });
