import { expect, test } from 'bun:test';
import type { ScoreNote } from '../types/training';
import { matchPracticeOnset } from '../utils/practiceMatching';

const note = (id: string, hand: ScoreNote['hand'], startBeat: number): ScoreNote =>
  ({ id, midi: 60, hand, startBeat, beat: startBeat + 1, measure: 1, durationBeats: 1 });

const lh = note('left', 'lh', 0);
const rh = note('right', 'rh', 0);
const repeat = note('repeat', 'rh', 0.5);
const options = {
  notes: [lh, rh, repeat],
  playedPitch: 60,
  pressedAt: 24,
  window: 340,
  pitchOf: (score: ScoreNote) => score.midi,
  timeOf: (score: ScoreNote) => score.startBeat * 500,
  eligible: () => true,
};

test('both IDs in one onset receive credit while a repeated pitch needs another attack', () => {
  expect(matchPracticeOnset(options)).toEqual({ notes: [lh, rh], delta: 24 });
  expect(matchPracticeOnset({ ...options, pressedAt: 245 })).toEqual({ notes: [repeat], delta: -5 });
  expect(matchPracticeOnset({ ...options, pressedAt: 1000 }).notes).toEqual([]);
});

test('either hand can be isolated and matched notes are excluded from subsequent attacks', () => {
  expect(matchPracticeOnset({ ...options, eligible: (score) => score.hand === 'lh' }).notes).toEqual([lh]);
  expect(matchPracticeOnset({ ...options, eligible: (score) => score.hand === 'rh' }).notes).toEqual([rh]);
  expect(matchPracticeOnset({ ...options, eligible: (score) => score.id === repeat.id }).notes).toEqual([repeat]);
});
