import type { HandFilter, PracticeDayTime, PracticeMeasureSummary, PracticeRunRecord } from '../types/training';

export const DETAILED_PASSES_PER_PIECE = 50;

export function retainPracticeSummaries(runs: PracticeRunRecord[]): PracticeRunRecord[] {
  const retained = new Map<string, number>();
  return runs.toSorted((a, b) => b.completedAt - a.completedAt).map(run => {
    const count = retained.get(run.pieceId) ?? 0;
    retained.set(run.pieceId, count + 1);
    if (count < DETAILED_PASSES_PER_PIECE || run.detailsPruned || !run.measureSummaries) return run;
    return { ...run, errors: [], attemptedTargetIds: undefined, detailsPruned: true };
  });
}

export function completionLabel(run: PracticeRunRecord): 'Completed' | 'Partial' | 'Unspecified' {
  if (run.finishReason === 'completed' || run.finishReason === 'loop') return 'Completed';
  if (run.finishReason === 'stopped' || run.finishReason === 'interrupted') return 'Partial';
  return 'Unspecified';
}

export function summarizeMeasures(runs: readonly PracticeRunRecord[], hand: HandFilter): PracticeMeasureSummary[] {
  const bars = new Map<number, PracticeMeasureSummary>();
  for (const run of runs) {
    for (const row of run.measureSummaries ?? []) {
      if (hand !== 'both' && row.hand !== hand) continue;
      const previous = bars.get(row.measure) ?? { measure: row.measure, hand, correct: 0, timing: 0, missed: 0, wrong: 0 };
      bars.set(row.measure, {
        ...previous,
        correct: previous.correct + row.correct,
        timing: previous.timing + row.timing,
        missed: previous.missed + row.missed,
        wrong: previous.wrong + row.wrong,
      });
    }
  }
  return Array.from(bars.values()).sort((a, b) => a.measure - b.measure);
}

export function practiceMeasureAccuracy(row: PracticeMeasureSummary): number {
  const total = row.correct + row.timing + row.missed + row.wrong * 0.5;
  return total ? Math.round(100 * (row.correct + row.timing * 0.7) / total) : 0;
}

export function localPracticeDay(value: number): string {
  const date = new Date(value);
  const twoDigits = (number: number) => String(number).padStart(2, '0');
  return `${date.getFullYear()}-${twoDigits(date.getMonth() + 1)}-${twoDigits(date.getDate())}`;
}

export function createPracticeDuration(
  now = () => performance.now(),
  wall = () => Date.now(),
) {
  let segment: { monotonic: number; wall: number } | null = null;
  const days = new Map<string, number>();

  function pause() {
    if (!segment) return;
    const duration = Math.max(0, now() - segment.monotonic);
    const end = segment.wall + duration;
    let cursor = segment.wall;
    while (cursor < end) {
      const date = new Date(cursor);
      const day = localPracticeDay(cursor);
      const midnight = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1).getTime();
      const next = Math.min(end, midnight);
      days.set(day, (days.get(day) ?? 0) + next - cursor);
      cursor = next;
    }
    segment = null;
  }

  return {
    start() {
      segment ??= { monotonic: now(), wall: wall() };
    },
    pause,
    take(): PracticeDayTime[] {
      pause();
      const result = Array.from(days, ([day, duration]) => ({ day, milliseconds: Math.round(duration) }));
      days.clear();
      return result;
    },
  };
}
