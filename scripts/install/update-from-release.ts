/**
 * Replaces ~/Applications/Agents Office.app with the app from a GitHub Release, which CI signed.
 * No keychain key is used, so it runs without anyone at the Mac.
 *
 *   bun run update:mac           the latest release
 *   bun run update:mac v0.2.2    a given release
 *
 * The release is installed only if it carries the same certificate as the installed app and the
 * app's identifier, so macOS keeps the permissions granted to the app. Set AGENTS_OFFICE_CERT_SHA1
 * to the certificate's SHA-1 when no certificate-signed app is installed yet.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { identifier } from '../../src-tauri/tauri.conf.json';
import { APP, appDatabase, ARCHIVE, REPOSITORY, run } from './app-bundle.ts';
import { installWhileStopped, replaceApp, requireIdle } from './replace-app.ts';

const installed = join(homedir(), 'Applications', APP);

/** SHA-1 of the certificate that signed `app`, or null if it is ad-hoc signed. */
const leafCertificate = (app: string, folder: string): string | null => {
  const prefix = join(folder, 'certificate');
  run(['codesign', '-d', `--extract-certificates=${prefix}`, app]);
  const leaf = `${prefix}0`;
  if (!existsSync(leaf)) return null;
  return new Bun.CryptoHasher('sha1').update(readFileSync(leaf)).digest('hex');
};

const main = () => {
  requireIdle(installed, appDatabase);
  const work = mkdtempSync(join(tmpdir(), 'agents-office-update-'));
  try {
    const certificate =
      process.env.AGENTS_OFFICE_CERT_SHA1?.toLowerCase() ||
      (existsSync(installed) ? leafCertificate(installed, work) : null);
    if (certificate && !/^[0-9a-f]{40}$/.test(certificate)) {
      throw new Error(`AGENTS_OFFICE_CERT_SHA1 が SHA-1 の形ではありません: ${certificate}`);
    }
    if (!certificate) {
      throw new Error(
        '照合する証明書がありません。今のアプリが証明書で署名されていないか、配置されていません。AGENTS_OFFICE_CERT_SHA1 で指定してください。',
      );
    }
    const requirement = `identifier "${identifier}" and certificate leaf = H"${certificate}"`;
    const check = (app: string) =>
      run(['codesign', '--verify', '--deep', '--strict', `-R=${requirement}`, app]);

    const tag = process.argv[2];
    run([
      'gh',
      'release',
      'download',
      ...(tag ? [tag] : []),
      '--repo',
      REPOSITORY,
      '--pattern',
      ARCHIVE,
      '--dir',
      work,
    ]);
    run(['tar', '-xzf', join(work, ARCHIVE), '-C', work]);
    const downloaded = join(work, APP);
    console.log('署名を確認します（証明書とアプリID）。');
    check(downloaded);

    const previous = installWhileStopped(installed, appDatabase, () =>
      replaceApp(downloaded, installed, check),
    );
    console.log(`配置しました: ${installed}`);
    if (previous) console.log(`以前のアプリ: ${previous}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
};

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
