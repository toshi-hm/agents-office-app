/**
 * Builds the app, signs it with this Mac's certificate and installs it into ~/Applications.
 *
 *   bun run install:mac                 build, sign, install
 *   bun run install:mac --no-widgets    without the macOS widgets (they are included by default)
 *   bun run install:mac --skip-build    sign and install the last build
 *   bun run install:mac --adhoc         without a certificate (macOS permissions may reset)
 *
 * A stable signature lets macOS keep the permissions granted to the app across rebuilds.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { CERTIFICATE_NAME, pickIdentity } from './signing.ts';

const APP = 'Agents Office.app';
const root = resolve(import.meta.dir, '../..');
// The build is told to write here, whatever this Mac's Cargo settings say.
const targetDirectory = join(root, 'src-tauri/target');
const built = join(targetDirectory, 'release/bundle/macos', APP);
const applications = join(homedir(), 'Applications');
const installed = join(applications, APP);

const run = (command: string[], env: Record<string, string> = {}) => {
  const { exitCode } = Bun.spawnSync(command, {
    cwd: root,
    env: { ...process.env, ...env },
    stdio: ['inherit', 'inherit', 'inherit'],
  });
  if (exitCode !== 0) throw new Error(`${command[0]} が失敗しました（終了コード ${exitCode}）`);
};
const read = (command: string[]): string => Bun.spawnSync(command).stdout.toString();

const requireStopped = () => {
  if (read(['ps', '-axo', 'command']).includes(`${installed}/Contents/MacOS/`)) {
    throw new Error('Agents Office が起動中です。終了してから実行してください。');
  }
};

/**
 * Signs nested code first and the app last, keeping each part's entitlements.
 * `codesign --deep` would re-sign the widget extension without its sandbox entitlements,
 * and macOS does not load an extension that is not sandboxed.
 *
 * Only the app is signed with the certificate. The keychain asks once per signature made with the
 * key, and macOS ties the app's permissions to the app's own signature, not to its nested code.
 * The app's signature still seals the nested code, so changing it breaks the app's signature.
 */
const signApp = (identity: string) => {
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

const findIdentity = (): string => {
  if (process.argv.includes('--adhoc')) return '-';
  const identity =
    process.env.AGENTS_OFFICE_SIGN_IDENTITY ||
    pickIdentity(read(['security', 'find-identity', '-p', 'codesigning']), CERTIFICATE_NAME);
  if (!identity) {
    throw new Error(
      `証明書「${CERTIFICATE_NAME}」がありません。作成するか、--adhoc を指定してください。`,
    );
  }
  return identity;
};

/**
 * The new app is copied and verified in a staging folder first, so a failure never leaves a broken
 * app where Finder would show it.
 */
const replaceInstalled = () => {
  mkdirSync(applications, { recursive: true });
  const staging = mkdtempSync(join(applications, '.agents-office-install-'));
  try {
    const staged = join(staging, APP);
    run(['ditto', built, staged]);
    run(['codesign', '--verify', '--deep', '--strict', staged]);

    requireStopped();
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    const previous = join(homedir(), '.Trash', `Agents Office (replaced ${stamp}).app`);
    const replaced = existsSync(installed);
    if (replaced) renameSync(installed, previous);
    try {
      renameSync(staged, installed);
    } catch (error) {
      if (replaced) renameSync(previous, installed);
      throw error;
    }
    console.log(`配置しました: ${installed}`);
    if (replaced) console.log(`以前のアプリ: ${previous}`);
  } finally {
    // Only the staging folder this run created.
    rmSync(staging, { recursive: true, force: true });
  }
};

/** Widgets are part of the app on this Mac; leaving them out must be asked for. */
const withWidgets = !process.argv.includes('--no-widgets');

const main = () => {
  // Checked before the build, so nobody waits for it only to be told to quit the app.
  requireStopped();
  const identity = findIdentity();
  if (!process.argv.includes('--skip-build')) {
    const build = withWidgets
      ? ['bun', 'run', 'tauri:build:widgets']
      : ['bun', 'run', 'tauri:build', '--bundles', 'app'];
    run(build, { CARGO_TARGET_DIR: targetDirectory });
  }
  if (!existsSync(built)) throw new Error(`ビルドがありません: ${built}`);
  // Installing a build without them would silently remove the widgets from this Mac.
  if (withWidgets && !existsSync(join(built, 'Contents/PlugIns/AgentsOfficeWidget.appex'))) {
    throw new Error(
      'このビルドにはウィジェットが入っていません。--skip-build を外すか、--no-widgets を指定してください。',
    );
  }

  console.log('署名します。キーチェーンの確認が出たら「許可」を選んでください。');
  signApp(identity);

  replaceInstalled();
};

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
