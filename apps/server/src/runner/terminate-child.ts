import { signalCliGroup } from '../cli-process-group.ts';
import type { Child } from './types.ts';

export const terminateChildProcess = async (child: Child) => {
  if (signalCliGroup(child.pid, 'SIGTERM')) {
    const deadline = performance.now() + 750;
    // The group can still contain children after its leader exits.
    while (signalCliGroup(child.pid, 0)) {
      if (performance.now() >= deadline) {
        signalCliGroup(child.pid, 'SIGKILL');
        break;
      }
      await Bun.sleep(25);
    }
  }
  await child.exited;
};
