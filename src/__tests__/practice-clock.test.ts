import { expect, test } from 'bun:test';
import { emitPracticeTicks, PracticeClock } from '../utils/practiceClock';

test('slowing during count-in preserves beat progress and emits every tick once', () => {
  const clock = new PracticeClock(-3, 1000, 500);
  const ticks: number[] = [];
  const emit = (beat: number) => ticks.push(beat);
  let next = emitPracticeTicks(-3, clock.beatAt(1625), 3, emit);
  expect(clock.beatAt(1625)).toBe(-1.75);
  clock.setTempo(1250, 1625);
  expect(clock.beatAt(1625)).toBe(-1.75);
  expect(clock.deadline(0)).toBe(3812.5);
  for (const time of [1700, 2562.5, 3450, 3812.5, 5700, 7000]) {
    next = emitPracticeTicks(next, clock.beatAt(time), 3, emit);
  }
  expect(ticks).toEqual([-3, -2, -1, 0, 1, 2]);
});

test('mid-bar tempo changes preserve passed deadlines and keep visible beats aligned with grading', () => {
  const clock = new PracticeClock(0, 0, 500);
  clock.setTempo(1250, 750);
  expect(clock.beatAt(750)).toBe(1.5);
  expect(clock.deadline(1)).toBe(500);
  expect(clock.deadline(2)).toBe(1375);
  expect(clock.deadline(3)).toBe(2625);
  clock.setTempo(400, 1500);
  const struckAt = clock.deadline(2.5);
  expect(struckAt).toBeCloseTo(1660);
  expect(clock.beatAt(struckAt)).toBeCloseTo(2.5);
  expect(clock.deadline(2)).toBe(1375);
  expect(clock.beatAt(1400)).toBeCloseTo(2.02);
});

test('resuming shifts the wall clock without moving the practice beat or expiring upcoming targets', () => {
  const clock = new PracticeClock(12, 1000, 500);
  const pausedAt = 1850;
  const beat = clock.beatAt(pausedAt);
  const nextDeadline = clock.deadline(14);
  clock.shiftTime(9000);
  expect(clock.beatAt(pausedAt + 9000)).toBeCloseTo(beat);
  expect(clock.deadline(14)).toBe(nextDeadline + 9000);
});
