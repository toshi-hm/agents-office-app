import type { Database } from 'bun:sqlite';
import { mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';

const backupName = /^office-[0-9]{8}\.sqlite$/;
const generations = 7;

export const backupOfficeDb = (sql: Database, path: string) => {
  const directory = join(dirname(path), 'backups');
  const day = new Date().toISOString().slice(0, 10).replaceAll('-', '');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const temporary = mkdtempSync(join(directory, '.office-'));
  try {
    // Publish the new snapshot only after VACUUM INTO has finished.
    const copy = join(temporary, 'office.sqlite');
    sql.query<never, [string]>('VACUUM INTO ?').run(copy);
    renameSync(copy, join(directory, `office-${day}.sqlite`));
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }

  const backups = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isFile() && backupName.test(entry.name))
    .map((entry) => entry.name)
    .sort()
    .reverse();
  for (const obsolete of backups.slice(generations)) rmSync(join(directory, obsolete), { force: true });
};
