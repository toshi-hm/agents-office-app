const CHECK_INTERVAL_MS = 2000;

const readParentPid = () => process.ppid;

const probeParent = (pid: number) => {
  process.kill(pid, 0);
};

const parentExists = (pid: number, probe: (pid: number) => void) => {
  try {
    probe(pid);
    return true;
  } catch (error) {
    return !(error instanceof Error && 'code' in error && error.code === 'ESRCH');
  }
};

const scheduleCheck = (check: () => void) => {
  const timer = setInterval(check, CHECK_INTERVAL_MS);
  timer.unref();
  return () => clearInterval(timer);
};

export const watchParent = (
  rawPid: string | undefined,
  onParentExit: () => void,
  { getParentPid = readParentPid, probe = probeParent, schedule = scheduleCheck } = {},
) => {
  if (!rawPid || !/^[1-9]\d*$/.test(rawPid)) return;
  const pid = Number(rawPid);
  if (pid > 0x7fffffff) return;

  const initialParentPid = getParentPid();
  let watching = true;
  const stop = schedule(() => {
    if (!watching || (getParentPid() === initialParentPid && parentExists(pid, probe))) return;
    cancel();
    onParentExit();
  });
  const cancel = () => {
    if (!watching) return;
    watching = false;
    stop();
  };
  return cancel;
};
