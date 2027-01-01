import type { TrainingPiece } from '../types/training';
import { buildSteps } from './scoreOnsets';
import { measureTiming } from './scoreTimeline';

export const STAND_MIDI_NOTE = 'studio-stand-midi-note';

export interface StandMidiNote {
  key: string;
  pitch: number;
  timestamp: number;
  pressed: boolean;
}

const MAX_LOOKAHEAD_ONSETS = 4;
const MAX_LOOKAHEAD_BEATS = 4;
const CHORD_WINDOW_MS = 480;
const PHRASE_PAUSE_MS = 1400;

export type FollowResult =
  | { status: 'waiting' | 'uncertain' }
  | { status: 'following' | 'complete'; measure: number; beat: number };

export function createStandFollower(piece: TrainingPiece, transpose: number) {
  const steps = buildSteps(piece.notes).map(step => ({
    startBeat: step.startBeat,
    measure: step.measure,
    pitches: new Set(step.notes.map(note => Math.max(21, Math.min(108, note.midi + transpose)))),
  }));
  const held = new Set<string>();
  const partial = new Map<number, { at: number; pitches: Set<number> }>();
  let cursor = 0;
  let tentative: number | null = null;
  let lastAttack = -Infinity;

  function reset(measure: number) {
    const start = measureTiming(piece, measure).startBeat;
    const index = steps.findIndex(step => step.measure >= measure && step.startBeat >= start - 1e-7);
    cursor = index < 0 ? steps.length : index;
    held.clear();
    partial.clear();
    tentative = null;
    lastAttack = -Infinity;
  }

  function accept(index: number): FollowResult {
    const next = steps[index + 1];
    const step = next ?? steps[index];
    cursor = index + 1;
    partial.clear();
    tentative = null;
    return { status: next ? 'following' : 'complete', measure: step.measure, beat: step.startBeat };
  }

  function input(note: StandMidiNote): FollowResult | null {
    if (!note.pressed) {
      held.delete(note.key);
      return null;
    }

    const target = steps[cursor];
    if (!target || held.has(note.key)) return null;
    held.add(note.key);
    if (note.timestamp - lastAttack > PHRASE_PAUSE_MS) {
      partial.clear();
      tentative = null;
    }
    lastAttack = note.timestamp;

    let matchesPitch = false;
    const completed: number[] = [];
    const end = Math.min(cursor + MAX_LOOKAHEAD_ONSETS, steps.length);
    for (let index = cursor; index < end; index++) {
      const step = steps[index];
      if (step.startBeat - target.startBeat > MAX_LOOKAHEAD_BEATS || step.measure > target.measure + 1) break;
      if (!step.pitches.has(note.pitch)) continue;
      matchesPitch = true;
      const previous = partial.get(index);
      const group = previous && note.timestamp - previous.at <= CHORD_WINDOW_MS
        ? previous
        : { at: note.timestamp, pitches: new Set<number>() };
      group.pitches.add(note.pitch);
      if (group.pitches.size === step.pitches.size) {
        completed.push(index);
        partial.delete(index);
      } else {
        partial.set(index, group);
      }
    }

    if (completed.includes(cursor)) return accept(cursor);
    if (target.pitches.has(note.pitch)) return { status: 'waiting' };
    if (completed.length === 1) {
      const [match] = completed;
      if (tentative !== null && match === tentative + 1) return accept(match);
      tentative = match;
      return { status: 'uncertain' };
    }
    if (!matchesPitch || completed.length > 1) {
      tentative = null;
      return { status: 'uncertain' };
    }
    return { status: 'waiting' };
  }

  return { reset, input };
}
