import type { KeyboardVisualState } from '../types/midi';

export function liveChordSignature(states: readonly KeyboardVisualState[]) {
  let bass: number | null = null;
  let pitchClasses = 0;
  for (const state of states) {
    for (const notes of [state.activeNotes, state.sustainNotes, state.sostenutoNotes]) {
      for (const note of notes) {
        bass = bass === null ? note : Math.min(bass, note);
        pitchClasses |= 1 << (note % 12);
      }
    }
  }
  return { bass, pitchClasses };
}
