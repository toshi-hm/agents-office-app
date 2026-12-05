import { signalCliGroup } from '../cli-process-group.ts';
import type { Child } from './types.ts';

const STOP_GRACE_MS = 750;

export const terminateChildProcess = async (child: Child) => {
  if (signalCliGroup(child.pid, 'SIGTERM')) {
    const deadline = performance.now() + STOP_GRACE_MS;
    // The group can still contain children after its leader exits.
    while (signalCliGroup(child.pid, 0)) {
      if (performance.now() >= deadline) {
        signalCliGroup(child.pid, 'SIGKILL');
        break;
      }
      await Bun.sleep(25);
    }
  } else if (child.exitCode === null && child.signalCode === null) {
    child.kill('SIGTERM');
    const timer = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }, STOP_GRACE_MS);
    try {
      await child.exited;
    } finally {
      clearTimeout(timer);
    }
    return;
  }
  await child.exited;
};
