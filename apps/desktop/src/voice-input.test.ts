import { expect, test } from 'bun:test';
import { appendSpeech } from './domain/task/append-speech.ts';
import { encodeWav } from './infrastructure/audio/encode-wav.ts';

test('speech is added after what is already typed', () => {
  expect(appendSpeech('', '話した')).toBe('話した');
  expect(appendSpeech('  \n', '話した')).toBe('話した');
  expect(appendSpeech('書いた\n', '話した')).toBe('書いた\n話した');
});

test('samples become a 16 kHz mono WAV, with loud ones clipped', async () => {
  const wav = encodeWav(new Float32Array([0, 1, -2]));
  const view = new DataView(await wav.arrayBuffer());
  expect((await wav.text()).slice(0, 4)).toBe('RIFF');
  expect(view.byteLength).toBe(50);
  expect(view.getUint32(24, true)).toBe(16_000);
  expect(view.getUint32(40, true)).toBe(6);
  expect([44, 46, 48].map((at) => view.getInt16(at, true))).toEqual([0, 32767, -32767]);
});
