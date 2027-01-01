export interface TakeLoop {
  takeId: string;
  startMs: number;
  endMs: number;
  enabled: boolean;
}

export function validateTakeLoop(loop: TakeLoop, durationMs: number) {
  return Number.isFinite(loop.startMs) && Number.isFinite(loop.endMs)
    && loop.startMs >= 0 && loop.endMs <= durationMs && loop.startMs < loop.endMs;
}
