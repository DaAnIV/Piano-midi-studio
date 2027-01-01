import type { RecordedMidiEvent } from '../types/midi';
import { PracticeClock } from './practiceClock';

export interface PlaybackClock {
  now(): number;
  setTimer(run: () => void, delay: number): number;
  clearTimer(id: number): void;
}

export const systemPlaybackClock: PlaybackClock = {
  now: () => performance.now(),
  setTimer: (run, delay) => window.setTimeout(run, delay),
  clearTimer: (id) => window.clearTimeout(id),
};

interface PlaybackOptions {
  events: readonly RecordedMidiEvent[];
  firstEvent: number;
  eventLimit: number;
  position: number;
  startAt: number;
  end: number;
  rate: number;
  tailMs: number;
  schedule: (event: RecordedMidiEvent, deadline: number) => void;
  present: (event: RecordedMidiEvent) => void;
  finish: (deadline: number) => void;
}

export function schedulePlayback(options: PlaybackOptions, clock = systemPlaybackClock) {
  const { events, eventLimit, schedule, present, finish } = options;
  // The same piecewise clock can measure recording milliseconds instead of score beats.
  const timeline = new PracticeClock(options.position, options.startAt, 1 / options.rate);
  const lookahead = 85;
  let scheduled = options.firstEvent;
  let presented = scheduled;
  let queuedThrough = options.startAt;
  let timer: number | null = null;
  let cancelled = false;

  function pump(canFinish = true) {
    if (cancelled) return;
    const now = clock.now();
    const horizon = now + lookahead;
    while (!cancelled && scheduled < eventLimit && timeline.deadline(events[scheduled].t) <= horizon) {
      const event = events[scheduled++];
      queuedThrough = timeline.deadline(event.t);
      schedule(event, queuedThrough);
    }
    while (!cancelled && presented < scheduled && timeline.deadline(events[presented].t) <= now) {
      present(events[presented++]);
    }
    if (cancelled) return;
    const finishAt = timeline.deadline(options.end) + options.tailMs;
    if (canFinish && now >= finishAt && presented === eventLimit) {
      cancelled = true;
      finish(finishAt);
      return;
    }
    const nextSchedule = scheduled < eventLimit ? timeline.deadline(events[scheduled].t) - lookahead : Infinity;
    const nextPresent = presented < scheduled ? timeline.deadline(events[presented].t) : Infinity;
    const nextFinish = presented === eventLimit || finishAt > now ? finishAt : Infinity;
    timer = clock.setTimer(() => pump(), Math.max(1, Math.min(nextSchedule, nextPresent, nextFinish) - clock.now()));
  }

  pump(false);
  return {
    position: () => Math.min(options.end, Math.max(options.position, timeline.beatAt(clock.now()))),
    setRate(rate: number) {
      if (cancelled || !Number.isFinite(rate) || rate <= 0) return;
      // Finish the short hardware/audio queue as submitted, then change future deadlines.
      timeline.setTempo(1 / rate, Math.max(clock.now(), queuedThrough));
      if (timer !== null) clock.clearTimer(timer);
      pump();
    },
    cancel() {
      cancelled = true;
      if (timer !== null) clock.clearTimer(timer);
    },
  };
}
