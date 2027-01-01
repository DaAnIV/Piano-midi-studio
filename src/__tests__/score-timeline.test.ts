import { expect, test } from 'bun:test';
import { STARTER_TRAINING_PIECES } from '../utils/starterPieces';
import { beatInMeasure, buildScoreTimeline, measureAtBeat, measureTiming, nextMeasurePulse } from '../utils/scoreTimeline';
import { trainingPieceToMusicXml } from '../utils/musicXmlSerializer';

const timeline = buildScoreTimeline([
  { beats:4, beatType:4, playedQuarters:1, implicit:true, fullRest:false },
  { beats:4, beatType:4, playedQuarters:4, implicit:false, fullRest:false },
  { beats:6, beatType:8, playedQuarters:3, implicit:false, fullRest:false },
  { beats:6, beatType:8, playedQuarters:0, implicit:false, fullRest:true },
  { beats:3, beatType:4, playedQuarters:3, implicit:false, fullRest:false },
], 4);
const score = {
  ...STARTER_TRAINING_PIECES[0],
  totalMeasures: 5,
  timeSignatureBeats: 4,
  timeSignatureBeatType: 4,
  measureTimeline: timeline,
  notes: [],
};

test('pickup, denominator changes, and a full-bar rest share one cumulative timeline', () => {
  expect(timeline.map((m) => [m.startBeat,m.endBeat])).toEqual([[0,1],[1,5],[5,8],[8,11],[11,14]]);
  expect(measureAtBeat(score, 1)).toBe(2);
  expect(measureAtBeat(score, 4.999)).toBe(2);
  expect(measureAtBeat(score, 5)).toBe(3);
  expect(beatInMeasure(score, 5.5)).toBe(2);
  expect(nextMeasurePulse(score, 5.1)).toBe(5.5);
  expect(nextMeasurePulse(score, 7.9)).toBe(8);
  expect(measureTiming(score, 4).endBeat).toBe(11);
});

test('the same section across full 4/4 bars retains the legacy timing', () => {
  const fixed = { ...score, measureTimeline: undefined };
  expect(measureTiming(fixed, 2).startBeat).toBe(4);
  expect(measureTiming(fixed, 3).endBeat).toBe(12);
  expect(measureAtBeat(fixed, 8)).toBe(3);
  expect(beatInMeasure(fixed, 8)).toBe(1);
});

test('serialization preserves short measures, full rests, and meter changes', () => {
  const xml = trainingPieceToMusicXml(score);
  expect(xml).toContain('<measure number="1" implicit="yes">');
  expect(xml).toContain('<beats>6</beats>\n          <beat-type>8</beat-type>');
  expect(xml).toContain('<beats>3</beats>\n          <beat-type>4</beat-type>');
  expect(xml).toContain('<rest measure="yes"/>\n        <duration>72</duration>');
});
