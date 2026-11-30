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
  transport?: { url?: unknown; command?: unknown };
};

/** `codex mcp list --json`. It does not contact the servers, so a signed-in one counts as connected. */
export const parseCodexServers = (output: string): readonly ListedServer[] => {
  const parsed: unknown = JSON.parse(output);
  if (!Array.isArray(parsed)) throw new Error('codex mcp list did not return a list');
  return (parsed as CodexServer[]).flatMap((server) => {
    if (typeof server.name !== 'string') return [];
    const target = [server.transport?.url, server.transport?.command].find((value) => typeof value === 'string');
    const state: IntegrationState = server.enabled === false
      ? 'disabled'
      : server.auth_status === 'not_logged_in' ? 'needs_auth' : 'connected';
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
