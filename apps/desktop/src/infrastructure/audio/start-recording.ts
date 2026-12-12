import { SAMPLE_RATE, encodeWav, isSilent } from './encode-wav.ts';

export type Recording = Readonly<{
  /** What has been said so far as WAV, or null while nobody has spoken. Recording goes on. */
  peek: () => Blob | null;
  /** Ends the recording and returns it as WAV, or null when nobody spoke. */
  stop: () => Promise<Blob | null>;
  /** Ends the recording and throws it away. */
  cancel: () => void;
}>;

/** 128 ms of sound per callback. */
const BLOCK = 2048;

const MIC_HELP =
  'マイクを使えません。システム設定の「プライバシーとセキュリティ」→「マイク」で許可してください';

/** Keeps the microphone's samples at 16 kHz as they come, so the words can be read mid-speech. */
export const startRecording = async (): Promise<Recording> => {
  // Made before the first await, while the click still counts as the user's gesture.
  const context = new AudioContext({ sampleRate: SAMPLE_RATE });
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (error) {
    void context.close();
    throw new Error(MIC_HELP, { cause: error });
  }
  const chunks: Float32Array[] = [];
  const end = () => {
    stream.getTracks().forEach((track) => track.stop());
    if (context.state !== 'closed') void context.close();
  };
  try {
    const source = context.createMediaStreamSource(stream);
    // shortcut: ScriptProcessorNode is deprecated; move to an AudioWorklet if WebKit drops it.
    const processor = context.createScriptProcessor(BLOCK, 1, 1);
    processor.onaudioprocess = (event) =>
      chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)));
    // The processor only runs when connected to the speakers; the gain keeps it silent there.
    const mute = context.createGain();
    mute.gain.value = 0;
    source.connect(processor);
    processor.connect(mute);
    mute.connect(context.destination);
    await context.resume();
  } catch (error) {
    end();
    throw error;
  }

  const recorded = () => {
    const samples = new Float32Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
    chunks.reduce((offset, chunk) => (samples.set(chunk, offset), offset + chunk.length), 0);
    return isSilent(samples) ? null : encodeWav(samples);
  };
  return {
    peek: recorded,
    stop: async () => {
      // Samples arrive a block at a time; wait for the block that holds the last words.
      await new Promise((resolve) => setTimeout(resolve, (BLOCK / SAMPLE_RATE) * 1000 + 50));
      end();
      return recorded();
    },
    cancel: end,
  };
};
