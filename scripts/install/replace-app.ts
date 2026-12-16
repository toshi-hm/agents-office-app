/** Swaps an installed app for a new one, keeping the old one until the new one checks out. */
import { dlopen, FFIType, read as readPointer } from 'bun:ffi';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { getSystemErrorName } from 'node:util';
import { read, run } from './app-bundle.ts';

const RENAME_SWAP = 0x2;

/** Exchanges two paths atomically (macOS `renamex_np` with RENAME_SWAP). */
const swapPaths = (a: string, b: string) => {
  const { symbols, close } = dlopen('/usr/lib/libSystem.B.dylib', {
    renamex_np: { args: [FFIType.ptr, FFIType.ptr, FFIType.u32], returns: FFIType.i32 },
    __error: { args: [], returns: FFIType.ptr },
  });
  try {
    const c = (path: string) => Buffer.from(path + '\0');
    if (symbols.renamex_np(c(a), c(b), RENAME_SWAP) !== 0) {
      // errno is per thread; read it right away before anything else can change it.
      const errno = readPointer.i32(symbols.__error()!);
      throw new Error(`アプリを入れ替えられませんでした（${getSystemErrorName(-errno)}）: ${b}`);
    }
  } finally {
    close();
  }
};

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The check's error stays as the cause, so a failed rollback does not hide why the install failed. */
const rollbackFailed = (rollbackError: unknown, cause: unknown, previous?: string) =>
  new Error(
    `新しいアプリの確認に失敗し、元にも戻せませんでした（${messageOf(rollbackError)}）。確認の失敗: ${messageOf(cause)}` +
      (previous ? `。以前のアプリはここに残しています: ${previous}` : ''),
    { cause },
  );

export const requireStopped = (installed: string) => {
  if (read(['ps', '-axo', 'command']).includes(`${installed}/Contents/MacOS/`)) {
    throw new Error('Agents Office が起動中です。終了してから実行してください。');
  }
};

/**
 * The new app is copied and checked in a staging folder first, so a failure never leaves a broken
 * app where Finder would show it. The new app then trades places with the old one in one step, and
 * the old one goes to the Trash; they trade back if the check of the installed copy fails.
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
  // Set when the old app is left in the staging folder, so it must not be removed.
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
        try {
          renameSync(installed, staged);
        } catch (rollbackError) {
          throw rollbackFailed(rollbackError, error);
        }
        throw error;
      }
      return null;
    }
    // Swapped in one step: if the app were missing even for a moment, macOS would take the
    // extension as uninstalled and remove the widgets placed on the desktop.
    swapPaths(staged, installed);
    try {
      check(installed);
    } catch (error) {
      try {
        swapPaths(staged, installed);
      } catch (rollbackError) {
        keepStaging = true;
        throw rollbackFailed(rollbackError, error, staged);
      }
      throw error;
    }
    try {
      renameSync(staged, previous);
      return previous;
    } catch (error) {
      // e.g. EXDEV or a permission error: keep the old app rather than delete it with the staging folder.
      keepStaging = true;
      console.warn(`以前のアプリをゴミ箱へ移せませんでした（${messageOf(error)}）。`);
      console.warn(`以前のアプリはここに残しています: ${staged}`);
      return staged;
    }
  } finally {
    // Only the staging folder this run created.
    if (!keepStaging) rmSync(staging, { recursive: true, force: true });
  }
};
