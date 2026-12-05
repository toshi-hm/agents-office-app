import type { CliProvider, IntegrationReport } from '@agents-office-app/domain';
import { matchIntegrations, type ListedByProvider } from './match-integrations.ts';
import {
  parseAgyServers,
  parseClaudeServers,
  parseCodexServers,
  type ListedServer,
} from './parse-servers.ts';

/** `claude mcp list` contacts every server, which takes a while. */
const TIMEOUT_MS = 60_000;

export type CommandResult = Readonly<{ exitCode: number; stdout: string; stderr: string }>;
export type RunCommand = (args: readonly string[]) => Promise<CommandResult>;

const runCommand: RunCommand = async (args) => {
  const executable = Bun.which(args[0]!, { PATH: process.env.PATH });
  if (!executable) throw new Error(args[0] + ' が見つかりません');
  const child = Bun.spawn([executable, ...args.slice(1)], {
    stdin: 'ignore',
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: TIMEOUT_MS,
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { exitCode, stdout, stderr };
};

const LISTS: Readonly<
  Record<
    CliProvider,
    { args: readonly string[]; parse: (output: string) => readonly ListedServer[] }
  >
> = {
  claude: { args: ['claude', 'mcp', 'list'], parse: parseClaudeServers },
  codex: { args: ['codex', 'mcp', 'list', '--json'], parse: parseCodexServers },
  agy: { args: ['agy', 'mcp', 'list'], parse: parseAgyServers },
};

const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Asks each CLI which MCP servers it has, without changing anything. The last answer is kept,
 * because a run must not wait for a minute-long check.
 */
export const createIntegrationChecker = ({ run = runCommand }: { run?: RunCommand } = {}) => {
  let report: IntegrationReport | null = null;
  let pending: Promise<IntegrationReport> | null = null;

  const list = async (provider: CliProvider): Promise<readonly ListedServer[]> => {
    const result = await run(LISTS[provider].args);
    if (result.exitCode !== 0) {
      throw new Error(
        (result.stderr || result.stdout).trim().slice(0, 300) || 'exit code ' + result.exitCode,
      );
    }
    return LISTS[provider].parse(result.stdout);
  };

  const collect = async (): Promise<IntegrationReport> => {
    const errors: { provider: CliProvider | 'gh'; message: string }[] = [];
    const listed: Partial<Record<CliProvider, readonly ListedServer[]>> = {};
    const gh = run(['gh', 'auth', 'status']).then(
      (result) => result.exitCode === 0,
      (error: unknown) => {
        errors.push({ provider: 'gh', message: describe(error) });
        return false;
      },
    );
    await Promise.all(
      (Object.keys(LISTS) as CliProvider[]).map(async (provider) => {
        try {
          listed[provider] = await list(provider);
        } catch (error) {
          errors.push({ provider, message: describe(error) });
        }
      }),
    );
    return matchIntegrations(listed as ListedByProvider, {
      ghSignedIn: await gh,
      checkedAt: new Date().toISOString(),
      errors,
    });
  };

  return {
    current: () => report,
    /** Starts a check, or joins the one in progress. */
    check(): Promise<IntegrationReport> {
      pending ??= collect()
        .then((value) => (report = value))
        .finally(() => {
          pending = null;
        });
      return pending;
    },
    /** The latest report, waiting for a check in progress. Never starts one. */
    async ready(): Promise<IntegrationReport | null> {
      if (pending) await pending.catch(() => undefined);
      return report;
    },
  };
};

export type IntegrationChecker = ReturnType<typeof createIntegrationChecker>;
