import { logServerError } from '../log-server-error.ts';
import type { OfficeDb } from './open-db.ts';

const dayMs = 24 * 60 * 60 * 1000;
const firstFourDigitYear = Date.parse('0000-01-01T00:00:00.000Z');

export const startLogRetention = (
  db: Pick<OfficeDb, 'getSettings' | 'pruneLogBatch'>,
  intervalMs = dayMs,
) => {
  let closed = false;
  let running = false;

  const prune = async () => {
    if (running) return;
    running = true;
    try {
      const startedAt = Date.now();
      while (!closed) {
        const { logRetentionDays } = db.getSettings();
        const before = startedAt - logRetentionDays * dayMs;
        if (logRetentionDays === 0 || before < firstFourDigitYear) return;
        if (!db.pruneLogBatch(new Date(before).toISOString())) return;

        // Let HTTP requests and runner events proceed between transactions.
        await Bun.sleep(0);
      }
    } catch (error) {
      logServerError('Execution logs could not be pruned', error);
    } finally {
      running = false;
    }
  };

  void prune();
  const timer = setInterval(() => void prune(), intervalMs);
  return () => {
    closed = true;
    clearInterval(timer);
  };
};
