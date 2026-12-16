import { describe, expect, spyOn, test } from 'bun:test';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { replaceApp } from './replace-app.ts';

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

  test('keeps the check error as the cause when putting the old app back fails', () => {
    const { installed, source, trash } = setup();
    const aside = join(trash, 'aside.app');
    let thrown: unknown;
    try {
      replaceApp(
        source,
        installed,
        (app) => {
          if (app !== installed) return;
          // Move the old app out of the staging folder so the swap back fails with ENOENT.
          const folder = dirname(installed);
          const staging = readdirSync(folder).find((name) => name.startsWith('.agents-office-'));
          renameSync(join(folder, staging!, 'Test.app'), aside);
          throw new Error('bad after move');
        },
        trash,
      );
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(Error);
    expect((thrown as Error).message).toContain('ENOENT');
    expect((thrown as Error).message).toContain('bad after move');
    expect(((thrown as Error).cause as Error).message).toBe('bad after move');
    expect(markerOf(aside)).toBe('old');
  });

  test('leaves the old app in the staging folder when it cannot go to the trash', () => {
    const { installed, source, trash } = setup();
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const previous = replaceApp(source, installed, () => {}, join(trash, 'missing'));
      expect(markerOf(installed)).toBe('new');
      expect(markerOf(previous!)).toBe('old');
      expect(warn.mock.calls.flat().join('\n')).toContain(previous!);
    } finally {
      warn.mockRestore();
    }
  });
});
