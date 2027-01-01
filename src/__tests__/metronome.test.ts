import { expect, test } from 'bun:test';
import { startMetronome } from '../utils/metronome';
import type { PlaybackClock } from '../utils/playbackScheduler';

test('tempo changes retain one accent per bar and stop cancels the remaining click', () => {
  let now = 1000;
  let timerId = 0;
  const timers = new Map<number, { at: number; run: () => void }>();
  const clock: PlaybackClock = {
    now: () => now,
    setTimer(run, delay) {
      const id = ++timerId;
      timers.set(id, { at: now + delay, run });
      return id;
    },
    clearTimer(id) { timers.delete(id); },
  };
  const advance = (until: number) => {
    for (let next = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      next && next[1].at <= until;
      next = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0]) {
      const [id, task] = next;
      timers.delete(id);
      now = task.at;
      task.run();
    }
    now = until;
  };

  const clicks: { accent: boolean; at: number; cancelled: boolean }[] = [];
  const metronome = startMetronome(120, 3, (accent, at) => {
    const click = { accent, at, cancelled: false };
    clicks.push(click);
    return () => { click.cancelled = true; };
  }, clock);
  advance(1300);
  metronome.setTempo(60);
  advance(3700);
  expect(clicks.map((click) => click.accent)).toEqual([true, false, false, true]);
  expect(clicks[1].at).toBe(1740);
  expect(clicks[2].at).toBe(2740);
  metronome.stop();
  advance(8000);
  expect(clicks.length).toBe(4);
  expect(clicks[3].cancelled).toBe(true);
});
