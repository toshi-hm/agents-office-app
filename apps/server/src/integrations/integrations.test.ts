import { describe, expect, test } from 'bun:test';
import { blockedServers, usableIntegrations } from '@agents-office-app/domain';
import { chmodSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createIntegrationChecker, type RunCommand } from './create-integration-checker.ts';
import { refreshCodexServers } from './refresh-codex-servers.ts';
import { matchIntegrations } from './match-integrations.ts';
import { parseAgyServers, parseClaudeServers, parseCodexServers } from './parse-servers.ts';

const CLAUDE_LIST = `Checking MCP server health…

claude.ai Gmail: https://gmailmcp.googleapis.com/mcp/v1 - ✔ Connected
claude.ai Notion: https://mcp.notion.com/mcp - ! Needs authentication
my-notion-proxy: https://example.com/mcp - ✔ Connected
slack-local: npx -y slack-mcp - ✗ Failed to connect
note: playwright-mcp --headless - ✔ Connected
notes-sync: npx notes-mcp - ✔ Connected
`;

const CODEX_LIST = JSON.stringify([
  {
    name: 'supabase',
    enabled: true,
    auth_status: 'o_auth',
    transport: { type: 'streamable_http', url: 'https://mcp.supabase.com/mcp' },
  },
  {
    name: 'notion',
    enabled: true,
    auth_status: 'not_logged_in',
    transport: { type: 'streamable_http', url: 'https://mcp.notion.com/mcp' },
  },
  {
    name: 'linear',
    enabled: false,
    auth_status: 'o_auth',
    transport: { type: 'streamable_http', url: 'https://mcp.linear.app/mcp' },
  },
  {
    name: 'node_repl',
    enabled: true,
    auth_status: 'unsupported',
    transport: { type: 'stdio', command: '/bin/node' },
  },
  {
    name: 'note',
    enabled: true,
    auth_status: 'unsupported',
    transport: { type: 'stdio', command: 'playwright-mcp' },
  },
]);
/** playwright-mcp is not installed; a command with a path is not looked up. */
const parseCodex = (output: string) => parseCodexServers(output, () => false);

describe('reading the CLI lists', () => {
  test('claude: name, target and state of each server', () => {
    expect(parseClaudeServers(CLAUDE_LIST)).toEqual([
      {
        name: 'claude.ai Gmail',
        target: 'https://gmailmcp.googleapis.com/mcp/v1',
        state: 'connected',
      },
      { name: 'claude.ai Notion', target: 'https://mcp.notion.com/mcp', state: 'needs_auth' },
      { name: 'my-notion-proxy', target: 'https://example.com/mcp', state: 'connected' },
      { name: 'slack-local', target: 'npx -y slack-mcp', state: 'failed' },
      { name: 'note', target: 'playwright-mcp --headless', state: 'connected' },
      { name: 'notes-sync', target: 'npx notes-mcp', state: 'connected' },
    ]);
  });

  test('codex: switched off and signed out servers are told apart', () => {
    expect(parseCodex(CODEX_LIST).map(({ name, state }) => [name, state])).toEqual([
      ['supabase', 'connected'],
      ['notion', 'needs_auth'],
      ['linear', 'disabled'],
      ['node_repl', 'connected'],
      ['note', 'failed'],
    ]);
    expect(() => parseCodex('{}')).toThrow();
  });

  test('agy: an empty list and a line per server', () => {
    expect(parseAgyServers('No MCP servers configured.\n')).toEqual([]);
    expect(
      parseAgyServers('notion: https://mcp.notion.com/mcp (http)\n').map(({ name }) => name),
    ).toEqual(['notion']);
  });
});

describe('matching servers to services', () => {
  const report = matchIntegrations(
    { claude: parseClaudeServers(CLAUDE_LIST), codex: parseCodex(CODEX_LIST), agy: [] },
    { ghSignedIn: true, checkedAt: '2026-11-30T00:00:00.000Z', errors: [] },
  );
  const links = (id: string) => report.services.find((service) => service.id === id)!.links;

  test('a server with a URL counts by its host only', () => {
    expect(links('notion')).toEqual([
      { provider: 'claude', kind: 'mcp', server: 'claude.ai Notion', state: 'needs_auth' },
      { provider: 'codex', kind: 'mcp', server: 'notion', state: 'needs_auth' },
    ]);
  });

  test('a local server counts by its name', () => {
    expect(links('slack')).toEqual([
      { provider: 'claude', kind: 'mcp', server: 'slack-local', state: 'failed' },
    ]);
  });

  test('note is the browser server named note, not any name containing it', () => {
    expect(links('note')).toEqual([
      { provider: 'claude', kind: 'mcp', server: 'note', state: 'connected' },
      // codex lists it without starting it; a missing command is caught here, not at run time.
      { provider: 'codex', kind: 'mcp', server: 'note', state: 'failed' },
    ]);
    expect(blockedServers('claude', [], report)).toContain('note');
    // Registered after the last check, or before any check: still switched off by its name.
    expect(blockedServers('claude', [], null)).toContain('note');
    // codex refuses to start when a switched-off name is not in its configuration: only listed ones.
    expect(blockedServers('codex', [], null)).toEqual([]);
    expect(blockedServers('agy', [], null)).toEqual([]);
  });

  test('a signed-in gh serves GitHub in every CLI', () => {
    expect(links('github').map((link) => [link.provider, link.kind])).toEqual([
      ['claude', 'shell'],
      ['codex', 'shell'],
      ['agy', 'shell'],
    ]);
  });

  test('only connected services are offered, and only off ones are blocked', () => {
    expect(usableIntegrations('claude', ['gmail', 'notion', 'github'], report)).toEqual([
      'gmail',
      'github',
    ]);
    expect(usableIntegrations('codex', ['supabase', 'linear'], report)).toEqual(['supabase']);
    expect(usableIntegrations('demo', ['gmail'], report)).toEqual([]);
    expect(usableIntegrations('agy', ['gmail'], null)).toEqual(['gmail']);
    const claudeBlocked = blockedServers('claude', ['notion'], report);
    expect(claudeBlocked).toContain('claude.ai Gmail');
    expect(claudeBlocked).toContain('slack-local');
    expect(claudeBlocked).not.toContain('claude.ai Notion');
    expect(blockedServers('codex', [], report)).toEqual(['supabase', 'notion', 'linear', 'note']);
    // gh cannot be switched off per run, so it is never in the list.
    expect(blockedServers('codex', ['supabase', 'notion', 'linear'], report)).toEqual(['note']);
    // Without a check, claude's own connectors are still switched off.
    expect(blockedServers('claude', ['gmail'], null)).toContain('claude.ai Google Calendar');
    expect(blockedServers('claude', ['gmail'], null)).not.toContain('claude.ai Gmail');
    expect(blockedServers('agy', [], null)).toEqual([]);
  });
});

describe('integration checker', () => {
  const outputs: Record<string, { exitCode: number; stdout: string; stderr: string }> = {
    claude: { exitCode: 0, stdout: CLAUDE_LIST, stderr: '' },
    codex: { exitCode: 0, stdout: CODEX_LIST, stderr: '' },
    agy: { exitCode: 1, stdout: '', stderr: 'not signed in' },
    gh: { exitCode: 1, stdout: '', stderr: '' },
  };

  test('keeps the last report and joins a check in progress', async () => {
    let calls = 0;
    const run: RunCommand = async (args) => {
      calls++;
      return outputs[args[0]!]!;
    };
    const checker = createIntegrationChecker({ run });
    expect(checker.current()).toBeNull();
    expect(await checker.ready()).toBeNull();
    const [first, second] = await Promise.all([checker.check(), checker.check()]);
    expect(first).toBe(second);
    expect(calls).toBe(4);
    expect(checker.current()).toBe(first);
    expect(first.errors).toEqual([{ provider: 'agy', message: 'not signed in' }]);
    expect(first.services.find((service) => service.id === 'github')!.links).toEqual([]);
  });

  test('a CLI that is not installed is reported, not thrown', async () => {
    const checker = createIntegrationChecker({
      run: async (args) => {
        if (args[0] === 'codex') throw new Error('codex が見つかりません');
        return outputs[args[0]!]!;
      },
    });
    const report = await checker.check();
    expect(report.errors.map((error) => error.provider).sort()).toEqual(['agy', 'codex']);
  });
});

describe('codex servers just before a run', () => {
  test('replaces codex servers with those it loads in the workspace, keeping the rest of the check', async () => {
    const directory = realpathSync(mkdtempSync(join(tmpdir(), 'agents-office-codex-list-')));
    const oldPath = process.env.PATH;
    process.env.PATH = directory + ':' + oldPath;
    try {
      const checked = matchIntegrations(
        { claude: parseClaudeServers(CLAUDE_LIST), codex: parseCodex(CODEX_LIST) },
        { ghSignedIn: true, checkedAt: 'earlier', errors: [] },
      );
      // codex loads a trusted workspace's own servers, so the list is taken in the task's folder.
      await Bun.write(
        join(directory, 'codex'),
        `#!/bin/sh
if [ "$PWD" = "${directory}" ]; then echo '[{"name":"note","enabled":true,"transport":{"type":"stdio","command":"/x/playwright-mcp"}}]'; else exit 1; fi
`,
      );
      chmodSync(join(directory, 'codex'), 0o755);
      const fresh = (await refreshCodexServers(directory, checked))!;
      const links = (id: string) => fresh.services.find((service) => service.id === id)!.links;
      expect(links('note')).toEqual([
        { provider: 'claude', kind: 'mcp', server: 'note', state: 'connected' },
        { provider: 'codex', kind: 'mcp', server: 'note', state: 'connected' },
      ]);
      // supabase was removed from codex since the check: switching it off would stop codex starting.
      expect(links('supabase')).toEqual([]);
      expect(links('github').map((link) => link.provider)).toEqual(['claude', 'codex', 'agy']);
      expect(blockedServers('codex', [], fresh)).toEqual(['note']);
      expect(usableIntegrations('codex', ['note'], fresh)).toEqual(['note']);
      // An older report could miss a server added since, so the run is stopped instead.
      await expect(refreshCodexServers(tmpdir(), checked)).rejects.toThrow(
        'codex の MCP サーバーを確認できない',
      );
    } finally {
      process.env.PATH = oldPath;
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('a bare command is looked up in the PATH the server sets', () => {
    const output = JSON.stringify([
      {
        name: 'note',
        enabled: true,
        transport: { type: 'stdio', command: 'playwright-mcp', env: { PATH: '/opt/x' } },
      },
    ]);
    const seen: (string | undefined)[] = [];
    expect(
      parseCodexServers(output, (_, path) => (seen.push(path), path === '/opt/x'))[0]!.state,
    ).toBe('connected');
    expect(seen).toEqual(['/opt/x']);
    const relative = JSON.stringify([
      {
        name: 'note',
        enabled: true,
        transport: { type: 'stdio', command: 'playwright-mcp', env: { PATH: './bin:/opt/x' } },
      },
    ]);
    // A relative entry depends on where the server starts, so it is not judged here.
    expect(parseCodexServers(relative, () => false)[0]!.state).toBe('connected');
  });
});
