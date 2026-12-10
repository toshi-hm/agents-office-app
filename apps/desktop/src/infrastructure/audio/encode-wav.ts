export const SAMPLE_RATE = 16_000;
const HEADER_BYTES = 44;
const FRAME = SAMPLE_RATE / 20; // 50 ms
/** Speech into a Mac's microphone peaks far above this RMS level; a quiet room stays below. */
const SILENCE_RMS = 0.005;

/** Whether nobody spoke. The speech model makes words up when given silence. */
export const isSilent = (samples: Float32Array): boolean => {
  for (let start = 0; start < samples.length; start += FRAME) {
    const frame = samples.subarray(start, start + FRAME);
    const power = frame.reduce((sum, sample) => sum + sample * sample, 0) / frame.length;
    if (Math.sqrt(power) >= SILENCE_RMS) return false;
  }
  return true;
};

/** 16 kHz, 16-bit mono WAV from samples between -1 and 1. */
export const encodeWav = (samples: Float32Array): Blob => {
  const dataBytes = samples.length * 2;
  const view = new DataView(new ArrayBuffer(HEADER_BYTES + dataBytes));
  const ascii = (offset: number, value: string) =>
    [...value].forEach((char, i) => view.setUint8(offset + i, char.charCodeAt(0)));
  ascii(0, 'RIFF');
  view.setUint32(4, HEADER_BYTES - 8 + dataBytes, true);
  ascii(8, 'WAVEfmt ');
  view.setUint32(16, 16, true); // length of the format block
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true); // bytes per second
  view.setUint16(32, 2, true); // bytes per sample
  view.setUint16(34, 16, true); // bits per sample
  ascii(36, 'data');
  view.setUint32(40, dataBytes, true);
  samples.forEach((sample, i) =>
    view.setInt16(HEADER_BYTES + i * 2, Math.max(-1, Math.min(1, sample)) * 0x7fff, true),
  );
  return new Blob([view.buffer], { type: 'audio/wav' });
};
