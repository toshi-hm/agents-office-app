import { Database } from 'bun:sqlite';
import { expect, test } from 'bun:test';
import {
  chmodSync,
  closeSync,
  existsSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { OfficeSnapshot, Task } from '@agents-office-app/domain';
import { DATA_IN_USE_MESSAGE } from './data-lock.ts';

const waitFor = async <T>(read: () => T | undefined | Promise<T | undefined>): Promise<T> => {
  const deadline = performance.now() + 5_000;
  do {
    const value = await read();
    if (value !== undefined) return value;
    await Bun.sleep(20);
  } while (performance.now() < deadline);
  throw new Error('Timed out waiting for the server or CLI');
};

const isRunning = (pid: number) => {
  const { stdout, exitCode } = Bun.spawnSync(['/bin/ps', '-p', String(pid), '-o', 'stat=']);
  // An orphan may briefly be a zombie before its new parent reaps it.
  return exitCode === 0 && !stdout.toString().trim().startsWith('Z');
};

const killRemainingPid = (pid: number) => {
  try {
    process.kill(pid, 'SIGKILL');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
  }
};

test.each(['restart', 'renamed process', 'identity mismatch', 'stop'] as const)(
  'handles CLI descendants on %s',
  async (scenario) => {
    const root = mkdtempSync(join(tmpdir(), 'agents-office-orphan-'));
    const pidFile = join(root, 'pids');
    const dataDir = join(root, 'data');
    const token = 'orphan-test';
    const env = {
      ...process.env,
      PATH: root + ':/usr/bin:/bin',
      AGENTS_OFFICE_DATA_DIR: dataDir,
      AGENTS_OFFICE_PORT: '0',
      AGENTS_OFFICE_TOKEN: token,
      TEST_CLI_PIDS: pidFile,
    };
    const readPids = () => {
      if (!existsSync(pidFile)) return;
      const value = readFileSync(pidFile, 'utf8').trim();
      if (/^[1-9]\d* [1-9]\d*$/.test(value)) return value.split(' ').map(Number);
    };
    const servers: Bun.Subprocess[] = [];
    const start = async () => {
      const output = join(root, 'server-' + servers.length + '.log');
      const fd = openSync(output, 'w');
      let server: Bun.Subprocess;
      try {
        server = Bun.spawn([process.execPath, join(import.meta.dir, 'index.ts')], {
          env,
          stdout: fd,
        });
        servers.push(server);
      } finally {
        closeSync(fd);
      }
      const baseUrl = await waitFor(() => {
        const lines = readFileSync(output, 'utf8').split('\n').slice(0, -1);
        for (const line of lines) {
          const message = JSON.parse(line) as { type: string; baseUrl?: string };
          if (message.type === 'ready') return message.baseUrl;
        }
        if (server.exitCode !== null) throw new Error('Server exited before it was ready');
      });
      const api = async <T>(path: string, method = 'GET', data?: object): Promise<T> => {
        const init: RequestInit = {
          method,
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(5_000),
        };
        if (data) init.body = JSON.stringify(data);
        const response = await fetch(baseUrl + '/api/' + path, init);
        expect(response.ok).toBe(true);
        return (await response.json()) as T;
      };
      return { server, api };
    };

    try {
      const cli = join(root, 'claude');
      await Bun.write(
        cli,
        [
          '#!/bin/sh',
          '[ "$1" = mcp ] && exit 0',
          "trap '' TERM",
          '/bin/sleep 60 &',
          'trap - TERM',
          'printf "%s %s\\n" "$$" "$!" > "$TEST_CLI_PIDS"',
          'wait',
        ].join('\n'),
      );
      chmodSync(cli, 0o755);

      const { server, api } = await start();
      await api('agents/agent-demo', 'PATCH', { provider: 'claude', workspacePath: root });
      const { task } = await api<{ task: Task }>('tasks', 'POST', {
        title: 'CLI process group',
        prompt: 'Wait',
        agentId: 'agent-demo',
      });
      const pids = await waitFor(readPids);
      await waitFor(async () => {
        const { executions } = await api<OfficeSnapshot>('snapshot');
        return executions.find(
          ({ taskId, status, pid }) => taskId === task.id && status === 'active' && pid === pids[0],
        );
      });
      expect(pids.map(isRunning)).toEqual([true, true]);
      if (scenario === 'stop') {
        // A second copy on the same data would take this run for a leftover and kill it (#274).
        const second = Bun.spawn([process.execPath, join(import.meta.dir, 'index.ts')], {
          env,
          stdout: 'pipe',
          stderr: 'ignore',
        });
        servers.push(second);
        expect(JSON.parse(await new Response(second.stdout).text())).toEqual({
          type: 'fatal',
          message: DATA_IN_USE_MESSAGE,
        });
        expect(await second.exited).toBe(1);
        expect(pids.map(isRunning)).toEqual([true, true]);

        const { task: stopped } = await api<{ task: Task }>('tasks/' + task.id + '/stop', 'POST');
        expect(stopped.status).toBe('cancelled');
      } else {
        server.kill('SIGKILL');
        await server.exited;
        expect(pids.map(isRunning)).toEqual([true, true]);
        if (scenario === 'identity mismatch' || scenario === 'renamed process') {
          const db = new Database(join(dataDir, 'office.sqlite'));
          try {
            // A CLI that sets its title has another command than the one noted at its start (#275).
            const column = scenario === 'renamed process' ? 'pidCommand' : 'pidStartedAt';
            db.run(`UPDATE executions SET ${column} = 'different' WHERE taskId = ?`, [task.id]);
          } finally {
            db.close();
          }
        }
        const restarted = await start();
        const snapshot = await restarted.api<OfficeSnapshot>('snapshot');
        expect(snapshot.tasks.find(({ id }) => id === task.id)?.status).toBe('failed');
        expect(snapshot.executions.find(({ taskId }) => taskId === task.id)?.summary).toBe(
          'server_restarted',
        );
      }
      if (scenario === 'identity mismatch') {
        expect(pids.map(isRunning)).toEqual([true, true]);
      } else {
        await waitFor(() => (pids.every((pid) => !isRunning(pid)) ? true : undefined));
      }
    } finally {
      for (const server of servers) server.kill('SIGKILL');
      await Promise.all(servers.map((server) => server.exited));
      for (const pid of readPids() ?? []) {
        killRemainingPid(pid);
      }
      rmSync(root, { recursive: true, force: true });
    }
  },
  15_000,
);
