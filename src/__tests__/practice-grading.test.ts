import { expect, test } from 'bun:test';
import type { ScoreNote, TrainingError } from '../types/training';
import { gradePracticePass, summarizePracticeSession } from '../utils/practiceGrading';

const targets: ScoreNote[] = Array.from({ length: 32 }, (_, i) => ({
  id: String(i), midi: 60, measure: Math.floor(i / 4) + 1, beat: i % 4,
  startBeat: i, durationBeats: 1, hand: 'rh',
}));
const meta = {
  id:'one', pieceId:'piece', pieceTitle:'Test piece', completedAt:1,
  mode:'wait' as const, handFilter:'rh' as const, tempoScale:1,
  measureStart:1, measureEnd:8, sessionId:'session', passNumber:1,
  finishReason:'stopped' as const,
};

test('a correct early stop grades only attempted targets and leaves pending targets out', () => {
  expect(gradePracticePass(meta, targets, {}, [])).toBeNull();
  const run = gradePracticePass(meta, targets, { 0: 'hit', 1: 'active', 2: 'pending' }, []);
  expect(run).toMatchObject({ attemptedNotes:1, totalExpectedNotes:32, accuracyPct:100, finishReason:'stopped' });
});

test('loop summaries include complete passes, preserve previous errors, and exclude an unfinished pass', () => {
  const missed: TrainingError = {
    id:'miss', kind:'missed-note', measure:8, beat:1, expectedMidi:[60], hand:'rh', timestampMs:1,
  };
  const lastMeasure = targets.slice(-1);
  const passes = [
    gradePracticePass({ ...meta, passNumber:3 }, lastMeasure, {'31':'hit'}, [])!,
    gradePracticePass({ ...meta, passNumber:2, finishReason:'loop' }, lastMeasure, {'31':'hit'}, [])!,
    gradePracticePass({ ...meta, passNumber:1, finishReason:'loop' }, lastMeasure, {'31':'missed'}, [missed])!,
  ];
  expect(passes[2]).toMatchObject({ attemptedNotes:1, accuracyPct:0, missedNotes:1, errors:[missed] });
  expect(passes[1]).toMatchObject({ attemptedNotes:1, accuracyPct:100, errors:[] });
  expect(summarizePracticeSession(passes)).toEqual({ count:2, last:100, best:100, average:50 });
});
