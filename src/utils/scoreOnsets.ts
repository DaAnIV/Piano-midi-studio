import type { ScoreNote } from '../types/training';

export const CHORD_GROUP_TOLERANCE_BEATS = 0.08;

export interface ChordStep {
  startBeat: number;
  measure: number;
  beat: number;
  notes: ScoreNote[];
}

export function buildSteps(notes: ScoreNote[]): ChordStep[] {
  const sorted = notes.toSorted((a, b) => a.startBeat - b.startBeat || a.midi - b.midi);
  const steps: ChordStep[] = [];
  for (const n of sorted) {
    const last = steps[steps.length - 1];
    if (last && Math.abs(n.startBeat - last.startBeat) <= CHORD_GROUP_TOLERANCE_BEATS) {
      last.notes.push(n);
    } else {
      steps.push({
        startBeat: n.startBeat,
        measure: n.measure,
        beat: n.beat,
        notes: [n],
      });
    }
  }
  return steps;
}
