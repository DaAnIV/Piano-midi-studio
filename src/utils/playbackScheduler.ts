import type { RecordedMidiEvent } from '../types/midi';

export interface PlaybackClock {
  now(): number;
  setTimer(run: () => void, delay: number): number;
  clearTimer(id: number): void;
}

const systemClock: PlaybackClock = {
  now: () => performance.now(),
  setTimer: (run, delay) => window.setTimeout(run, delay),
  clearTimer: (id) => window.clearTimeout(id),
};

interface PlaybackOptions {
  events: readonly RecordedMidiEvent[];
  firstEvent: number;
  origin: number;
  finishAt: number;
  schedule: (event: RecordedMidiEvent, deadline: number) => void;
  present: (event: RecordedMidiEvent) => void;
  finish: () => void;
}

export function schedulePlayback(options: PlaybackOptions, clock = systemClock): () => void {
  const { events, origin, finishAt, schedule, present, finish } = options;
  const lookahead = 85;
  let scheduled = options.firstEvent;
  let presented = scheduled;
  let timer: number | null = null;
  let cancelled = false;

  function pump() {
    if (cancelled) return;
    const now = clock.now();
    const horizon = now + lookahead;
    while (!cancelled && scheduled < events.length && origin + events[scheduled].t <= horizon) {
      const event = events[scheduled++];
      schedule(event, origin + event.t);
    }
    while (!cancelled && presented < scheduled && origin + events[presented].t <= now) {
      present(events[presented++]);
    }
    if (cancelled) return;
    if (now >= finishAt && presented === events.length) {
      cancelled = true;
      finish();
      return;
    }
    const nextSchedule = scheduled < events.length ? origin + events[scheduled].t - lookahead : Infinity;
    const nextPresent = presented < scheduled ? origin + events[presented].t : Infinity;
    timer = clock.setTimer(pump, Math.max(1, Math.min(nextSchedule, nextPresent, finishAt > now ? finishAt : Infinity) - clock.now()));
  }

  pump();
  return () => {
    cancelled = true;
    if (timer !== null) clock.clearTimer(timer);
  };
}
