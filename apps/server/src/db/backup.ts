import type { Database } from 'bun:sqlite';
import { linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';

const backupName = /^office-[0-9]{8}\.sqlite$/;
const generations = 7;

export const backupOfficeDb = (sql: Database, path: string) => {
  const directory = join(dirname(path), 'backups');
  const day = new Date().toISOString().slice(0, 10).replaceAll('-', '');
  const destination = join(directory, `office-${day}.sqlite`);
  const hasDailyBackup = () => lstatSync(destination, { throwIfNoEntry: false })?.isFile() === true;
  if (hasDailyBackup()) return;

  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const temporary = mkdtempSync(join(directory, '.office-'));
  try {
    // Publish the new snapshot only after VACUUM INTO has finished.
    const copy = join(temporary, 'office.sqlite');
    sql.query<never, [string]>('VACUUM INTO ?').run(copy);
    try {
      // A concurrent startup may have published today's copy while this one was being made.
      linkSync(copy, destination);
    } catch (error) {
      if (!(
        error instanceof Error &&
        'code' in error &&
        error.code === 'EEXIST' &&
        hasDailyBackup()
      ))
        throw error;
    }
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }

  const backups = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && backupName.test(entry.name))
    .map((entry) => entry.name)
    .sort()
    .reverse();
  for (const obsolete of backups.slice(generations))
    rmSync(join(directory, obsolete), { force: true });
};
