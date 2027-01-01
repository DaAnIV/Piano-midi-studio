import { expect, test } from 'bun:test';
import type { KeyboardVisualState } from '../types/midi';
import { detectLiveChord } from '../utils/chordDetector';
import { liveChordSignature } from '../utils/liveChordSignature';

function chord(active: number[], sustain: number[] = [], sostenuto: number[] = []) {
  const device: KeyboardVisualState = {
    activeNotes: new Set(active), sustainNotes: new Set(sustain),
    sostenutoNotes: new Set(sostenuto), voiceCount: active.length + sustain.length + sostenuto.length,
  };
  const signature = liveChordSignature([device]);
  return { ...signature, name: detectLiveChord(signature.pitchClasses, signature.bass) };
}

test('chord detection preserves the sounding bass across different note orders and doubled octaves', () => {
  expect(chord([60, 64, 67]).name).toBe('C');
  expect(chord([64, 67, 72]).name).toBe('C/E');
  expect(chord([72, 79, 64, 67, 76]).name).toBe('C/E');
  expect(chord([72, 79, 64, 67, 76, 60]).name).toBe('C');
  expect(chord([67, 72, 76, 83]).name).toBe('Cmaj7/G');
});

test('sustain and sostenuto contribute pitches and silence or ambiguity clears the chord', () => {
  expect(chord([72], [64], [67]).name).toBe('C/E');
  expect(chord([72]).name).toBeNull();
  expect(chord([]).name).toBeNull();
  expect(chord([60, 61, 66]).name).toBeNull();
  expect(chord([64, 67, 69, 72]).name).toBeNull();
  expect(chord([60, 64, 67, 69]).name).toBe('C6');
});
