import { SAMPLE_RATE, encodeWav } from './encode-wav.ts';

export type Recording = Readonly<{
  /** Ends the recording and returns it as WAV. */
  stop: () => Promise<Blob>;
  /** Ends the recording and throws it away. */
  cancel: () => void;
}>;

const MIC_HELP =
  'マイクを使えません。システム設定の「プライバシーとセキュリティ」→「マイク」で許可してください';

export const startRecording = async (): Promise<Recording> => {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (error) {
    throw new Error(MIC_HELP, { cause: error });
  }
  const release = () => stream.getTracks().forEach((track) => track.stop());
  try {
    const recorder = new MediaRecorder(stream);
    const chunks: Blob[] = [];
    recorder.ondataavailable = (event) => chunks.push(event.data);
    const stopped = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
    });
    recorder.start();
    const end = () => {
      if (recorder.state !== 'inactive') recorder.stop();
      release();
    };
    return {
      stop: async () => {
        end();
        await stopped;
        const recorded = await new Blob(chunks, { type: recorder.mimeType }).arrayBuffer();
        // Decoding in a 16 kHz context also resamples, whatever the microphone's own rate.
        const audio = await new OfflineAudioContext(1, 1, SAMPLE_RATE).decodeAudioData(recorded);
        return encodeWav(audio.getChannelData(0));
      },
      cancel: end,
    };
  } catch (error) {
    release();
    throw error;
  }
};
