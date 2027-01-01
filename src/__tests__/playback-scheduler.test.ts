import { expect, test } from 'bun:test';
import { ScheduledMidiOutput } from '../services/scheduledMidiOutput';
import { schedulePlayback, type PlaybackClock } from '../utils/playbackScheduler';

test('lookahead keeps deadlines and same-time order through irregular polling and cancels stale callbacks', () => {
  let now = 900;
  let armed: (() => void) | undefined;
  let cleared = false;
  const clock: PlaybackClock = {
    now: () => now,
    setTimer(run) { armed = run; return 1; },
    clearTimer() { cleared = true; },
  };
  const events = [0, 30, 30, 210].map((t, i) => ({ t, status: 0x90, data1: 60 + i, data2: 85 }));
  const scheduled: number[][] = [];
  const presented: number[] = [];
  const cancelled = schedulePlayback({
    events,
    firstEvent: 0,
    origin: 1000,
    finishAt: 1500,
    schedule: (event, deadline) => scheduled.push([event.data1, deadline]),
    present: (event) => presented.push(event.data1),
    finish: () => { throw new Error('Playback should have been cancelled'); },
  }, clock);
  now = 955;
  armed!();
  expect(scheduled).toEqual([[60, 1000], [61, 1030], [62, 1030]]);
  expect(presented).toEqual([]);
  now = 1045;
  armed!();
  expect(presented).toEqual([60, 61, 62]);
  const old = armed!;
  cancelled();
  now = 2000;
  old();
  expect(cleared).toBe(true);
  expect(scheduled).toHaveLength(3);
  expect(presented).toHaveLength(3);
});

test('live input rebuilds queued playback ownership and Stop removes future MIDI', () => {
  let now = 500;
  const queue: { message: number[]; time: number }[] = [];
  const immediate: number[][] = [];
  const output = new ScheduledMidiOutput(
    (message, time) => {
      if (time === undefined) immediate.push(message);
      else queue.push({ message, time });
    },
    () => { queue.length = 0; },
    () => now,
  );
  output.apply('recording', [0x90, 60, 85], 550);
  output.apply('recording', [0x90, 64, 80], 555);
  output.apply('live', [0x90, 60, 90]);
  expect(immediate).toEqual([[0x90, 60, 90]]);
  expect(queue).toEqual([{ message: [0x90, 64, 80], time: 555 }]);
  now = 560;
  queue.length = 0; // Hardware delivered the queued attack.
  output.apply('recording', [0x90, 67, 80], 600);
  output.release('recording');
  expect(queue).toEqual([]);
  expect(immediate).toEqual([[0x90, 60, 90], [0x80, 64, 0]]);
  output.apply('live', [0x80, 60, 0]);
  expect(immediate.at(-1)).toEqual([0x80, 60, 0]);
});
