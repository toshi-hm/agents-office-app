import { expect, test } from 'bun:test';
import { readCliProcessIdentity } from '../cli-process-group.ts';
import { terminateChildProcess } from './terminate-child.ts';

test('terminates the CLI directly when its process group does not exist', async () => {
  const child = Bun.spawn(
    [
      process.execPath,
      '-e',
      [
        "process.on('SIGTERM', () => console.log('received SIGTERM'));",
        "console.log('ready');",
        'setInterval(() => {}, 1000);',
      ].join('\n'),
    ],
    { stdout: 'pipe', stderr: 'pipe', timeout: 4_000, killSignal: 'SIGKILL' },
  );
  const reader = child.stdout.getReader();
  const decoder = new TextDecoder();
  try {
    expect(decoder.decode((await reader.read()).value)).toBe('ready\n');
    expect(readCliProcessIdentity(child.pid)).toBeNull();
    const started = performance.now();
    await terminateChildProcess(child);
    expect(performance.now() - started).toBeLessThan(2_500);
    expect(decoder.decode((await reader.read()).value)).toBe('received SIGTERM\n');
    expect(child.signalCode).toBe('SIGKILL');
  } finally {
    reader.releaseLock();
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await child.exited;
  }
});
