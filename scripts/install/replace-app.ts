/** Swaps an installed app for a new one, keeping the old one until the new one checks out. */
import { dlopen, FFIType, read as readPointer } from 'bun:ffi';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { constants, homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { read, run } from './app-bundle.ts';

const RENAME_SWAP = 0x2;

/** The name of an errno value, such as `ENOTSUP`; the number itself when it has none. */
export const errnoName = (errno: number): string =>
  Object.entries(constants.errno).find(([, value]) => value === errno)?.[0] ?? String(errno);

/** Exchanges two paths atomically (macOS `renamex_np` with RENAME_SWAP). */
const swapPaths = (a: string, b: string) => {
  const { symbols, close } = dlopen('/usr/lib/libSystem.B.dylib', {
    renamex_np: { args: [FFIType.ptr, FFIType.ptr, FFIType.u32], returns: FFIType.i32 },
    // errno lives behind this per-thread pointer on macOS.
    __error: { args: [], returns: FFIType.ptr },
  });
  try {
    const c = (path: string) => Buffer.from(path + '\0');
    if (symbols.renamex_np(c(a), c(b), RENAME_SWAP) !== 0) {
      const errnoPointer = symbols.__error();
      const errno = errnoPointer ? readPointer.i32(errnoPointer) : 0;
      // ENOTSUP, for one, means the volume is not APFS and cannot swap in one step.
      throw new Error(`アプリを入れ替えられませんでした（${errnoName(errno)}）: ${b}`);
    }
  } finally {
    close();
  }
};

/**
 * Runs `undo` after `error` and rethrows `error`. When undoing fails too, both are reported: the
 * first failure stays the message and the cause, so it is not hidden behind the undo's failure.
 */
export const rethrowAfterUndo = (error: unknown, undo: () => void, undoing: string): never => {
  try {
    undo();
  } catch (undoError) {
    const reason = (value: unknown) => (value instanceof Error ? value.message : String(value));
    throw new Error(`${reason(error)}\n${undoing}にも失敗しました: ${reason(undoError)}`, {
      cause: error,
    });
  }
  throw error;
};

export const requireStopped = (installed: string) => {
  if (read(['ps', '-axo', 'command']).includes(`${installed}/Contents/MacOS/`)) {
    throw new Error('Agents Office が起動中です。終了してから実行してください。');
  }
};

/**
 * The new app is copied and checked in a staging folder first, so a failure never leaves a broken
 * app where Finder would show it. The new app then trades places with the old one in one step, and
 * the old one goes to the Trash; they trade back if the check of the installed copy fails.
 * Returns where the old app went: the Trash, or the staging folder when it could not be moved
 * there (it is never deleted). Null when there was no old app.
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
  // Set when the old app could not go to the Trash and is kept in the staging folder instead.
  let keepStaging = false;
  try {
    const staged = join(staging, basename(installed));
    run(['ditto', source, staged]);
    check(staged);

    requireStopped(installed);
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const previous = join(trash, `${basename(installed, '.app')} (replaced ${stamp}).app`);
    const replaced = existsSync(installed);
    // shortcut: two installs at once are not locked against each other; add a lock if that happens.
    if (!replaced) {
      renameSync(staged, installed);
      try {
        check(installed);
      } catch (error) {
        rethrowAfterUndo(error, () => renameSync(installed, staged), '新しいアプリの取り外し');
      }
      return null;
    }
    // Swapped in one step: if the app were missing even for a moment, macOS would take the
    // extension as uninstalled and remove the widgets placed on the desktop.
    swapPaths(staged, installed);
    try {
      check(installed);
    } catch (error) {
      rethrowAfterUndo(error, () => swapPaths(staged, installed), '元のアプリへの入れ替え');
    }
    try {
      renameSync(staged, previous);
      return previous;
    } catch (error) {
      // The Trash may be on another volume (EXDEV) or not writable; the old app is not deleted
      // for that, it stays where it is and the caller reports where.
      keepStaging = true;
      const reason = error instanceof Error ? error.message : String(error);
      console.warn(
        `以前のアプリをゴミ箱へ移せなかったため、残しておきます（${reason}）: ${staged}`,
      );
      return staged;
    }
  } finally {
    // Only the staging folder this run created, and never while it holds the old app.
    if (!keepStaging) rmSync(staging, { recursive: true, force: true });
  }
};
