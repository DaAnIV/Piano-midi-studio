import { expect, test } from 'bun:test';
import { compensatedInputTimestamp, summarizeLatency } from '../utils/latencyCalibration';

test('measured timing uses the median and preserves raw millisecond values', () => {
  const taps = [9, 190, 208, 201, 198, 205, 245, 200];
  const raw = [...taps];
  expect(summarizeLatency(taps)).toEqual({ offset: 201, spread: 236 });
  expect(taps).toEqual(raw);
  expect(compensatedInputTimestamp(1401, 201)).toBe(1200);
  expect(compensatedInputTimestamp(1401, -30)).toBe(1431);
  expect(compensatedInputTimestamp(1401, 900)).toBe(1151);
  expect(compensatedInputTimestamp(1401, Number.NaN)).toBe(1401);
});
