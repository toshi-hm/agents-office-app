/**
 * Publishes the version in package.json as a GitHub Release, which installed apps then offer as
 * an update. Run on a clean, up-to-date main:
 *
 *   bun run release
 *
 * It runs on this Mac, not in CI: the app must carry the same certificate as before, or macOS
 * drops the permissions granted to it when it is updated.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { version } from '../../package.json';
import {
  APP,
  built,
  findIdentity,
  read,
  run,
  signApp,
  targetDirectory,
} from '../install/app-bundle.ts';

const REPOSITORY = 'toshi-hm/agents-office-app';
/** The private half of `plugins.updater.pubkey` in tauri.conf.json, in this Mac's keychain. */
const UPDATER_KEY = 'Agents Office Updater Key';
const ARCHIVE = 'Agents-Office-macos-arm64.app.tar.gz';

const main = () => {
  const tag = `v${version}`;
  run(['git', 'fetch', 'origin', 'main']);
  const commit = read(['git', 'rev-parse', 'HEAD']).trim();
  if (read(['git', 'status', '--porcelain']) !== '') throw new Error('変更が残っています。');
  if (commit !== read(['git', 'rev-parse', 'origin/main']).trim()) {
    throw new Error('main の最新コミットで実行してください。');
  }
  if (read(['gh', 'release', 'view', tag, '--repo', REPOSITORY]) !== '') {
    throw new Error(`${tag} は公開済みです。package.json の version を上げてください。`);
  }
  const identity = findIdentity();

  run(['bun', 'install', '--frozen-lockfile']);
  run(['bun', 'run', 'tauri:build:widgets'], { CARGO_TARGET_DIR: targetDirectory });
  console.log('署名します。キーチェーンの確認が出たら「許可」を選んでください（2回）。');
  signApp(identity);

  const output = join(targetDirectory, 'release/bundle/release');
  rmSync(output, { recursive: true, force: true });
  mkdirSync(output, { recursive: true });
  const archive = join(output, ARCHIVE);
  // COPYFILE_DISABLE keeps macOS metadata files out, which would break the app's signature.
  run(['tar', '-czf', archive, '-C', dirname(built), APP], { COPYFILE_DISABLE: '1' });
  const key = read(['security', 'find-generic-password', '-s', UPDATER_KEY, '-w']).trim();
  if (!key) throw new Error(`キーチェーンから「${UPDATER_KEY}」を読み出せません。`);
  run(['bunx', 'tauri', 'signer', 'sign', '--app-version', version, archive], {
    TAURI_SIGNING_PRIVATE_KEY: key,
    TAURI_SIGNING_PRIVATE_KEY_PASSWORD: '',
  });

  const manifest = join(output, 'latest.json');
  writeFileSync(
    manifest,
    JSON.stringify({
      version,
      pub_date: new Date().toISOString(),
      platforms: {
        'darwin-aarch64': {
          url: `https://github.com/${REPOSITORY}/releases/download/${tag}/${ARCHIVE}`,
          signature: readFileSync(`${archive}.sig`, 'utf8'),
        },
      },
    }),
  );
  const release = ['gh', 'release', 'create', tag, archive, manifest, '--repo', REPOSITORY];
  run([...release, '--target', commit, '--title', tag, '--generate-notes']);
};

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
