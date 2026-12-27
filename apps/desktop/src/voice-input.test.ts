import { expect, test } from 'bun:test';
import { appendSpeech, replaceSpeech } from './domain/task/append-speech.ts';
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

test('each reading of the speech replaces the last, keeping what was typed', () => {
  let field = '書いた';
  let previous = '';
  for (const heard of ['今日', '今日は晴れ', '今日は晴れです']) {
    field = replaceSpeech(field, previous, heard);
    previous = heard;
  }
  expect(field).toBe('書いた\n今日は晴れです');
  // Nothing heard in the end takes the guess back out.
  expect(replaceSpeech(field, previous, '')).toBe('書いた\n');
  // The speech was edited by hand: it stays, and the new reading comes after it.
  expect(replaceSpeech('今日は雨', '今日は晴れ', '今日は晴れです')).toBe(
    '今日は雨\n今日は晴れです',
  );
});

test('words typed after the speech stay, and the speech is not repeated (#215)', () => {
  let field = replaceSpeech('書いた', '', '会議の');
  field = replaceSpeech(`${field}（明日）`, '会議の', '会議の資料');
  expect(field).toBe('書いた\n会議の資料（明日）');
  expect(replaceSpeech(field, '会議の資料', '会議の資料です')).toBe(
    '書いた\n会議の資料です（明日）',
  );
  // Thrown away: only the speech goes.
  expect(replaceSpeech(field, '会議の資料', '')).toBe('書いた\n（明日）');
  // The same words inside a typed line are not the speech.
  expect(replaceSpeech('明日の会議は', '会議', '会議室')).toBe('明日の会議は\n会議室');
});

test('a matching suffix of typed text is not replaced as speech', () => {
  expect(replaceSpeech('明日の会議', '会議', '会議室')).toBe('明日の会議\n会議室');
  expect(replaceSpeech('明日の会議', '会議', '')).toBe('明日の会議');
  expect(replaceSpeech('会議\n明日の会議', '会議', '会議室')).toBe('会議室\n明日の会議');
  expect(replaceSpeech('書いた\n会議\n資料', '会議\n資料', '準備')).toBe('書いた\n準備');
  expect(replaceSpeech('書いた', '', '')).toBe('書いた');
});
