import { measureTiming } from './scoreTimeline';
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

export function storePracticePositions(positions: ReadonlyMap<string, number>): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify([...positions]));
    return true;
  } catch {
    return false;
  }
}

export function restorePracticePositions(current: Map<string, number>, added: ReadonlyMap<string, number>): boolean {
  const merged = new Map(current);
  for (const [id, beat] of added) if (!merged.has(id)) merged.set(id, beat);
  if (!storePracticePositions(merged)) return false;
  for (const [id, beat] of merged) current.set(id, beat);
  return true;
}

export function clampPracticeBeat(piece: TrainingPiece, range: { start: number; end: number }, beat: number) {
  const from = measureTiming(piece, range.start).startBeat;
  const to = measureTiming(piece, range.end).endBeat;
  return Math.max(from, Math.min(to - 0.001, beat));
}

const ACTIVE_SCORE_KEY = 'concert_midi_studio_active_score_v1';

export function loadActiveScore(): string | null {
  try {
    return localStorage.getItem(ACTIVE_SCORE_KEY);
  } catch {
    return null;
  }
}

export function storeActiveScore(pieceId: string): void {
  try {
    localStorage.setItem(ACTIVE_SCORE_KEY, pieceId);
  } catch {
    // The score remains selected in this session.
  }
}
