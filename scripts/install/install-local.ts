/**
 * Builds the app, signs it with this Mac's certificate and installs it into ~/Applications.
 *
 *   bun run install:mac                 build, sign, install
 *   bun run install:mac --skip-build    sign and install the last build
 *   bun run install:mac --adhoc         without a certificate (macOS permissions may reset)
 *
 * A stable signature lets macOS keep the permissions granted to the app across rebuilds.
 */
import { existsSync, mkdirSync, renameSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { CERTIFICATE_NAME, pickIdentity } from './signing.ts';

const APP = 'Agents Office.app';
const root = resolve(import.meta.dir, '../..');
const built = join(root, 'src-tauri/target/release/bundle/macos', APP);
const installed = join(homedir(), 'Applications', APP);

const run = (command: string[]) => {
  const { exitCode } = Bun.spawnSync(command, { cwd: root, stdio: ['inherit', 'inherit', 'inherit'] });
  if (exitCode !== 0) throw new Error(`${command[0]} が失敗しました（終了コード ${exitCode}）`);
};
const read = (command: string[]): string => Bun.spawnSync(command).stdout.toString();

const requireStopped = () => {
  if (read(['ps', '-axo', 'command']).includes(`${installed}/Contents/MacOS/`)) {
    throw new Error('Agents Office が起動中です。終了してから実行してください。');
  }
};

const findIdentity = (): string => {
  if (process.argv.includes('--adhoc')) return '-';
  const identity = process.env.AGENTS_OFFICE_SIGN_IDENTITY ||
    pickIdentity(read(['security', 'find-identity', '-p', 'codesigning']), CERTIFICATE_NAME);
  if (!identity) {
    throw new Error(`証明書「${CERTIFICATE_NAME}」がありません。作成するか、--adhoc を指定してください。`);
  }
  return identity;
};

const main = () => {
  // Checked before the build, so nobody waits for it only to be told to quit the app.
  requireStopped();
  const identity = findIdentity();
  if (!process.argv.includes('--skip-build')) run(['bun', 'run', 'tauri:build', '--bundles', 'app']);
  if (!existsSync(built)) throw new Error(`ビルドがありません: ${built}`);

  console.log('署名します。キーチェーンの確認が出たら「許可」を選んでください。');
  run(['codesign', '--force', '--deep', '--sign', identity, built]);
  run(['codesign', '--verify', '--deep', '--strict', built]);

  requireStopped();
  mkdirSync(join(homedir(), 'Applications'), { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const previous = join(homedir(), '.Trash', `Agents Office (replaced ${stamp}).app`);
  const replaced = existsSync(installed);
  if (replaced) renameSync(installed, previous);
  try {
    run(['ditto', built, installed]);
    run(['codesign', '--verify', '--deep', '--strict', installed]);
  } catch (error) {
    // Put the working app back rather than leaving a partial one.
    if (replaced) {
      if (existsSync(installed)) renameSync(installed, `${previous.slice(0, -4)} (incomplete).app`);
      renameSync(previous, installed);
    }
    throw error;
  }
  console.log(`配置しました: ${installed}`);
  if (replaced) console.log(`以前のアプリ: ${previous}`);
};

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
