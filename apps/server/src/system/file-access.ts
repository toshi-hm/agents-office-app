import { readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { FileAccessArea } from '@agents-office-app/domain';

/** `~/Library/Safari` can only be listed with Full Disk Access, so it stands for that grant. */
const AREAS: readonly (Pick<FileAccessArea, 'id' | 'label'> & { path: string })[] = [
  { id: 'desktop', label: 'デスクトップ', path: 'Desktop' },
  { id: 'documents', label: '書類', path: 'Documents' },
  { id: 'downloads', label: 'ダウンロード', path: 'Downloads' },
  { id: 'fullDisk', label: 'フルディスクアクセス', path: 'Library/Safari' },
];

const probe = async (path: string): Promise<boolean | null> => {
  try {
    await readdir(path);
    return true;
  } catch (error) {
    return (error as { code?: string }).code === 'ENOENT' ? null : false;
  }
};

/**
 * What macOS currently lets this process (and the CLIs it starts) read. Listing is asynchronous
 * because macOS may hold it while asking the user, which must not stall the server.
 */
export const checkFileAccess = (home: string = homedir()): Promise<readonly FileAccessArea[]> =>
  Promise.all(
    AREAS.map(async ({ id, label, path }) => ({
      id,
      label,
      readable: await probe(join(home, path)),
    })),
  );
