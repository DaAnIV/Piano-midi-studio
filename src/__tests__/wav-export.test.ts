import { expect, test } from 'bun:test';
import { pcmWaveHeader } from '../audio/renderTakeWav';

test('PCM WAV records stereo format, frame count and valid RIFF length', () => {
  const frames = 44100 * 3;
  const header = pcmWaveHeader(frames, 44100, 2);
  const view = new DataView(header);
  expect(new TextDecoder().decode(new Uint8Array(header).subarray(0, 12)).slice(0, 4)).toBe('RIFF');
  expect(view.getUint32(4, true)).toBe(36 + frames * 4);
  expect(view.getUint16(22, true)).toBe(2);
  expect(view.getUint32(24, true)).toBe(44100);
  expect(view.getUint16(34, true)).toBe(16);
  expect(view.getUint32(40, true)).toBe(frames * 4);
  expect(() => pcmWaveHeader(0xffffffff, 44100, 2)).toThrow(/too large/);
});
