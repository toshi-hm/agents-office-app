import { afterEach, beforeEach, expect, test } from 'bun:test';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createOfficeServer } from '../server.ts';
import { createVoiceInstaller } from './install.ts';
import { createTranscriber } from './transcribe.ts';

let bin: string;
let office: ReturnType<typeof createOfficeServer>;

beforeEach(() => {
  bin = mkdtempSync(join(tmpdir(), 'fake-llama-'));
  office = createOfficeServer({
    port: 0,
    token: 't',
    observer: { readProcesses: async () => '' },
    voiceDir: bin,
  });
});

afterEach(async () => {
  await office.close();
  rmSync(bin, { recursive: true, force: true });
});

const install = (body: string) => {
  const { executable: path, model, projector } = createVoiceInstaller(bin).paths;
  mkdirSync(dirname(path), { recursive: true });
  for (const file of [model, projector]) writeFileSync(file, '');
  writeFileSync(
    path,
    `#!${process.execPath}
const unix = process.argv[process.argv.indexOf('--host') + 1];
require('node:fs').appendFileSync(${JSON.stringify(join(bin, 'pid'))}, process.pid + ' ' + unix + '\\n');
${body}`,
  );
  chmodSync(path, 0o755);
};

const answer = (reply: string) =>
  install(`Bun.serve({ unix, async fetch(request) {
    if (new URL(request.url).pathname === '/health') return new Response('ok');
    const file = (await request.formData()).get('file');
    ${reply}
  } });`);

const speak = (headers: HeadersInit = { Authorization: 'Bearer t' }) =>
  fetch(office.baseUrl + '/api/voice/transcribe', { method: 'POST', headers, body: 'RIFFdata' });

const started = () => {
  const launches = readFileSync(join(bin, 'pid'), 'utf8').trim().split('\n');
  const [pid, unix] = launches.at(-1)!.split(' ');
  return { pid: Number(pid), folder: dirname(unix!), launches: launches.length };
};
const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const waitFor = async (check: () => boolean) => {
  for (let i = 0; i < 100 && !check(); i++) await Bun.sleep(20);
  expect(check()).toBe(true);
};

test('returns the words, keeps one model loaded, and leaves nothing behind on close', async () => {
  answer(`return Response.json({ text: ' ' + (await file.text()) + ' ' });`);
  const response = await speak();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ text: 'RIFFdata' });
  expect((await speak()).status).toBe(200);
  const { pid, folder, launches } = started();
  expect(launches).toBe(1);
  expect(isAlive(pid)).toBe(true);
  await office.close();
  expect(isAlive(pid)).toBe(false);
  expect(existsSync(folder)).toBe(false);
});

test('unloads the model after a pause', async () => {
  answer(`return Response.json({ text: 'x' });`);
  const transcriber = createTranscriber(createVoiceInstaller(bin), 50);
  const text = await transcriber.transcribe(new Blob(['RIFF']), new AbortController().signal);
  expect(text).toBe('x');
  const { pid, folder } = started();
  await waitFor(() => !isAlive(pid) && !existsSync(folder));
  await transcriber.close();
});

test('drops an echo of the instruction', async () => {
  answer(`return Response.json({ text: 'Transcribe audio to text.' });`);
  expect(await (await speak()).json()).toEqual({ text: '' });
});

test('needs the token', async () => {
  expect((await speak({})).status).toBe(401);
});

test('says when it is not downloaded, does not start, or gives no usable answer', async () => {
  const missing = await speak();
  expect(missing.status).toBe(503);
  expect(await missing.text()).toContain('準備');

  install('process.exit(1);');
  const broken = await speak();
  expect(broken.status).toBe(503);
  expect(await broken.text()).toContain('起動');

  answer(`return Response.json({ error: {} }, { status: 400 });`);
  expect((await speak()).status).toBe(502);
  answer(`return new Response('not json');`);
  expect((await speak()).status).toBe(502);
});

test('closing the office stops a transcription in progress', async () => {
  answer('await Bun.sleep(60_000);');
  const pending = speak().catch(() => null);
  await waitFor(() => existsSync(join(bin, 'pid')));
  const { pid, folder } = started();
  await office.close();
  // Gone by the time close resolves: the real server exits right after.
  expect(isAlive(pid)).toBe(false);
  expect(existsSync(folder)).toBe(false);
  await pending;
});
