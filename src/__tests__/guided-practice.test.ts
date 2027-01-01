import { expect, test } from 'bun:test';
import type { PracticeRunRecord } from '../types/training';
import { guidedPracticeDecision, suggestedPracticeRange } from '../utils/guidedPractice';

test('guided tempo backs off after a miss and returns to the original speed in bounded steps', () => {
  expect(guidedPracticeDecision(78, 85, 0.55, 0.55)).toEqual({ speed: 0.45, decision: 'repeat' });
  expect(guidedPracticeDecision(78, 85, 0.45, 0.55)).toEqual({ speed: 0.4, decision: 'repeat' });
  expect(guidedPracticeDecision(85, 85, 0.45, 0.53)).toEqual({ speed: 0.5, decision: 'repeat' });
  expect(guidedPracticeDecision(90, 85, 0.5, 0.53)).toEqual({ speed: 0.53, decision: 'repeat' });
  expect(guidedPracticeDecision(90, 85, 0.53, 0.53)).toEqual({ speed: 0.53, decision: 'next' });
});

test('guided sections prioritize weak attempted measures within the manual scope', () => {
  const run: PracticeRunRecord = {
    id: 'prior-pass', pieceId: 'exercise', pieceTitle: 'Passage', completedAt: 0,
    mode: 'wait', handFilter: 'both', tempoScale: 1, measureStart: 1,
    measureEnd: 9, totalExpectedNotes: 3, attemptedNotes: 3, correctNotes: 1,
    wrongNotes: 0, missedNotes: 2, timingErrors: 0, accuracyPct: 33, errors: [],
    measureSummaries: [
      { measure: 3, hand: 'rh', correct: 1, timing: 0, missed: 0, wrong: 0 },
      { measure: 6, hand: 'rh', correct: 0, timing: 0, missed: 2, wrong: 0 },
    ],
  };
  expect(suggestedPracticeRange([run], 2, { start: 1, end: 9 })).toEqual({ start: 5, end: 8 });
  expect(suggestedPracticeRange([run], 2, { start: 1, end: 4 })).toEqual({ start: 2, end: 4 });
  expect(suggestedPracticeRange([], 8, { start: 1, end: 9 })).toEqual({ start: 8, end: 9 });
});
