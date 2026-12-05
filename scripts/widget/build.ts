import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import config from '../../src-tauri/tauri.conf.json';

const widget = fileURLToPath(new URL('../../widget/', import.meta.url));
const output = join(widget, 'build');
mkdirSync(output, { recursive: true });

const run = (command: string[], env?: NodeJS.ProcessEnv): void => {
  const result = Bun.spawnSync(command, {
    cwd: widget,
    env,
    stdout: 'inherit',
    stderr: 'inherit',
  });
  if (result.exitCode !== 0) throw new Error(`${command[0]} failed (${result.exitCode})`);
};

const xcodegen = Bun.which('xcodegen');
run([
  ...(xcodegen ? [xcodegen] : ['nix', 'run', 'nixpkgs#xcodegen', '--']),
  'generate',
  '--spec',
  'project.yml',
  '--project',
  widget,
]);

// Xcode supplies its own SDK, compilers and search paths.
const xcodeEnv = {
  PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
  HOME: process.env.HOME,
  TMPDIR: process.env.TMPDIR,
  DEVELOPER_DIR: process.env.DEVELOPER_DIR || '/Applications/Xcode.app/Contents/Developer',
};
run(
  [
    '/usr/bin/xcodebuild',
    '-project',
    join(widget, 'AgentsOfficeWidget.xcodeproj'),
    '-scheme',
    'WidgetProducts',
    '-configuration',
    'Release',
    '-derivedDataPath',
    join(output, 'DerivedData'),
    '-destination',
    'generic/platform=macOS',
    'CODE_SIGNING_ALLOWED=NO',
    // Only this Mac's architecture, like the Tauri app itself. Each extra slice would be signed
    // separately by install:mac and ask for keychain access once more.
    `ARCHS=${process.arch === 'arm64' ? 'arm64' : 'x86_64'}`,
    'ONLY_ACTIVE_ARCH=YES',
    `MARKETING_VERSION=${config.version}`,
    `CURRENT_PROJECT_VERSION=${config.version}`,
    'build',
  ],
  xcodeEnv,
);

const products = join(output, 'DerivedData/Build/Products/Release');
const appex = join(output, 'AgentsOfficeWidget.appex');
rmSync(appex, { recursive: true, force: true });
run(['/usr/bin/ditto', join(products, 'AgentsOfficeWidget.appex'), appex]);
run([
  '/usr/bin/codesign',
  '--force',
  '--sign',
  '-',
  '--entitlements',
  join(widget, 'Extension/Widget.entitlements'),
  appex,
]);
copyFileSync(
  join(products, 'libAgentsOfficeWidgetReload.dylib'),
  join(output, 'libAgentsOfficeWidgetReload.dylib'),
);
