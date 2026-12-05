export type CliProcessIdentity = Readonly<{ command: string; startedAt: string }>;

export const readCliProcessIdentity = (pid: number): CliProcessIdentity | null => {
  if (!Number.isSafeInteger(pid) || pid <= 1) return null;
  const result = Bun.spawnSync(['/bin/ps', '-p', String(pid), '-o', 'pgid=,lstart=,comm='], {
    env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' },
    stderr: 'ignore',
  });
  if (result.exitCode !== 0) return null;
  // lstart has five fields in the C locale. comm can contain spaces.
  const match = result.stdout
    .toString()
    .trim()
    .match(/^(\d+)\s+(\S+\s+\S+\s+\d+\s+\S+\s+\d+)\s+(.+)$/);
  if (!match || Number(match[1]) !== pid) return null;
  return { command: match[3]!, startedAt: match[2]! };
};

export const signalCliGroup = (pid: number, signal: 0 | 'SIGTERM' | 'SIGKILL'): boolean => {
  try {
    return process.kill(-pid, signal);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false;
    throw error;
  }
};
