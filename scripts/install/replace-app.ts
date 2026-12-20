/** Swaps an installed app for a new one, keeping the old one until the new one checks out. */
import { Database } from 'bun:sqlite';
import { dlopen, FFIType, read as readPointer } from 'bun:ffi';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { constants, homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { activeStatuses } from '../../apps/server/src/db/schema.ts';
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
      // eslint-disable-next-line preserve-caught-error -- keep the primary error as cause
      cause: error,
    });
  }
  throw error;
};

const appPids = (installed: string) =>
  findAppPids(read(['ps', '-axo', 'pid=,command=']), installed);

export const requireStopped = (installed: string) => {
  if (appPids(installed).length > 0) {
    throw new Error('Agents Office が起動中です。終了してから実行してください。');
  }
};

/** Requests an agent is working on now, from the app's database; 0 when there is none yet. */
export const countActiveWork = (dbPath: string): number => {
  if (!existsSync(dbPath)) return 0;
  const db = new Database(dbPath, { readonly: true });
  try {
    const row = db
      .query(`SELECT count(*) AS n FROM executions WHERE status IN (${activeStatuses})`)
      .get() as { n: number };
    return row.n;
  } finally {
    db.close();
  }
};

/** The database the running app's server has open, from `lsof -Fn` output; null if none. */
export const findOpenDatabase = (lsofOutput: string): string | null =>
  lsofOutput
    .split('\n')
    .find((line) => line.startsWith('n') && line.endsWith('/office.sqlite'))
    ?.slice(1) ?? null;

/**
 * Quitting the app cancels the requests it is running, so an update waits until they end. The
 * database is the one the running server has open, wherever AGENTS_OFFICE_DATA_DIR put it.
 */
export const requireIdle = (installed: string) => {
  const ps = read(['ps', '-axo', 'pid=,command=']);
  const apps = findAppPids(ps, installed);
  if (apps.length === 0) return;
  // Each copy may keep its own data, and only one database is checked below.
  if (apps.length > 1) {
    throw new Error(
      'Agents Office が複数起動しています。すべて終了してから実行してください（アプリは終了していません）。',
    );
  }
  const servers = findPidsUnder(ps, `${installed.replace(/\/+$/, '')}/Contents/Resources/`);
  const lsof = servers.length
    ? Bun.spawnSync(['/usr/sbin/lsof', '-a', '-p', servers.join(','), '-Fn']).stdout.toString()
    : '';
  const database = findOpenDatabase(lsof);
  if (!database || !existsSync(database)) {
    throw new Error(
      '作業中の依頼があるか確かめられませんでした。Agents Office を終了してから実行してください。',
    );
  }
  const active = countActiveWork(database);
  if (active > 0) {
    throw new Error(
      `作業中の依頼が ${active} 件あります。終わってから実行してください（アプリは終了していません）。`,
    );
  }
};

/** PIDs of processes whose command starts with `prefix`, other than this one. */
const findPidsUnder = (psOutput: string, prefix: string): number[] => {
  const pids: number[] = [];
  for (const line of psOutput.split('\n')) {
    const match = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (!match) continue;
    const [, pidText, command] = match;
    if (!pidText || !command) continue;
    const pid = Number(pidText);
    if (Number.isInteger(pid) && pid > 0 && pid !== process.pid && command.startsWith(prefix)) {
      pids.push(pid);
    }
  }
  return pids;
};

/** PIDs of app extensions (e.g. widgets) launched from `installed/Contents/PlugIns/`. */
export const findPluginPids = (psOutput: string, installed: string): number[] =>
  findPidsUnder(psOutput, `${installed.replace(/\/+$/, '')}/Contents/PlugIns/`);

/** PIDs of the app itself, launched from `installed/Contents/MacOS/`. */
export const findAppPids = (psOutput: string, installed: string): number[] =>
  findPidsUnder(psOutput, `${installed.replace(/\/+$/, '')}/Contents/MacOS/`);

/**
 * Quits the installed app if it is running, and says whether it was. Closing its window only
 * hides it in the menu bar, so an update would otherwise always ask to quit it first.
 * SIGTERM takes the app's normal exit: its server stops and the widgets are told to reload.
 */
export const stopRunningApp = (installed: string): boolean => {
  const pids = appPids(installed);
  if (pids.length === 0) return false;
  // shortcut: a request that starts between this check and the exit is cancelled; it is milliseconds.
  requireIdle(installed);
  console.log('Agents Office を終了します。配置のあとで起動し直します。');
  for (const pid of pids) {
    try {
      process.kill(pid, 'SIGTERM');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error;
    }
  }
  // Its normal exit takes about two seconds; replaceApp refuses to swap if it is still running.
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline && appPids(installed).length > 0) Bun.sleepSync(200);
  return true;
};

/**
 * Runs `install` with the app stopped, and starts the app again afterwards if it was quit,
 * even when the install fails (then the old app, which stays in place, starts).
 */
export const installWhileStopped = <T>(installed: string, install: () => T): T => {
  let quit = false;
  try {
    quit = stopRunningApp(installed);
    return install();
  } finally {
    if (quit) {
      try {
        run(['open', installed]);
      } catch (error) {
        // Reported, not thrown, so it does not hide why the install failed.
        const reason = error instanceof Error ? error.message : String(error);
        console.warn(`Agents Office を起動し直せませんでした（${reason}）。手で起動してください。`);
      }
    }
  }
};

/**
 * Stops lingering app-extension processes (such as WidgetKit's AgentsOfficeWidget) after replacing
 * the app bundle. Without this, macOS chronod can keep talking to a suspended pre-update process,
 * whose older CFBundleVersion causes timeline reloads to fail with a bundle version mismatch.
 */
const stopPluginProcesses = (installed: string): void => {
  if (process.platform !== 'darwin') return;
  try {
    for (const pid of findPluginPids(read(['ps', '-axo', 'pid=,command=']), installed)) {
      try {
        process.kill(pid, 'SIGTERM');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') {
          const reason = error instanceof Error ? error.message : String(error);
          console.warn(`古い拡張プロセス（PID ${pid}）を終了できませんでした（${reason}）`);
        }
      }
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(`古い拡張プロセスの確認に失敗しました（${reason}）`);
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
    let previousLocation: string;
    try {
      renameSync(staged, previous);
      previousLocation = previous;
    } catch (error) {
      // The Trash may be on another volume (EXDEV) or not writable; the old app is not deleted
      // for that, it stays where it is and the caller reports where.
      keepStaging = true;
      const reason = error instanceof Error ? error.message : String(error);
      console.warn(
        `以前のアプリをゴミ箱へ移せなかったため、残しておきます（${reason}）: ${staged}`,
      );
      previousLocation = staged;
    }
    stopPluginProcesses(installed);
    return previousLocation;
  } finally {
    // Only the staging folder this run created, and never while it holds the old app.
    if (!keepStaging) rmSync(staging, { recursive: true, force: true });
  }
};
