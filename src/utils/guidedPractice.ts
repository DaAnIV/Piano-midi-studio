import type { PracticeRunRecord } from '../types/training';
import { practiceMeasureAccuracy, summarizeMeasures } from './practiceProgress';

export interface GuidedRange {
  start: number;
  end: number;
}

export function suggestedPracticeRange(
  history: readonly PracticeRunRecord[], measure: number, limit: GuidedRange,
): GuidedRange {
  const weakest = summarizeMeasures(history.slice(0, 8), 'both')
    .filter(bar => bar.measure >= limit.start && bar.measure <= limit.end)
    .sort((a, b) => practiceMeasureAccuracy(a) - practiceMeasureAccuracy(b) ||
      (b.missed + b.wrong + b.timing) - (a.missed + a.wrong + a.timing) || a.measure - b.measure)[0];
  const center = weakest?.measure ?? Math.max(limit.start, Math.min(limit.end, measure));
  const start = Math.max(limit.start, center - (weakest ? 1 : 0));
  return { start, end: Math.min(limit.end, start + 3) };
}

export function guidedPracticeDecision(
  accuracy: number, target: number, speed: number, originalSpeed: number,
): { speed: number; decision: 'repeat' | 'next' } {
  if (accuracy < target) {
    return { speed: Math.max(0.4, Math.round((speed - 0.1) * 100) / 100), decision: 'repeat' };
  }
  if (speed < originalSpeed - 1e-7) {
    return { speed: Math.min(originalSpeed, Math.round((speed + 0.05) * 100) / 100), decision: 'repeat' };
  }
  return { speed, decision: 'next' };
}
