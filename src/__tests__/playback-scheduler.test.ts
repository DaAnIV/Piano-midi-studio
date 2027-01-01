import { expect, test } from 'bun:test';
import { ScheduledMidiOutput } from '../services/scheduledMidiOutput';
import { schedulePlayback, type PlaybackClock } from '../utils/playbackScheduler';
import { validateTakeLoop } from '../utils/takeLoop';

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
  const playback = schedulePlayback({
    events,
    firstEvent: 0,
    eventLimit: events.length,
    position: 0,
    startAt: 1000,
    end: 500,
    rate: 1,
    tailMs: 0,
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
  playback.cancel();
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

test('speed changes preserve submitted deadlines and stretch future events in recording time', () => {
  let now = 1000;
  let armed: (() => void) | undefined;
  const clock: PlaybackClock = {
    now: () => now,
    setTimer(run) { armed = run; return 1; },
    clearTimer() { armed = undefined; },
  };
  const events = [0, 70, 180, 500].map((t, index) => ({ t, status: 0x90, data1: 60 + index, data2: 90 }));
  const submitted: number[][] = [];
  const played: number[] = [];
  let completedAt = 0;
  const playback = schedulePlayback({
    events, firstEvent: 0, eventLimit: 3, position: 0, startAt: now, end: 225,
    rate: 1, tailMs: 0,
    schedule: (event, deadline) => submitted.push([event.data1, deadline]),
    present: (event) => played.push(event.data1),
    finish: (deadline) => { completedAt = deadline; },
  }, clock);
  now = 1020;
  playback.setRate(0.5);
  expect(playback.position()).toBe(20);
  expect(submitted).toEqual([[60, 1000], [61, 1070]]);
  now = 1120;
  armed!();
  expect(playback.position()).toBe(95);
  expect(played).toEqual([60, 61]);
  now = 1300;
  armed!();
  expect(submitted).toEqual([[60, 1000], [61, 1070], [62, 1290]]);
  expect(played).toEqual([60, 61, 62]);
  now = 1380;
  armed!();
  expect(completedAt).toBe(1380);
});

test('loop ranges reject empty, reversed and out-of-bounds selections', () => {
  const loop = { takeId: 'practice-take', startMs: 200, endMs: 900, enabled: true };
  expect(validateTakeLoop(loop, 1200)).toBe(true);
  expect(validateTakeLoop({ ...loop, endMs: 200 }, 1200)).toBe(false);
  expect(validateTakeLoop({ ...loop, endMs: 1230 }, 1200)).toBe(false);
  expect(validateTakeLoop({ ...loop, startMs: -20 }, 1200)).toBe(false);
});
