import { afterEach, beforeEach, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createVoiceInstaller, type VoiceDownloads } from './install.ts';

let root: string;
let dir: string;
let bodies: Map<string, Buffer>;
let ranges: (string | null)[];
let honorRange: boolean;
let stall: boolean;
let web: ReturnType<typeof Bun.serve>;
let downloads: VoiceDownloads;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'voice-install-'));
  dir = join(root, 'voice');
  const source = join(root, 'llama-x');
  mkdirSync(source);
  writeFileSync(join(source, 'llama-server'), 'program');
  const archive = join(root, 'llama-x.tar.gz');
  Bun.spawnSync(['/usr/bin/env', 'tar', '-czf', archive, '-C', root, 'llama-x']);
  bodies = new Map([
    ['llama-x.tar.gz', readFileSync(archive)],
    ['model', Buffer.alloc(300_000, 'model')],
    ['projector', Buffer.from('projector')],
  ]);
  ranges = [];
  honorRange = true;
  stall = false;
  web = Bun.serve({
    port: 0,
    fetch: (request) => {
      const name = new URL(request.url).pathname.slice(1);
      const body = bodies.get(name)!;
      const range = request.headers.get('range');
      if (name === 'model') ranges.push(range);
      const from = honorRange && range ? Number(/\d+/.exec(range)![0]) : 0;
      if (stall && name === 'model') {
        return new Response(
          new ReadableStream({ start: (stream) => stream.enqueue(body.subarray(0, 1000)) }),
        );
      }
      return new Response(new Uint8Array(body.subarray(from)), { status: from ? 206 : 200 });
    },
  });
  const file = (name: string) => ({
    name,
    url: `${web.url}${name}`,
    bytes: bodies.get(name)!.length,
    sha256: new Bun.CryptoHasher('sha256').update(bodies.get(name)!).digest('hex'),
  });
  downloads = {
    engine: file('llama-x.tar.gz'),
    model: file('model'),
    projector: file('projector'),
  };
});

afterEach(() => {
  void web.stop(true);
  rmSync(root, { recursive: true, force: true });
});

const create = () => createVoiceInstaller(dir, downloads);
type Installer = ReturnType<typeof create>;
const settle = async (installer: Installer) => {
  while (installer.status().state === 'installing') await Bun.sleep(5);
  return installer.status();
};

test('downloads and unpacks everything once', async () => {
  const installer = create();
  expect(installer.status()).toMatchObject({ state: 'missing', receivedBytes: 0, error: null });
  installer.start();
  installer.start();
  const { state, receivedBytes, totalBytes } = await settle(installer);
  expect(state).toBe('ready');
  expect(receivedBytes).toBe(totalBytes);
  expect(ranges).toEqual([null]);
  expect(readFileSync(installer.paths.executable, 'utf8')).toBe('program');
  expect(readFileSync(installer.paths.model).equals(bodies.get('model')!)).toBe(true);
  expect(create().isReady()).toBe(true);
});

test('continues a download that was stopped', async () => {
  stall = true;
  const installer = create();
  installer.start();
  while (installer.status().receivedBytes < 1000) await Bun.sleep(5);
  await installer.cancel();
  expect(installer.status()).toMatchObject({ state: 'missing', error: null });

  stall = false;
  installer.start();
  expect((await settle(installer)).state).toBe('ready');
  expect(ranges).toEqual([null, 'bytes=1000-']);
  expect(readFileSync(installer.paths.model).equals(bodies.get('model')!)).toBe(true);
});

test('starts over when the server sends the whole file again', async () => {
  honorRange = false;
  mkdirSync(dir);
  writeFileSync(join(dir, 'model.part'), 'mode');
  const installer = create();
  installer.start();
  expect((await settle(installer)).state).toBe('ready');
  expect(readFileSync(installer.paths.model).equals(bodies.get('model')!)).toBe(true);
});

test('refuses a file that is not the expected one, and recovers', async () => {
  const good = bodies.get('model')!;
  for (const bad of [Buffer.alloc(good.length, 'x'), Buffer.alloc(good.length + 1, 'model')]) {
    bodies.set('model', bad);
    const installer = create();
    installer.start();
    const { state, error } = await settle(installer);
    expect(state).toBe('missing');
    expect(error).not.toBeNull();
    expect(existsSync(installer.paths.model)).toBe(false);
    expect(existsSync(`${installer.paths.model}.part`)).toBe(false);
  }
  bodies.set('model', good);
  const installer = create();
  installer.start();
  expect((await settle(installer)).state).toBe('ready');
});
