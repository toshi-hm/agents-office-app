/** Lines of `pid pgid comm args`. */
export const readMacProcesses = async () => {
  const child = Bun.spawn(['ps', '-eo', 'pid=,pgid=,comm=,args='], {
    stdout: 'pipe',
    stderr: 'ignore',
  });
  const [output, code] = await Promise.all([new Response(child.stdout).text(), child.exited]);
  if (code) throw new Error('ps exited with code ' + code);
  return output;
};

const ESCAPES: Readonly<Record<string, string>> = {
  '\\': '\\',
  b: '\b',
  f: '\f',
  t: '\t',
  n: '\n',
  r: '\r',
};
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Undoes lsof's escapes (`\\`, `\b`, `\f`, `\t`, `\n`, `\r`, `\xHH`) so the name matches the real path. */
const decodeLsofName = (name: string): string => {
  if (!name.includes('\\')) return name;
  const bytes: number[] = [];
  for (const [token] of name.matchAll(/\\x[0-9a-fA-F]{2}|\\[\\bftnr]|[^\\]+|\\/gu)) {
    if (token.startsWith('\\x')) bytes.push(Number.parseInt(token.slice(2), 16));
    else if (token.startsWith('\\'))
      bytes.push(...encoder.encode(ESCAPES[token[1] ?? ''] ?? token));
    else bytes.push(...encoder.encode(token));
  }
  return decoder.decode(new Uint8Array(bytes));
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
      cwds.set(pid, decodeLsofName(line.slice(1)));
    }
  }
  return cwds;
};

const LSOF_TIMEOUT_MS = 3000;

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
  // An unavailable mount can stall lsof; the scan then goes on without directories.
  const deadline = setTimeout(() => child.kill(), LSOF_TIMEOUT_MS);
  try {
    // lsof exits with 1 when any listed process is gone, and still prints the others.
    const [output] = await Promise.all([new Response(child.stdout).text(), child.exited]);
    return child.signalCode ? new Map() : parseCwdList(output);
  } finally {
    clearTimeout(deadline);
  }
};
