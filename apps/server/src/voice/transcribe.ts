import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Subprocess } from 'bun';
import { OfficeError } from '../db/error.ts';
import { logServerError } from '../log-server-error.ts';
import type { VoiceInstaller } from './install.ts';

/** What llama-server tells the model to do; unclear audio can make the model repeat it. */
const ECHO = 'Transcribe audio to text.';
const TIMEOUT_MS = 60_000;
/** The model stays loaded this long after the last request, then gives its memory back. */
const IDLE_MS = 30_000;

type Engine = Readonly<{ process: Subprocess; unix: string; dir: string }>;

const stop = async ({ process, dir }: Engine) => {
  process.kill('SIGKILL');
  await process.exited;
  await rm(dir, { recursive: true, force: true });
};

/** Starts llama-server with Qwen3-ASR and waits until it answers. */
const launch = async (
  { executable, model, projector }: VoiceInstaller['paths'],
  signal: AbortSignal,
): Promise<Engine> => {
  // A socket in a private folder: no port to collide with, and no other user can reach it.
  const dir = await mkdtemp(join(tmpdir(), 'agents-office-voice-'));
  const unix = join(dir, 'llama.sock');
  let process: Subprocess;
  // --sleep-idle-seconds: should this process be killed outright, the orphan frees the model itself.
  // -n: on long audio the model can repeat itself until the context is full, which took over a
  // minute; 1024 tokens is more than two minutes of speech and ends in about ten seconds.
  const args = [
    '-m',
    model,
    '--mmproj',
    projector,
    '--no-ui',
    '-np',
    '1',
    '-c',
    '8192',
    '-n',
    '1024',
  ];
  args.push('--sleep-idle-seconds', '60', '--host', unix);
  try {
    process = Bun.spawn([executable, ...args], {
      stdin: 'ignore',
      stdout: 'ignore',
      stderr: 'ignore',
    });
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  }
  const engine = { process, unix, dir };
  try {
    const isReady = () =>
      fetch('http://llama/health', { unix, signal }).then(
        (response) => response.ok,
        () => false,
      );
    while (!(await isReady())) {
      signal.throwIfAborted();
      if (process.exitCode !== null || process.signalCode !== null) {
        throw new OfficeError(503, '音声認識を起動できませんでした');
      }
      await Bun.sleep(50);
    }
    return engine;
  } catch (error) {
    await stop(engine);
    throw error;
  }
};

const ask = async ({ unix }: Engine, wav: Blob, signal: AbortSignal): Promise<string> => {
  const form = new FormData();
  form.set('file', wav, 'voice.wav');
  const response = await fetch('http://llama/v1/audio/transcriptions', {
    method: 'POST',
    body: form,
    unix,
    signal,
  });
  const body = response.ok ? ((await response.json().catch(() => null)) as unknown) : null;
  const text = (body as { text?: unknown } | null)?.text;
  if (typeof text !== 'string') throw new OfficeError(502, '音声を文字にできませんでした');
  return text.trim() === ECHO ? '' : text.trim();
};

export type Transcriber = ReturnType<typeof createTranscriber>;

/**
 * Turns WAV recordings into text with Qwen3-ASR on this Mac. While someone speaks, the words are
 * asked for again and again, so the model stays loaded between requests and leaves after a pause.
 * On close, requests still going end and the model is unloaded, so nothing outlives the server.
 */
export const createTranscriber = (voice: VoiceInstaller, idleMs = IDLE_MS) => {
  const closing = new AbortController();
  const jobs = new Set<Promise<string>>();
  let engine: Promise<Engine> | null = null;
  let idle: ReturnType<typeof setTimeout> | undefined;
  /** The last unload; a new engine starts only after the old one is gone. */
  let unloading = Promise.resolve();

  const unload = () => {
    const current = engine;
    engine = null;
    if (current)
      unloading = Promise.all([
        unloading,
        current
          .then(stop)
          .catch((error: unknown) => logServerError('Voice engine cleanup failed', error)),
      ]).then(() => {});
    return unloading;
  };

  const run = async (wav: Blob, signal: AbortSignal) => {
    const starting = (engine ??= unloading.then(() =>
      launch(voice.paths, AbortSignal.any([closing.signal, AbortSignal.timeout(TIMEOUT_MS)])),
    ));
    const current = await starting.catch((error: unknown) => {
      // The next request tries again.
      if (engine === starting) engine = null;
      throw error;
    });
    try {
      return await ask(current, wav, signal);
    } catch (error) {
      // No answer at all: the server may have died, so the next request starts a fresh one.
      if (!signal.aborted && !(error instanceof OfficeError) && engine === starting) void unload();
      throw error;
    }
  };

  return {
    transcribe: (wav: Blob, cancelled: AbortSignal): Promise<string> => {
      if (!voice.isReady()) {
        return Promise.reject(new OfficeError(503, '音声入力の準備がまだできていません'));
      }
      clearTimeout(idle);
      const signal = AbortSignal.any([cancelled, closing.signal, AbortSignal.timeout(TIMEOUT_MS)]);
      const job = run(wav, signal).catch((error: unknown) => {
        if (signal.aborted) throw new OfficeError(504, '音声認識が時間内に終わりませんでした');
        throw error;
      });
      jobs.add(job);
      return job.finally(() => {
        jobs.delete(job);
        if (jobs.size === 0 && !closing.signal.aborted) {
          idle = setTimeout(() => void unload(), idleMs);
        }
      });
    },
    close: async () => {
      closing.abort();
      clearTimeout(idle);
      await Promise.allSettled(jobs);
      await unload();
    },
  };
};
