/** The built app: where it is, and how it is signed. Shared by local installs and releases. */
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { identifier } from '../../src-tauri/tauri.conf.json';
import { CERTIFICATE_NAME, pickIdentity } from './signing.ts';

export const APP = 'Agents Office.app';
export const REPOSITORY = 'toshi-hm/agents-office-app';
/** The release asset that holds the signed app. */
export const ARCHIVE = 'Agents-Office-macos-arm64.app.tar.gz';
const root = resolve(import.meta.dir, '../..');
// The build is told to write here, whatever this Mac's Cargo settings say.
export const targetDirectory = join(root, 'src-tauri/target');
export const built = join(targetDirectory, 'release/bundle/macos', APP);
/** The installed app's database, where the app keeps it (Tauri's app data folder). */
export const appDatabase = join(
  process.env.AGENTS_OFFICE_DATA_DIR || join(homedir(), 'Library/Application Support', identifier),
  'office.sqlite',
);

export const run = (command: string[], env: Record<string, string> = {}) => {
  const { exitCode } = Bun.spawnSync(command, {
    cwd: root,
    env: { ...process.env, ...env },
    stdio: ['inherit', 'inherit', 'inherit'],
  });
  if (exitCode !== 0) throw new Error(`${command[0]} が失敗しました（終了コード ${exitCode}）`);
};
export const read = (command: string[]): string =>
  Bun.spawnSync(command, { cwd: root }).stdout.toString();

/**
 * Signs nested code first and the app last, keeping each part's entitlements.
 * `codesign --deep` would re-sign the widget extension without its sandbox entitlements,
 * and macOS does not load an extension that is not sandboxed.
 *
 * Only the app is signed with the certificate. The keychain asks once per signature made with the
 * key, and macOS ties the app's permissions to the app's own signature, not to its nested code.
 * The app's signature still seals the nested code, so changing it breaks the app's signature.
 */
export const signApp = (identity: string) => {
  const contents = join(built, 'Contents');
  const nested = (folder: string, extension: string) => {
    const path = join(contents, folder);
    return existsSync(path)
      ? readdirSync(path)
          .filter((name) => name.endsWith(extension))
          .map((name) => join(path, name))
      : [];
  };
  const parts = [...nested('Frameworks', '.dylib'), ...nested('PlugIns', '.appex')];
  if (parts.length > 0) {
    run(['codesign', '--force', '--sign', '-', '--preserve-metadata=entitlements', ...parts]);
  }
  run(['codesign', '--force', '--sign', identity, '--preserve-metadata=entitlements', built]);
  run(['codesign', '--verify', '--deep', '--strict', built]);
};

export const findIdentity = (): string => {
  const identity =
    process.env.AGENTS_OFFICE_SIGN_IDENTITY ||
    pickIdentity(read(['security', 'find-identity', '-p', 'codesigning']), CERTIFICATE_NAME);
  if (!identity) throw new Error(`証明書「${CERTIFICATE_NAME}」がありません。作成してください。`);
  return identity;
};
