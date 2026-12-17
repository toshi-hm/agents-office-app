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
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  APP,
  appDatabase,
  built,
  findIdentity,
  run,
  signApp,
  targetDirectory,
} from './app-bundle.ts';
import { installWhileStopped, replaceApp, requireIdle } from './replace-app.ts';

const installed = join(homedir(), 'Applications', APP);

const replaceInstalled = () => {
  const previous = installWhileStopped(installed, appDatabase, () =>
    replaceApp(built, installed, (app) => run(['codesign', '--verify', '--deep', '--strict', app])),
  );
  console.log(`配置しました: ${installed}`);
  if (previous) console.log(`以前のアプリ: ${previous}`);
};

/** Widgets are part of the app on this Mac; leaving them out must be asked for. */
const withWidgets = !process.argv.includes('--no-widgets');

const main = () => {
  // Checked before the build too, so nobody waits for it only to be told to wait for the work.
  requireIdle(installed, appDatabase);
  const identity = process.argv.includes('--adhoc') ? '-' : findIdentity();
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
