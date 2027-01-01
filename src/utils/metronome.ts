import { systemPlaybackClock, type PlaybackClock } from './playbackScheduler';
import { PracticeClock } from './practiceClock';

type ScheduleClick = (accent: boolean, deadline: number) => void | (() => void);

export function startMetronome(bpm: number, beatsPerMeasure: number, click: ScheduleClick, clock: PlaybackClock = systemPlaybackClock) {
  const firstBeatAt = clock.now() + 20;
  const timeline = new PracticeClock(0, firstBeatAt, 60000 / bpm);
  let queuedUntil = firstBeatAt;
  let nextBeat = 0;
  let measureStart = 0;
  let measureLength = beatsPerMeasure;
  let pendingMeter: { beat: number; length: number } | null = null;
  let clicks: { deadline: number; cancel: () => void }[] = [];
  let timer: number | undefined;
  let stopped = false;

  const pump = () => {
    if (stopped) return;
    const now = clock.now();
    clicks = clicks.filter(({ deadline }) => now - deadline < 60);
    // A stalled page skips elapsed beats instead of emitting a burst of old clicks.
    nextBeat = Math.max(nextBeat, Math.floor(timeline.beatAt(now)));
    while (timeline.deadline(nextBeat) <= now + 45) {
      if (pendingMeter && nextBeat >= pendingMeter.beat) {
        measureStart = pendingMeter.beat;
        measureLength = pendingMeter.length;
        pendingMeter = null;
      }
      const accent = (nextBeat - measureStart) % measureLength === 0;
      const deadline = timeline.deadline(nextBeat++);
      if (deadline < now - 45) continue;
      queuedUntil = deadline;
      const cancel = click(accent, deadline);
      if (cancel) clicks.push({ deadline, cancel });
    }
    timer = clock.setTimer(pump, Math.max(1, timeline.deadline(nextBeat) - clock.now() - 45));
  };
  pump();
  return {
    setTempo(nextBpm: number) {
      if (stopped || !Number.isFinite(nextBpm) || nextBpm <= 0) return;
      timeline.setTempo(60000 / nextBpm, Math.max(clock.now(), queuedUntil));
      if (timer !== undefined) clock.clearTimer(timer);
      pump();
    },
    setMeter(nextLength: number) {
      if (!Number.isInteger(nextLength) || nextLength < 1) return;
      const previous = pendingMeter?.beat;
      const offset = Math.max(0, nextBeat - measureStart);
      pendingMeter = { beat: previous ?? measureStart + Math.ceil(offset / measureLength) * measureLength, length: nextLength };
    },
    stop() {
      stopped = true;
      if (timer !== undefined) clock.clearTimer(timer);
      for (const { cancel } of clicks) cancel();
      clicks = [];
    },
  };
}
