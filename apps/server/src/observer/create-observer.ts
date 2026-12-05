import type { ExternalSession } from '@agents-office-app/domain';
import { parseProcessList } from './parse-process-list.ts';
import { readMacCwds, readMacProcesses } from './read-processes.ts';

export type ObserverOptions = {
  readProcesses?: () => Promise<string>;
  /** Reads each process's current directory. Defaults to lsof, unless `readProcesses` is a stub. */
  readCwds?: (pids: readonly number[]) => Promise<ReadonlyMap<number, string>>;
  managedPids?: () => ReadonlySet<number>;
  onChange?: () => void;
  intervalMs?: number;
};

export const createProcessObserver = (options: ObserverOptions = {}) => {
  const readCwds =
    options.readCwds ??
    (options.readProcesses ? async () => new Map<number, string>() : readMacCwds);
  let sessions: ExternalSession[] = [];
  let inFlight: Promise<void> | undefined;
  let closed = false;

  const scan = async () => {
    try {
      const output = await (options.readProcesses ?? readMacProcesses)();
      if (closed) return;
      const listed = parseProcessList(output, options.managedPids?.());
      // Without its directory a session cannot be tied to an agent, so a failed read is tolerated.
      const cwds = await readCwds(listed.map(({ pid }) => pid)).catch(
        () => new Map<number, string>(),
      );
      if (closed) return;
      const next = listed.map((session) => ({ ...session, cwd: cwds.get(session.pid) ?? null }));
      const changed =
        next.length !== sessions.length ||
        next.some(
          (session, index) =>
            session.pid !== sessions[index]?.pid ||
            session.provider !== sessions[index]?.provider ||
            session.command !== sessions[index]?.command ||
            session.cwd !== sessions[index]?.cwd,
        );
      sessions = next;
      if (changed) options.onChange?.();
    } catch {
      // Keep the previous observation if a process listing fails.
    }
  };

  const refresh = () => {
    if (closed) return Promise.resolve();
    return (inFlight ??= scan().finally(() => {
      inFlight = undefined;
    }));
  };

  const timer = setInterval(() => {
    void refresh();
  }, options.intervalMs ?? 5000);
  void refresh();

  return {
    sessions: () => {
      const managed = options.managedPids?.();
      return sessions.filter(({ pid }) => !managed?.has(pid));
    },
    refresh,
    async close() {
      closed = true;
      clearInterval(timer);
      await inFlight;
    },
  };
};
