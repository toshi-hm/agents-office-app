import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const app = resolve(
  process.argv[2] ?? join(root, 'src-tauri/target/release/bundle/macos/Agents Office.app'),
);
const contents = join(app, 'Contents');
const plugins = join(contents, 'PlugIns');
const executables = join(contents, 'MacOS');
const frameworks = join(contents, 'Frameworks');
const output = join(root, 'widget/build');
const sourceAppex = join(output, 'AgentsOfficeWidget.appex');
const libraryName = 'libAgentsOfficeWidgetReload.dylib';
const sourceLibrary = join(output, libraryName);
const appex = join(plugins, 'AgentsOfficeWidget.appex');
const library = join(frameworks, libraryName);

if (!existsSync(join(contents, 'Info.plist')) || !existsSync(executables)) {
  throw new Error(`Application bundle is missing or incomplete: ${app}`);
}
if (!existsSync(sourceAppex) || !existsSync(sourceLibrary)) {
  throw new Error('Widget products are missing. Run bun run build:widget first.');
}

const run = (...command: string[]): void => {
  const result = Bun.spawnSync(command, { stdout: 'inherit', stderr: 'inherit' });
  if (result.exitCode !== 0) throw new Error(`${command[0]} failed (${result.exitCode})`);
};

mkdirSync(plugins, { recursive: true });
rmSync(appex, { recursive: true, force: true });
run('/usr/bin/ditto', sourceAppex, appex);
rmSync(join(executables, 'agents-office-widget-reload'), { force: true });
mkdirSync(frameworks, { recursive: true });
rmSync(library, { force: true });
copyFileSync(sourceLibrary, library);

run('/usr/bin/codesign', '--force', '--sign', '-', library);
run(
  '/usr/bin/codesign',
  '--force',
  '--sign',
  '-',
  '--entitlements',
  join(root, 'widget/Extension/Widget.entitlements'),
  appex,
);
run('/usr/bin/codesign', '--force', '--sign', '-', '--preserve-metadata=entitlements', app);
for (const product of [library, appex, app]) {
  run('/usr/bin/codesign', '--verify', '--deep', '--strict', '--verbose=2', product);
}
