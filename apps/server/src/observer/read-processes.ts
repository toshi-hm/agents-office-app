export const readMacProcesses = async () => {
  const child = Bun.spawn(['ps', '-eo', 'pid=,comm=,args='], { stdout: 'pipe', stderr: 'ignore' });
  const [output, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
  if (code) throw new Error('ps exited with code ' + code);
  return output;
};

/**
 * Parses `lsof -Fpn` output for current directories: a `p<pid>` line, then `n<path>` for it.
 */
export const parseCwdList = (output: string): ReadonlyMap<number, string> => {
  const cwds = new Map<number, string>();
  let pid: number | undefined;
  for (const line of output.split('\n')) {
    if (line.startsWith('p')) pid = Number(line.slice(1));
    else if (line.startsWith('n') && pid !== undefined && Number.isInteger(pid)) {
      cwds.set(pid, line.slice(1));
    }
  }
  return cwds;
};

/** Each process's current directory. Processes that ended or cannot be read are left out. */
export const readMacCwds = async (
  pids: readonly number[],
): Promise<ReadonlyMap<number, string>> => {
  if (pids.length === 0) return new Map();
  // By full path: the app may start the backend with a PATH that leaves out /usr/sbin.
  const child = Bun.spawn(['/usr/sbin/lsof', '-a', '-d', 'cwd', '-p', pids.join(','), '-Fpn'], {
    stdout: 'pipe',
    stderr: 'ignore',
    // Under the C locale lsof prints non-ASCII names as escaped bytes.
    env: { ...process.env, LC_ALL: 'en_US.UTF-8' },
  });
  // lsof exits with 1 when any listed process is gone, and still prints the others.
  const [output] = await Promise.all([new Response(child.stdout).text(), child.exited]);
  return parseCwdList(output);
};
