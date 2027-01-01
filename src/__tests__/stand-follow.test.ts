import { expect, test } from 'bun:test';
import type { ScoreNote, TrainingPiece } from '../types/training';
import { createStandFollower } from '../utils/standFollow';

function piece(onsets: readonly (readonly number[])[]): TrainingPiece {
  const notes: ScoreNote[] = onsets.flatMap((pitches, startBeat) => pitches.map((midi, i) => ({
    id: `${startBeat}-${i}`, startBeat, midi, measure: Math.floor(startBeat / 4) + 1,
    beat: startBeat % 4 + 1, durationBeats: 0.5, hand: 'rh',
  })));
  return {
    id: 'follow-exercise', title: 'Follow exercise', composer: '', sourceType: 'builtin',
    keySignatureFifths: 0, keySignatureLabel: 'C', timeSignatureBeats: 4, timeSignatureBeatType: 4,
    bpm: 90, totalMeasures: Math.ceil(onsets.length / 4), notes, analysisNotes: '', createdAt: 0,
  };
}

test('a rolled transposed chord follows only after its unique pitches arrive', () => {
  const follow = createStandFollower(piece([[60, 64, 64], [60], [67]]), 2);
  expect(follow.input({ key: 'a', pitch: 62, pressed: true, timestamp: 0 })).toEqual({ status: 'waiting' });
  expect(follow.input({ key: 'a', pitch: 62, pressed: true, timestamp: 30 })).toBe(null);
  expect(follow.input({ key: 'b', pitch: 66, pressed: true, timestamp: 60 })).toEqual({ status: 'following', beat: 1, measure: 1 });
  expect(follow.input({ key: 'a', pitch: 62, pressed: true, timestamp: 90 })).toBe(null);
  follow.input({ key: 'a', pitch: 62, pressed: false, timestamp: 100 });
  expect(follow.input({ key: 'a', pitch: 62, pressed: true, timestamp: 120 })).toEqual({ status: 'following', beat: 2, measure: 1 });
});

test('a missed onset requires local confirmation and distant or stale repeats hold position', () => {
  const score = piece([[60], [62], [65], [67], [69], [60], [62], [65], [67]]);
  const follow = createStandFollower(score, 0);
  const press = (pitch: number, timestamp: number) => {
    const key = String(pitch);
    const result = follow.input({ key, pitch, pressed: true, timestamp });
    follow.input({ key, pitch, pressed: false, timestamp: timestamp + 1 });
    return result;
  };

  expect(press(62, 0)).toEqual({ status: 'uncertain' });
  expect(press(65, 80)).toEqual({ status: 'following', beat: 3, measure: 1 });
  expect(press(62, 160)).toEqual({ status: 'uncertain' });
  expect(press(65, 2000)).toEqual({ status: 'uncertain' });
  expect(press(67, 2200)).toEqual({ status: 'following', beat: 4, measure: 2 });
  follow.reset(3);
  expect(press(67, 2340)).toEqual({ status: 'complete', beat: 8, measure: 3 });
});
