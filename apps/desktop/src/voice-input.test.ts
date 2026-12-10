import { expect, test } from 'bun:test';
import { appendSpeech } from './domain/task/append-speech.ts';
import { encodeWav, isSilent } from './infrastructure/audio/encode-wav.ts';

test('speech is added after what is already typed', () => {
  expect(appendSpeech('', '話した')).toBe('話した');
  expect(appendSpeech('  \n', '話した')).toBe('話した');
  expect(appendSpeech('書いた\n', '話した')).toBe('書いた\n話した');
});

test('silence and faint noise are told apart from speech', () => {
  const level = (value: number) => new Float32Array(16_000).fill(value);
  expect(isSilent(new Float32Array())).toBe(true);
  expect(isSilent(level(0.001))).toBe(true);
  // A short word at the end of a long silence still counts.
  expect(isSilent(level(0).fill(0.05, 14_400))).toBe(false);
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
