import { resolveAgySettings } from '@agents-office-app/domain';
import type { Execution } from '@agents-office-app/domain';
import { buildAgyFileSettings } from './agy-file-access.ts';

/**
 * Headless runs cannot ask the user. For development work (editing, tests, git) claude and codex
 * let an automatic reviewer approve or refuse each risky action; nothing bypasses the checks.
 * agy already runs such work in print mode with its own settings; only files outside its
 * workspace need more, which the user switches on.
 */
/** Claude Code names a server's tools `mcp__<name>__<tool>`, with other characters replaced. */
export const claudeToolPrefix = (server: string): string =>
  'mcp__' + server.replace(/[^A-Za-z0-9_-]/g, '_');

/** codex reads `-c` keys as dotted paths, so only plain names can be addressed. */
const CODEX_KEY = /^[A-Za-z0-9_-]+$/;

export const buildCliCommand = (
  execution: Execution,
  prompt: string,
  {
    macFileAccess = false,
    blockedServers = [],
  }: {
    macFileAccess?: boolean;
    /** MCP servers of services the user has not enabled. agy has no switch for one run. */
    blockedServers?: readonly string[];
  } = {},
): string[] => {
  const { model, effort } = execution;
  switch (execution.provider) {
    case 'claude':
      return [
        'claude',
        '-p',
        '--output-format',
        'stream-json',
        '--verbose',
        ...(model ? ['--model', model] : []),
        '--permission-mode',
        'auto',
        '--allowedTools=WebSearch,WebFetch',
        ...(blockedServers.length
          ? ['--disallowedTools=' + blockedServers.map(claudeToolPrefix).join(',')]
          : []),
        '--effort',
        effort,
        '--',
        prompt,
      ];
    case 'codex':
      return [
        // The default workspace holds several repositories and is not one itself.
        'codex',
        'exec',
        '--approve-for-me',
        '--skip-git-repo-check',
        ...(model ? ['-m', model] : []),
        '-c',
        `model_reasoning_effort="${effort}"`,
        '-c',
        'web_search="live"',
        ...blockedServers
          .filter((name) => CODEX_KEY.test(name))
          .flatMap((name) => ['-c', `mcp_servers.${name}.enabled=false`]),
        '--',
        prompt,
      ];
    case 'agy': {
      const agy = resolveAgySettings(model, effort);
      return [
        'agy',
        '--output-format',
        'stream-json',
        ...(agy.model ? ['--model', agy.model] : []),
        ...(agy.effort ? ['--effort', agy.effort] : []),
        ...(macFileAccess ? ['--settings', buildAgyFileSettings()] : []),
        '--print=' + prompt,
      ];
    }
    case 'demo':
      throw new Error('Demo executions do not launch a CLI');
  }
};
