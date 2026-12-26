/**
 * Publishes the version in package.json as a GitHub Release, which installed apps then offer as
 * an update. Run on a clean, up-to-date main:
 *
 *   bun run release         build and sign on this Mac (the keychain asks twice)
 *   release.ts --ci         in the Build macOS App workflow, after the owner approves
 *
 * Either way the app must carry the same certificate as before, or macOS drops the permissions
 * granted to it when it is updated. In CI the workflow has built the app and loaded the
 * certificate into a temporary keychain; the updater key comes from TAURI_SIGNING_PRIVATE_KEY.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { plugins } from '../../src-tauri/tauri.conf.json';
import { version } from '../../package.json';
import {
  APP,
  ARCHIVE,
  REPOSITORY,
  built,
  findIdentity,
  read,
  run,
  signApp,
  targetDirectory,
} from '../install/app-bundle.ts';

/** The private half of `plugins.updater.pubkey` in tauri.conf.json, in this Mac's keychain. */
const UPDATER_KEY = 'Agents Office Updater Key';
const ci = process.argv.includes('--ci');

/** Names the key pair of a minisign public key or signature, as Tauri encodes them. */
const keyId = (encoded: string): string =>
  Buffer.from(Buffer.from(encoded, 'base64').toString().split('\n')[1]!, 'base64').toString(
    'hex',
    2,
    10,
  );

/** The workflow has checked that the tag is this version on main, and built the app. */
const prepareInCi = (tag: string) => {
  if (process.env.GITHUB_REF_NAME !== tag) {
    throw new Error(`タグ ${process.env.GITHUB_REF_NAME} が package.json の ${tag} と違います。`);
  }
  if (!existsSync(built)) throw new Error(`ビルドがありません: ${built}`);
  tagMustBeBuild(tag);
};

/** The tag must still name the commit that was built and approved, not one it was moved to. */
const tagMustBeBuild = (tag: string) => {
  const tagged = read(['gh', 'api', `repos/${REPOSITORY}/commits/${tag}`, '--jq', '.sha']).trim();
  if (tagged !== process.env.GITHUB_SHA) {
    throw new Error(`タグ ${tag} がビルドしたコミットを指していません（${tagged}）。`);
  }
};

const prepareOnThisMac = (tag: string): string => {
  run(['git', 'fetch', 'origin', 'main']);
  const commit = read(['git', 'rev-parse', 'HEAD']).trim();
  if (read(['git', 'status', '--porcelain']) !== '') throw new Error('変更が残っています。');
  if (commit !== read(['git', 'rev-parse', 'origin/main']).trim()) {
    throw new Error('main の最新コミットで実行してください。');
  }
  if (read(['git', 'ls-remote', '--tags', 'origin', tag]) !== '') {
    throw new Error(`${tag} は使用済みです。package.json の version を上げてください。`);
  }
  return commit;
};

const main = () => {
  const tag = `v${version}`;
  // In CI the tag was pushed first and started the workflow; here the release creates it.
  let target = ['--verify-tag'];
  if (ci) prepareInCi(tag);
  else target = ['--target', prepareOnThisMac(tag)];
  const identity = findIdentity();
  if (!ci) {
    run(['bun', 'install', '--frozen-lockfile']);
    run(['bun', 'run', 'tauri:build:widgets'], { CARGO_TARGET_DIR: targetDirectory });
    console.log('署名します。キーチェーンの確認が出たら「許可」を選んでください（2回）。');
  }
  signApp(identity);

  const output = join(targetDirectory, 'release/bundle/release');
  rmSync(output, { recursive: true, force: true });
  mkdirSync(output, { recursive: true });
  const archive = join(output, ARCHIVE);
  // COPYFILE_DISABLE keeps macOS metadata files out, which would break the app's signature.
  run(['tar', '-czf', archive, '-C', dirname(built), APP], { COPYFILE_DISABLE: '1' });
  const key = ci
    ? (process.env.TAURI_SIGNING_PRIVATE_KEY ?? '').trim()
    : read(['security', 'find-generic-password', '-s', UPDATER_KEY, '-w']).trim();
  if (!key) throw new Error(`更新用の署名鍵「${UPDATER_KEY}」を読み出せません。`);
  run(['bunx', '--bun', 'tauri', 'signer', 'sign', '--app-version', version, archive], {
    TAURI_SIGNING_PRIVATE_KEY: key,
    TAURI_SIGNING_PRIVATE_KEY_PASSWORD: '',
  });

  const signature = readFileSync(`${archive}.sig`, 'utf8');
  if (keyId(signature) !== keyId(plugins.updater.pubkey)) {
    throw new Error(
      '署名鍵がアプリの公開鍵と合いません。公開すると更新できなくなるため中止しました。',
    );
  }

  const manifest = join(output, 'latest.json');
  writeFileSync(
    manifest,
    JSON.stringify({
      version,
      pub_date: new Date().toISOString(),
      platforms: {
        'darwin-aarch64': {
          url: `https://github.com/${REPOSITORY}/releases/download/${tag}/${ARCHIVE}`,
          signature,
        },
      },
    }),
  );
  if (ci) {
    tagMustBeBuild(tag);
    // A draft is what an interrupted upload leaves; it was never published. The tag is kept.
    const view = ['gh', 'release', 'view', tag, '--repo', REPOSITORY, '--json', 'isDraft'];
    const draft = read([...view, '--jq', '.isDraft']).trim();
    if (draft === 'false') throw new Error(`${tag} は公開済みです。`);
    if (draft === 'true') run(['gh', 'release', 'delete', tag, '--repo', REPOSITORY, '--yes']);
  }
  const release = ['gh', 'release', 'create', tag, archive, manifest, '--repo', REPOSITORY];
  run([...release, ...target, '--title', tag, '--generate-notes']);
};

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
