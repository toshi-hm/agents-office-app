import { useCallback, useEffect, useState } from 'react';
import type { TauriBridge } from '../../domain/ports/desktop-bridge.ts';

/** How often a finished update looks for a quiet moment to restart. */
const RESTART_POLL_MS = 1000;
const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

export type AppUpdate = Readonly<{
  version: string;
  phase: 'available' | 'downloading' | 'installed';
  percent: number;
}>;

/** Offers a newer version, installs it on request, and restarts once the office is idle. */
export const useAppUpdate = (
  bridge: TauriBridge,
  canRestart: () => Promise<boolean>,
  fail: (error: unknown) => void,
) => {
  const [update, setUpdate] = useState<AppUpdate | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);

  useEffect(() => {
    const check = async () => {
      try {
        const version = await bridge.checkForUpdate();
        if (!version) return;
        setUpdate((current) =>
          current && current.phase !== 'available'
            ? current
            : { version, phase: 'available', percent: 0 },
        );
      } catch (error) {
        // Offline, or nothing released yet: the next check tries again.
        console.warn('[update] check failed', error);
      }
    };
    void check();
    const timer = setInterval(() => void check(), CHECK_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [bridge]);

  useEffect(
    () =>
      bridge.onUpdateProgress((percent) =>
        setUpdate((current) => current && { ...current, percent }),
      ),
    [bridge],
  );

  const restart = useCallback(() => void bridge.restartApp().catch(fail), [bridge, fail]);
  const installed = update?.phase === 'installed';
  useEffect(() => {
    if (!installed) return;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const tryRestart = async () => {
      const ready = await canRestart().catch(() => false);
      if (stopped) return;
      if (ready) restart();
      else timer = setTimeout(() => void tryRestart(), RESTART_POLL_MS);
    };
    void tryRestart();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [installed, canRestart, restart]);

  const install = async () => {
    if (update?.phase !== 'available') return;
    setUpdate({ ...update, phase: 'downloading', percent: 0 });
    try {
      await bridge.installUpdate();
      setUpdate({ ...update, phase: 'installed', percent: 100 });
    } catch (error) {
      setUpdate(update);
      fail(error);
    }
  };

  return {
    update: update?.phase === 'available' && update.version === dismissed ? null : update,
    install,
    restart,
    dismiss: () => setDismissed(update?.version ?? null),
  };
};
