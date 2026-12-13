/**
 * Registers the signing secrets of the GitHub Environment `release`. The owner runs it on this Mac:
 *
 *   bun run release:secrets ~/Desktop/agents-office-signing.p12
 *
 * gh asks for the .p12 password. The updater key is read from this Mac's keychain (macOS asks
 * once). Values go straight from here to GitHub and are never printed.
 */
import { readFileSync } from 'node:fs';
import { REPOSITORY } from '../install/app-bundle.ts';

const UPDATER_KEY = 'Agents Office Updater Key';

const setSecret = (name: string, value: Buffer | 'inherit') => {
  const { exitCode } = Bun.spawnSync(
    ['gh', 'secret', 'set', name, '--env', 'release', '--repo', REPOSITORY],
    { stdin: value, stdout: 'inherit', stderr: 'inherit' },
  );
  if (exitCode !== 0) throw new Error(`${name} を登録できませんでした。`);
  console.log(`登録しました: ${name}`);
};

const main = () => {
  const p12 = process.argv[2];
  if (!p12) throw new Error('使い方: bun run release:secrets <書き出した .p12 のパス>');
  setSecret('MACOS_CERTIFICATE_P12', Buffer.from(readFileSync(p12).toString('base64')));
  console.log('.p12 を書き出したときのパスワードを入力してください。');
  setSecret('MACOS_CERTIFICATE_PASSWORD', 'inherit');
  const key = Bun.spawnSync(['security', 'find-generic-password', '-s', UPDATER_KEY, '-w']);
  if (key.exitCode !== 0) throw new Error(`キーチェーンから「${UPDATER_KEY}」を読み出せません。`);
  setSecret('TAURI_SIGNING_PRIVATE_KEY', Buffer.from(key.stdout.toString().trim()));
};

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
