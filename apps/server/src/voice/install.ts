import { existsSync, statSync } from 'node:fs';
import { mkdir, open, rename, rm, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import type { VoiceStatus } from '@agents-office-app/domain';
import { logServerError } from '../log-server-error.ts';

export type Download = Readonly<{ name: string; url: string; bytes: number; sha256: string }>;
export type VoiceDownloads = Readonly<{ engine: Download; model: Download; projector: Download }>;

const HUGGING_FACE =
  'https://huggingface.co/ggml-org/Qwen3-ASR-1.7B-GGUF/resolve/3b2c29585c2180452ccb14d3b6b58127f352400d';

/** Fixed versions: the engine is a program this app runs, so only these exact bytes are accepted. */
const DOWNLOADS: VoiceDownloads = {
  engine: {
    name: 'llama-b13171.tar.gz',
    url: 'https://github.com/ggml-org/llama.cpp/releases/download/b13171/llama-b13171-bin-macos-arm64.tar.gz',
    bytes: 17_281_988,
    sha256: '2aabc6be47f7287c30c734c6af2118a765b8e1db17bde84af3a34c134561d84b',
  },
  model: {
    name: 'Qwen3-ASR-1.7B-Q8_0.gguf',
    url: `${HUGGING_FACE}/Qwen3-ASR-1.7B-Q8_0.gguf`,
    bytes: 2_165_035_232,
    sha256: 'cd5f5ce9d7c9c03ff47d54d7f2726e63a39e61e3001640c5d08b6e4d3aed1e6d',
  },
  projector: {
    name: 'mmproj-Qwen3-ASR-1.7B-Q8_0.gguf',
    url: `${HUGGING_FACE}/mmproj-Qwen3-ASR-1.7B-Q8_0.gguf`,
    bytes: 355_709_376,
    sha256: '24eaf9a96fa94fe36ed0c1de68d44cccdb3f2229ee614e5b1b5bab951bc37883',
  },
};

const sizeOf = (path: string) => statSync(path, { throwIfNoEntry: false })?.size ?? 0;

/** Continues a partial file where it stopped; the finished file appears only once its hash fits. */
const download = async (file: Download, path: string, signal: AbortSignal) => {
  const part = `${path}.part`;
  let received = sizeOf(part);
  if (received > file.bytes) {
    await rm(part);
    received = 0;
  }
  if (received < file.bytes) {
    const response = await fetch(file.url, {
      signal,
      headers: received > 0 ? { Range: `bytes=${received}-` } : {},
    });
    if (!response.ok || !response.body) {
      throw new Error(`ダウンロードできませんでした（HTTP ${response.status}）`);
    }
    // A server that ignores the range sends the file from its beginning.
    if (response.status !== 206) received = 0;
    const output = await open(part, received > 0 ? 'a' : 'w');
    try {
      for await (const chunk of response.body) {
        received += chunk.byteLength;
        if (received > file.bytes) break; // The hash check below rejects it.
        await output.appendFile(chunk);
      }
    } finally {
      await output.close();
    }
  }
  if (sizeOf(part) < file.bytes && received <= file.bytes) {
    throw new Error('ダウンロードが途中で切れました。もう一度お試しください');
  }
  const hash = new Bun.CryptoHasher('sha256');
  for await (const chunk of Bun.file(part).stream()) {
    signal.throwIfAborted();
    hash.update(chunk);
  }
  if (hash.digest('hex') !== file.sha256) {
    await rm(part);
    throw new Error('ダウンロードしたファイルが壊れています。もう一度お試しください');
  }
  await rename(part, path);
};

export type VoiceInstaller = ReturnType<typeof createVoiceInstaller>;

/** Downloads speech recognition into `dir` when asked, so nobody installs anything by hand. */
export const createVoiceInstaller = (dir: string, downloads: VoiceDownloads = DOWNLOADS) => {
  const { engine, model, projector } = downloads;
  const at = (file: Download) => join(dir, file.name);
  const engineDir = join(dir, engine.name.replace('.tar.gz', ''));
  const paths = {
    executable: join(engineDir, 'llama-server'),
    model: at(model),
    projector: at(projector),
  };
  const isDone = (file: Download) => existsSync(file === engine ? paths.executable : at(file));
  const files = [engine, model, projector];
  const received = (file: Download) => (isDone(file) ? file.bytes : sizeOf(`${at(file)}.part`));

  let running: { abort: AbortController; finished: Promise<void> } | null = null;
  let error: string | null = null;

  const unpack = async () => {
    const fresh = `${engineDir}.part`;
    await rm(fresh, { recursive: true, force: true });
    await mkdir(fresh);
    const tar = Bun.spawn(
      ['/usr/bin/tar', '-xzf', at(engine), '-C', fresh, '--strip-components', '1'],
      { stdin: 'ignore', stdout: 'ignore', stderr: 'ignore' },
    );
    if ((await tar.exited) !== 0) throw new Error('音声認識のプログラムを展開できませんでした');
    await rename(fresh, engineDir);
    await rm(at(engine));
  };

  const install = async (signal: AbortSignal) => {
    await mkdir(dir, { recursive: true });
    const { bavail, bsize } = await statfs(dir);
    const missing = files.reduce((sum, file) => sum + file.bytes - received(file), 0);
    if (bavail * bsize < missing) throw new Error('ディスクの空き容量が足りません');
    for (const file of files) {
      if (isDone(file)) continue;
      if (!existsSync(at(file))) await download(file, at(file), signal);
      if (file === engine) await unpack();
    }
  };

  return {
    paths,
    isReady: () => files.every(isDone),
    status: (): VoiceStatus => ({
      state: running ? 'installing' : files.every(isDone) ? 'ready' : 'missing',
      receivedBytes: files.reduce((sum, file) => sum + received(file), 0),
      totalBytes: files.reduce((sum, file) => sum + file.bytes, 0),
      error,
    }),
    /** Starts the download unless one is going. */
    start: () => {
      if (running) return;
      error = null;
      const abort = new AbortController();
      const finished = install(abort.signal)
        .catch((reason: unknown) => {
          if (abort.signal.aborted) return;
          logServerError('Voice download failed', reason);
          error = reason instanceof Error ? reason.message : String(reason);
        })
        .finally(() => {
          running = null;
        });
      running = { abort, finished };
    },
    /** Stops the download; what has arrived is kept for the next start. */
    cancel: async () => {
      running?.abort.abort();
      await running?.finished;
    },
  };
};
