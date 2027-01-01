import type { ScoreNote } from '../types/training';

interface OnsetMatchOptions {
  notes: readonly ScoreNote[];
  playedPitch: number;
  pressedAt: number;
  window: number;
  pitchOf: (note: ScoreNote) => number;
  timeOf: (note: ScoreNote) => number;
  eligible: (note: ScoreNote) => boolean;
}

/** Group score IDs at the closest eligible onset, without crediting a repeated attack. */
export function matchPracticeOnset(options: OnsetMatchOptions): { notes: ScoreNote[]; delta: number } {
  const { notes, playedPitch, pressedAt, window, pitchOf, timeOf, eligible } = options;
  const candidates = notes.filter((note) => pitchOf(note) === playedPitch && eligible(note));
  let onset: ScoreNote | undefined;
  let delta = Infinity;
  for (const note of candidates) {
    const error = pressedAt - timeOf(note);
    if (Math.abs(error) <= window && Math.abs(error) < Math.abs(delta)) {
      onset = note;
      delta = error;
    }
  }
  if (!onset) return { notes: [], delta };
  const beat = onset.startBeat;
  return { notes: candidates.filter((note) => Math.abs(note.startBeat - beat) <= 1e-6), delta };
}
