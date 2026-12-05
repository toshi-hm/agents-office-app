import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { WidgetFeed } from '@agents-office-app/domain';
import { createOfficeServer } from '../server.ts';

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

const temporaryFeedPath = (): string => {
  const directory = mkdtempSync(join(tmpdir(), 'widget-feed-'));
  directories.push(directory);
  return join(directory, 'widget-feed.json');
};

const readFeed = (path: string): WidgetFeed | undefined => {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as WidgetFeed;
  } catch {
    return undefined;
  }
};

const waitForFeed = async (
  path: string,
  predicate: (feed: WidgetFeed) => boolean,
): Promise<WidgetFeed> => {
  for (let attempt = 0; attempt < 400; attempt += 1) {
    const feed = readFeed(path);
    if (feed && predicate(feed)) return feed;
    await Bun.sleep(5);
  }
  throw new Error('Timed out waiting for the widget feed');
};

test('writes the feed on start, after a change and on shutdown', async () => {
  const path = temporaryFeedPath();
  let reloads = 0;
  const token = 'test-secret';
  const office = createOfficeServer({
    port: 0,
    token,
    demoStepMs: 5,
    observer: { readProcesses: async () => '' },
    widgetFeed: {
      path,
      debounceMs: 5,
      reloadIntervalMs: 0,
      reload: () => {
        reloads += 1;
      },
    },
  });
  try {
    const initial = await waitForFeed(path, () => true);
    expect(initial.serverRunning).toBe(true);
    expect(initial.tasks).toHaveLength(0);
    expect(statSync(path).mode & 0o777).toBe(0o600);

    const response = await fetch(`${office.baseUrl}/api/tasks`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: 'ウィジェット確認',
        prompt: 'Work',
        agentId: 'agent-demo',
        provider: 'demo',
      }),
    });
    expect(response.status).toBe(201);

    await waitForFeed(path, (feed) => feed.tasks.some((task) => task.title === 'ウィジェット確認'));
    expect(reloads).toBeGreaterThanOrEqual(2);
  } finally {
    await office.close();
  }
  expect(readFeed(path)?.serverRunning).toBe(false);
});
