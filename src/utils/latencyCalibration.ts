export const LATENCY_TAP_EVENT = 'studio-latency-tap';
export const LATENCY_OFFSET_LIMIT_MS = 250;

export interface LatencyTap {
  portId: string;
  timestamp: number;
}

export interface LatencyDevice {
  name: string;
  transport: 'usb' | 'bluetooth' | 'virtual';
  portId: string | null;
  offset: number | undefined;
}

export function clampLatencyOffset(value: number): number {
  return Number.isFinite(value) ? Math.max(-LATENCY_OFFSET_LIMIT_MS, Math.min(LATENCY_OFFSET_LIMIT_MS, value)) : 0;
}

export function summarizeLatency(samples: readonly number[]) {
  if (!samples.length) return null;
  const sorted = samples.toSorted((a, b) => a - b);
  const center = Math.floor(sorted.length / 2);
  const median = sorted.length % 2 ? sorted[center] : (sorted[center - 1] + sorted[center]) / 2;
  return {
    offset: Math.round(clampLatencyOffset(median)),
    spread: Math.round(sorted.at(-1)! - sorted[0]),
  };
}

export function compensatedInputTimestamp(timestamp: number, offset: number) {
  return timestamp - clampLatencyOffset(offset);
}
