import type { TrainingError } from '../types/training';

interface PracticeErrorGroup {
  key: string;
  measure: number;
  beat: number;
  events: TrainingError[];
  expected: Set<number>;
  played: Set<number>;
}

export function groupPracticeErrors(errors: readonly TrainingError[]): PracticeErrorGroup[] {
  const groups = new Map<string, PracticeErrorGroup>();
  for (const error of errors) {
    const beat = Number(error.beat.toFixed(6));
    const key = `${error.measure}:${beat}`;
    let group = groups.get(key);
    if (!group) {
      group = { key, measure: error.measure, beat, events: [], expected: new Set(), played: new Set() };
      groups.set(key, group);
    }
    group.events.push(error);
    for (const pitch of error.expectedMidi) group.expected.add(pitch);
    if (error.playedMidi !== undefined) group.played.add(error.playedMidi);
  }
  return Array.from(groups.values());
}
