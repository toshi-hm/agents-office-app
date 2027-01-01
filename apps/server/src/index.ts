import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DATA_IN_USE_MESSAGE, lockDataDir } from './data-lock.ts';
import { createOfficeServer } from './server.ts';
import { logServerError } from './log-server-error.ts';
import { watchParent } from './parent-watch.ts';

const rawPort = Bun.env.AGENTS_OFFICE_PORT ?? '4318';
const port = Number(rawPort);
if (!/^\d+$/.test(rawPort) || port > 65535)
  throw new Error('AGENTS_OFFICE_PORT must be an integer from 0 to 65535');
const token = Bun.env.AGENTS_OFFICE_TOKEN || crypto.randomUUID();
const dir =
  Bun.env.AGENTS_OFFICE_DATA_DIR ||
  join(homedir(), 'Library', 'Application Support', 'AgentsOffice');
mkdirSync(dir, { recursive: true, mode: 0o700 });
// Held until the process ends.
const unlockDataDir = lockDataDir(dir);
if (!unlockDataDir) {
  console.error(DATA_IN_USE_MESSAGE);
  console.log(JSON.stringify({ type: 'fatal', message: DATA_IN_USE_MESSAGE }));
  process.exit(1);
}
const rawDemoStepMs = Bun.env.AGENTS_OFFICE_DEMO_STEP_MS;
const demoStepMs = rawDemoStepMs && /^\d+$/.test(rawDemoStepMs) ? Number(rawDemoStepMs) : 2200;
const office = createOfficeServer({
  token,
  port,
  dbPath: join(dir, 'office.sqlite'),
  demoStepMs,
  widgetFeed: {
    path: join(dir, 'widget-feed.json'),
    reload: () => console.log(JSON.stringify({ type: 'widget-reload' })),
  },
});

let shuttingDown = false;
const shutdown = () => {
  if (shuttingDown) return;
  shuttingDown = true;
  stopWatchingParent?.();
  void office
    .close()
    .catch((error: unknown) => {
      logServerError('Backend shutdown failed', error);
      process.exitCode = 1;
    })
    .finally(() => {
      unlockDataDir();
      process.exit();
    });
};

// Runs wait for this first check, so services the user switched off are off from the start.
void office.integrations
  .check()
  .catch((error: unknown) => logServerError('Initial integration check failed', error));

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
const stopWatchingParent = watchParent(Bun.env.AGENTS_OFFICE_PARENT_PID, shutdown);
console.log(
  JSON.stringify({ type: 'ready', port: office.port, baseUrl: office.baseUrl, pid: process.pid }),
);
