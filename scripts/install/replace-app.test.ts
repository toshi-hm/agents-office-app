import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
});
