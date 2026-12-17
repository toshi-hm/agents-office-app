import { Database } from 'bun:sqlite';
import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { constants } from 'node:os';
import {
  countActiveWork,
  errnoName,
  findAppPids,
  findOpenDatabase,
  findPluginPids,
  replaceApp,
  rethrowAfterUndo,
} from './replace-app.ts';

const fakeApp = (path: string, marker: string) => {
  mkdirSync(join(path, 'Contents'), { recursive: true });
  writeFileSync(join(path, 'Contents/marker'), marker);
};
const markerOf = (path: string) => readFileSync(join(path, 'Contents/marker'), 'utf8');

const setup = () => {
  const root = mkdtempSync(join(tmpdir(), 'replace-app-'));
  const installed = join(root, 'Applications/Test.app');
  const source = join(root, 'new/Test.app');
  const trash = join(root, 'Trash');
  mkdirSync(trash);
  fakeApp(installed, 'old');
  fakeApp(source, 'new');
  return { installed, source, trash };
};

describe('rollback of a failed install (#77)', () => {
  test('rethrows the first failure after undoing', () => {
    const undone: string[] = [];
    const first = new Error('bad after move');
    expect(() => rethrowAfterUndo(first, () => undone.push('undo'), '元に戻す処理')).toThrow(first);
    expect(undone).toEqual(['undo']);
  });

  test('keeps the first failure as message and cause when undoing fails too', () => {
    const first = new Error('bad after move');
    let thrown: unknown;
    try {
      rethrowAfterUndo(
        first,
        () => {
          throw new Error('swap failed');
        },
        '元のアプリへの入れ替え',
      );
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(Error);
    const { message, cause } = thrown as Error;
    expect(message).toStartWith('bad after move');
    expect(message).toContain('元のアプリへの入れ替えにも失敗しました: swap failed');
    expect(cause).toBe(first);
  });

  test('names errno values so a non-APFS volume can be told apart', () => {
    expect(errnoName(constants.errno.ENOENT)).toBe('ENOENT');
    expect(errnoName(-12345)).toBe('-12345');
  });
});

describe('findPluginPids', () => {
  test('matches extension processes under installed/Contents/PlugIns/ only', () => {
    const installed = '/Users/someone/Applications/Agents Office.app';
    const psOutput = [
      '  123 /Users/someone/Applications/Agents Office.app/Contents/MacOS/agents-office-app',
      '34564 /Users/someone/Applications/Agents Office.app/Contents/PlugIns/AgentsOfficeWidget.appex/Contents/MacOS/AgentsOfficeWidget -BSServiceDomains {}',
      '  456 grep /Users/someone/Applications/Agents Office.app/Contents/PlugIns/AgentsOfficeWidget.appex',
      '  789 /Applications/Other.app/Contents/PlugIns/OtherWidget.appex/Contents/MacOS/OtherWidget',
      ` ${process.pid} /Users/someone/Applications/Agents Office.app/Contents/PlugIns/Self.appex/Contents/MacOS/Self`,
    ].join('\n');

    expect(findPluginPids(psOutput, installed)).toEqual([34564]);
    expect(findPluginPids(psOutput, `${installed}/`)).toEqual([34564]);
  });
});

describe('findAppPids', () => {
  test('matches the app under installed/Contents/MacOS/, not its server or widgets', () => {
    const installed = '/Users/someone/Applications/Agents Office.app';
    const psOutput = [
      '  123 /Users/someone/Applications/Agents Office.app/Contents/MacOS/agents-office-app --launched-at-login',
      '  124 /Users/someone/Applications/Agents Office.app/Contents/Resources/_up_/node_modules/bun run index.js',
      '34564 /Users/someone/Applications/Agents Office.app/Contents/PlugIns/AgentsOfficeWidget.appex/Contents/MacOS/AgentsOfficeWidget',
      '  200 /Users/someone/work/agents-office-app/src-tauri/target/release/bundle/macos/Agents Office.app/Contents/MacOS/agents-office-app',
    ].join('\n');

    expect(findAppPids(psOutput, installed)).toEqual([123]);
  });
});

// ditto and codesign exist only on macOS; the macOS build job runs these.
describe.skipIf(process.platform !== 'darwin')('replaceApp', () => {
  test('installs the new app and moves the old one to the trash', () => {
    const { installed, source, trash } = setup();
    const previous = replaceApp(source, installed, () => {}, trash);
    expect(markerOf(installed)).toBe('new');
    expect(markerOf(previous!)).toBe('old');
  });

  test('installs into an empty folder', () => {
    const { installed, source, trash } = setup();
    rmSync(installed, { recursive: true });
    expect(replaceApp(source, installed, () => {}, trash)).toBeNull();
    expect(markerOf(installed)).toBe('new');
  });

  test('leaves the old app in place when the new one fails its check before the swap', () => {
    const { installed, source, trash } = setup();
    expect(() =>
      replaceApp(
        source,
        installed,
        () => {
          throw new Error('bad signature');
        },
        trash,
      ),
    ).toThrow('bad signature');
    expect(markerOf(installed)).toBe('old');
  });

  test('puts the old app back when the installed copy fails its check', () => {
    const { installed, source, trash } = setup();
    expect(() =>
      replaceApp(
        source,
        installed,
        (app) => {
          if (app === installed) throw new Error('bad after move');
        },
        trash,
      ),
    ).toThrow('bad after move');
    expect(markerOf(installed)).toBe('old');
  });

  test('keeps the old app instead of deleting it when it cannot go to the trash', () => {
    const { installed, source, trash } = setup();
    const previous = replaceApp(source, installed, () => {}, join(trash, 'missing'));
    expect(markerOf(installed)).toBe('new');
    expect(markerOf(previous!)).toBe('old');
  });
});

describe('countActiveWork', () => {
  test('counts executions that are still working, and 0 without a database', () => {
    const dir = mkdtempSync(join(tmpdir(), 'active-work-'));
    const dbPath = join(dir, 'office.sqlite');
    expect(countActiveWork(dbPath)).toBe(0);
    const db = new Database(dbPath);
    db.run('CREATE TABLE executions (id TEXT, status TEXT)');
    for (const status of ['active', 'waiting_approval', 'succeeded', 'cancelled']) {
      db.run('INSERT INTO executions VALUES (?, ?)', [status, status]);
    }
    db.close();
    expect(countActiveWork(dbPath)).toBe(2);
  });
});

describe('findOpenDatabase', () => {
  test('picks office.sqlite, not its -wal or -shm, from lsof -Fn output', () => {
    const lsof = [
      'p124',
      'n/data/office.sqlite-shm',
      'n/data/office.sqlite',
      'n/data/office.sqlite-wal',
    ];
    expect(findOpenDatabase(lsof.join('\n'))).toBe('/data/office.sqlite');
    expect(findOpenDatabase('p124\nn/dev/null')).toBeNull();
  });
});
