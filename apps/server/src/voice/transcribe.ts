import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { OfficeError } from '../db/error.ts';

const MODEL = 'ggml-org/Qwen3-ASR-1.7B-GGUF:Q8_0';
/** What llama-server tells the model to do; unclear audio can make the model repeat it. */
const ECHO = 'Transcribe audio to text.';
const TIMEOUT_MS = 60_000;

/**
 * Turns a WAV recording into text with Qwen3-ASR on this Mac. llama-server lives only for the one
 * request (it loads in about a second), so the model holds no memory while nobody is speaking.
 */
const transcribe = async (wav: Blob, cancelled: AbortSignal): Promise<string> => {
  const executable = Bun.which('llama-server', { PATH: process.env.PATH });
  if (!executable) {
    throw new OfficeError(503, '音声認識に使う llama-server（llama.cpp）が見つかりません');
  }
  const signal = AbortSignal.any([cancelled, AbortSignal.timeout(TIMEOUT_MS)]);
  // A socket in a private folder: no port to collide with, and no other user can reach it.
  const dir = await mkdtemp(join(tmpdir(), 'agents-office-voice-'));
  const unix = join(dir, 'llama.sock');
  // --offline: a missing model must fail at once instead of downloading gigabytes unasked.
  // --sleep-idle-seconds: should this process be killed outright, the orphan frees the model itself.
  const args = ['-hf', MODEL, '--offline', '--no-ui', '-np', '1', '-c', '8192'];
  args.push('--sleep-idle-seconds', '60', '--host', unix);
  try {
    const server = Bun.spawn([executable, ...args], {
      stdin: 'ignore',
      stdout: 'ignore',
      stderr: 'ignore',
      signal,
      killSignal: 'SIGKILL',
    });
    try {
      const isReady = () =>
        fetch('http://llama/health', { unix, signal }).then(
          (response) => response.ok,
          () => false,
        );
      while (!(await isReady())) {
        signal.throwIfAborted();
        if (server.exitCode !== null || server.signalCode !== null) {
          throw new OfficeError(
            503,
            `音声認識モデルを起動できません。未取得の場合はターミナルで「llama download -hf ${MODEL}」を実行してください`,
          );
        }
        await Bun.sleep(50);
      }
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
    } finally {
      server.kill('SIGKILL');
      await server.exited;
    }
  } catch (error) {
    if (signal.aborted) throw new OfficeError(504, '音声認識が時間内に終わりませんでした');
    throw error;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
};

export type Transcriber = ReturnType<typeof createTranscriber>;

/** Runs transcriptions, and on close ends those still going so nothing outlives the server. */
export const createTranscriber = () => {
  const closing = new AbortController();
  const jobs = new Set<Promise<string>>();
  return {
    transcribe: (wav: Blob, cancelled: AbortSignal): Promise<string> => {
      const job = transcribe(wav, AbortSignal.any([cancelled, closing.signal]));
      jobs.add(job);
      return job.finally(() => jobs.delete(job));
    },
    close: async () => {
      closing.abort();
      await Promise.allSettled(jobs);
    },
  };
};
