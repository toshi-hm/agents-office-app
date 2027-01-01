import { Database } from 'bun:sqlite';
import { join } from 'node:path';

/** Long enough for a previous copy that is shutting down, e.g. while an update restarts the app. */
const WAIT_MS = 5_000;

export const DATA_IN_USE_MESSAGE =
  'ほかの Agents Office が同じデータを使っています。先にそちらを終了してから、開き直してください';

/**
 * Keeps a second copy off the data folder: it would take the first one's running CLIs for leftovers
 * of a crash and kill them (#274). The lock is an exclusive transaction on a database of its own,
 * which the OS drops with the process, so a crash leaves nothing behind. Returns null when in use.
 */
export const lockDataDir = (dir: string, waitMs = WAIT_MS): (() => void) | null => {
  const lock = new Database(join(dir, 'office.lock'), { strict: true });
  try {
    lock.exec(`PRAGMA busy_timeout = ${waitMs}`);
    lock.exec('BEGIN EXCLUSIVE');
  } catch (error) {
    lock.close();
    if ((error as { code?: string }).code?.startsWith('SQLITE_BUSY')) return null;
    throw error;
  }
  return () => lock.close();
};
