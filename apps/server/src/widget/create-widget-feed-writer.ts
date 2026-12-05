import { renameSync, writeFileSync } from 'node:fs';
import { buildWidgetFeed, type OfficeSnapshot } from '@agents-office-app/domain';
import { logServerError } from '../log-server-error.ts';

export type WidgetFeedWriterOptions = {
  path: string;
  snapshot: () => OfficeSnapshot;
  /** Asks macOS to redraw the widgets. Called only when the shown content changed. */
  reload?: () => void;
  debounceMs?: number;
  /** Minimum gap between reload requests, since WidgetKit budgets them. */
  reloadIntervalMs?: number;
};

export type WidgetFeedWriter = {
  /** Writes soon, merging bursts of changes into one write. */
  schedule: () => void;
  /** Cancels pending work and records that the backend stopped. */
  close: () => void;
};

export const createWidgetFeedWriter = ({
  path,
  snapshot,
  reload,
  debounceMs = 300,
  reloadIntervalMs = 15_000,
}: WidgetFeedWriterOptions): WidgetFeedWriter => {
  let writeTimer: ReturnType<typeof setTimeout> | undefined;
  let reloadTimer: ReturnType<typeof setTimeout> | undefined;
  let lastReloadAt = Number.NEGATIVE_INFINITY;
  let lastContent = '';
  let closed = false;

  const reloadNow = (): void => {
    clearTimeout(reloadTimer);
    reloadTimer = undefined;
    lastReloadAt = performance.now();
    try {
      reload?.();
    } catch (error) {
      logServerError('[widget-feed] reload failed', error);
    }
  };

  const requestReload = (): void => {
    if (reloadTimer !== undefined) return;
    const wait = lastReloadAt + reloadIntervalMs - performance.now();
    if (wait <= 0) reloadNow();
    else reloadTimer = setTimeout(reloadNow, wait);
  };

  /** Returns true when something other than the timestamp changed. */
  const write = (serverRunning: boolean): boolean => {
    try {
      const feed = buildWidgetFeed(snapshot(), serverRunning);
      const temporary = `${path}.tmp`;
      writeFileSync(temporary, JSON.stringify(feed), { mode: 0o600 });
      renameSync(temporary, path);
      const content = JSON.stringify({ ...feed, generatedAt: '' });
      const changed = content !== lastContent;
      lastContent = content;
      return changed;
    } catch (error) {
      // Widgets are optional: a failed write must not take the backend down.
      logServerError('[widget-feed] write failed', error);
      return false;
    }
  };

  return {
    schedule: () => {
      if (closed || writeTimer !== undefined) return;
      writeTimer = setTimeout(() => {
        writeTimer = undefined;
        if (write(true)) requestReload();
      }, debounceMs);
    },
    close: () => {
      if (closed) return;
      closed = true;
      clearTimeout(writeTimer);
      clearTimeout(reloadTimer);
      // The host requests a reload after this process exits.
      write(false);
    },
  };
};
