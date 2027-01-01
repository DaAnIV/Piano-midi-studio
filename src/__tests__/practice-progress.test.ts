import { expect, test } from 'bun:test';
import type { PracticeRunRecord, ScoreNote } from '../types/training';
import { gradePracticePass } from '../utils/practiceGrading';
import {
  createPracticeDuration,
  localPracticeDay,
  practiceMeasureAccuracy,
  retainPracticeSummaries,
  summarizeMeasures,
} from '../utils/practiceProgress';

const run: PracticeRunRecord = {
  id: 'pass', pieceId: 'score', pieceTitle: 'Practice summary fixture', completedAt: 0,
  mode: 'tempo', handFilter: 'both', tempoScale: 0.8, measureStart: 1,
  measureEnd: 4, totalExpectedNotes: 4, attemptedNotes: 2, correctNotes: 1,
  wrongNotes: 0, missedNotes: 0, timingErrors: 1, accuracyPct: 85,
  measureSummaries: [{ measure: 1, hand: 'rh', correct: 1, timing: 1, missed: 0, wrong: 0 }],
  attemptedTargetIds: ['a', 'b'], errors: [],
};

test('older passes keep per-piece progress when detailed events are pruned', () => {
  const oldOther = { ...run, id: 'another', pieceId: 'different' };
  const all = Array.from({ length: 51 }, (_, index) => ({ ...run, id: String(index), completedAt: index }));
  const kept = retainPracticeSummaries([oldOther, ...all]);
  expect(kept).toHaveLength(52);
  const old = kept.find(item => item.id === '0')!;
  expect(old.detailsPruned).toBe(true);
  expect(old.attemptedTargetIds).toBeUndefined();
  expect(old.accuracyPct).toBe(85);
  expect(old.measureSummaries).toEqual(run.measureSummaries);
  expect(kept.find(item => item.id === 'another')?.detailsPruned).toBeUndefined();
  expect(kept.find(item => item.id === '50')?.attemptedTargetIds).toEqual(['a', 'b']);
});

test('measure progress scopes by hand and omits unattempted targets', () => {
  const notes: ScoreNote[] = [
    { id: 'a', measure: 1, hand: 'rh', startBeat: 0, beat: 1, durationBeats: 1, midi: 60 },
    { id: 'b', measure: 1, hand: 'lh', startBeat: 1, beat: 2, durationBeats: 1, midi: 52 },
    { id: 'c', measure: 2, hand: 'rh', startBeat: 4, beat: 1, durationBeats: 1, midi: 64 },
  ];
  const pass = gradePracticePass(run, notes, { a: 'late', b: 'missed' }, [{
    id: 'err', kind: 'wrong-note', measure: 1, beat: 2, hand: 'lh', playedMidi: 50, expectedMidi: [52], timestampMs: 100,
  }])!;
  expect(summarizeMeasures([pass], 'rh')).toEqual([{ measure: 1, hand: 'rh', correct: 0, timing: 1, missed: 0, wrong: 0 }]);
  const [bar] = summarizeMeasures([pass, pass], 'both');
  expect(bar).toEqual({ measure: 1, hand: 'both', correct: 0, timing: 2, missed: 2, wrong: 2 });
  expect(practiceMeasureAccuracy(bar)).toBe(28);
});

test('active time splits across midnight and never counts a pause twice', () => {
  const midnight = new Date(2026, 6, 4).getTime();
  let monotonic = 0;
  let wall = midnight - 1000;
  const duration = createPracticeDuration(() => monotonic, () => wall);
  duration.start();
  monotonic += 1500;
  wall += 1500;
  duration.pause();
  duration.pause();
  monotonic += 12000;
  wall += 12000;
  duration.start();
  monotonic += 2000;
  wall += 2000;
  expect(duration.take()).toEqual([
    { day: localPracticeDay(midnight - 1000), milliseconds: 1000 },
    { day: localPracticeDay(midnight), milliseconds: 2500 },
  ]);
  expect(duration.take()).toEqual([]);
});
