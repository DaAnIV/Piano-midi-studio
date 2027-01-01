import type { TrainingPiece } from '../types/training';

const KEY = 'concert_midi_studio_practice_positions_v1';

export function loadPracticePositions(): Map<string, number> {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    if (!Array.isArray(data)) return new Map();
    return new Map(data.filter((entry): entry is [string, number] =>
      Array.isArray(entry) && typeof entry[0] === 'string' &&
      typeof entry[1] === 'number' && Number.isFinite(entry[1]) && entry[1] >= 0
    ));
  } catch {
    return new Map();
  }
}

export function storePracticePositions(positions: ReadonlyMap<string, number>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify([...positions]));
  } catch {
    // The selected position still works in this session.
  }
}

export function clampPracticeBeat(piece: TrainingPiece, range: { start: number; end: number }, beat: number) {
  const from = (range.start - 1) * piece.timeSignatureBeats;
  const to = range.end * piece.timeSignatureBeats;
  return Math.max(from, Math.min(to - 0.001, beat));
}
