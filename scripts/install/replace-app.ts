/** Swaps an installed app for a new one, keeping the old one until the new one checks out. */
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { read, run } from './app-bundle.ts';

export const requireStopped = (installed: string) => {
  if (read(['ps', '-axo', 'command']).includes(`${installed}/Contents/MacOS/`)) {
    throw new Error('Agents Office が起動中です。終了してから実行してください。');
  }
};

/**
 * The new app is copied and checked in a staging folder first, so a failure never leaves a broken
 * app where Finder would show it. The old app goes to the Trash, and comes back if the move or the
 * check of the installed copy fails.
 */
export const replaceApp = (
  source: string,
  installed: string,
  check: (app: string) => void,
  trash = join(homedir(), '.Trash'),
): string | null => {
  const folder = dirname(installed);
  mkdirSync(folder, { recursive: true });
  const staging = mkdtempSync(join(folder, '.agents-office-install-'));
  try {
    const staged = join(staging, basename(installed));
    run(['ditto', source, staged]);
    check(staged);

    requireStopped(installed);
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const previous = join(trash, `${basename(installed, '.app')} (replaced ${stamp}).app`);
    const replaced = existsSync(installed);
    if (replaced) renameSync(installed, previous);
    // shortcut: two installs at once are not locked against each other; add a lock if that happens.
    let moved = false;
    try {
      renameSync(staged, installed);
      moved = true;
      check(installed);
    } catch (error) {
      // Only the app this run moved in; the staging folder is removed below, taking it along.
      if (moved) renameSync(installed, staged);
      if (replaced) renameSync(previous, installed);
      throw error;
    }
    return replaced ? previous : null;
  } finally {
    // Only the staging folder this run created.
    rmSync(staging, { recursive: true, force: true });
  }
};
