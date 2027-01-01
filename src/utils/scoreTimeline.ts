import type { ScoreMeasure, TrainingPiece } from '../types/training';

interface MeasureDraft {
  beats: number;
  beatType: number;
  playedQuarters: number;
  implicit: boolean;
  fullRest: boolean;
}

/** Convert measured spans to one continuous axis in the first meter's beat unit. */
export function buildScoreTimeline(drafts: readonly MeasureDraft[], firstBeatType: number): ScoreMeasure[] {
  let startBeat = 0;
  return drafts.map((draft, index) => {
    const nominalQuarters = draft.beats * 4 / draft.beatType;
    const partial = (draft.implicit || (index === 0 && !draft.fullRest)) && draft.playedQuarters > 0;
    const quarters = partial ? draft.playedQuarters : Math.max(nominalQuarters, draft.playedQuarters);
    const endBeat = startBeat + quarters * firstBeatType / 4;
    const measure = { startBeat, endBeat, beats: draft.beats, beatType: draft.beatType };
    startBeat = endBeat;
    return measure;
  });
}

export function measureTiming(piece: TrainingPiece, measure: number): ScoreMeasure {
  const index = Math.max(0, Math.min(piece.totalMeasures, measure - 1));
  const explicit = piece.measureTimeline?.[index];
  if (explicit) return explicit;
  const beats = Math.max(1, piece.timeSignatureBeats);
  const startBeat = piece.measureTimeline?.at(-1)?.endBeat ?? index * beats;
  return { startBeat, endBeat: startBeat + beats, beats, beatType: piece.timeSignatureBeatType };
}

export function measureAtBeat(piece: TrainingPiece, beat: number): number {
  if (!piece.measureTimeline?.length) {
    return Math.max(1, Math.min(piece.totalMeasures, Math.floor(beat / Math.max(1, piece.timeSignatureBeats)) + 1));
  }
  let lo = 0;
  let hi = piece.measureTimeline.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (piece.measureTimeline[mid].endBeat <= beat + 1e-8) lo = mid + 1;
    else hi = mid;
  }
  return Math.min(piece.totalMeasures, lo + 1);
}

export function beatInMeasure(piece: TrainingPiece, beat: number): number {
  const measure = measureTiming(piece, measureAtBeat(piece, beat));
  return 1 + (beat - measure.startBeat) * measure.beatType / piece.timeSignatureBeatType;
}

export function nextMeasurePulse(piece: TrainingPiece, beat: number): number {
  const index = measureAtBeat(piece, beat);
  const measure = measureTiming(piece, index);
  const pulse = piece.timeSignatureBeatType / measure.beatType;
  const next = measure.startBeat + Math.max(0, Math.ceil((beat - measure.startBeat) / pulse - 1e-8)) * pulse;
  return next < measure.endBeat - 1e-8 ? next : measure.endBeat;
}
