import { expect, test } from 'bun:test';
import type { RecordedMidiEvent, RecordingTake } from '../types/midi';
import { exportTakeToSmf } from '../utils/midiProtocol';
import { overdubTake, recordingTracks, takePlaybackEvents } from '../utils/recordingTracks';

const marker = (t: number, status: number, data1: number, data2: number): RecordedMidiEvent =>
  ({ t, status, data1, data2 });

const original: RecordingTake = {
  id: 'take-original', name: 'Overdub fixture', createdAt: 0, durationMs: 1200,
  events: [marker(0, 144, 60, 70), marker(200, 176, 64, 90), marker(600, 128, 60, 0), marker(900, 176, 64, 0)],
};

const second = [
  marker(250, 144, 60, 80), marker(300, 176, 64, 100),
  marker(750, 128, 60, 0), marker(800, 176, 64, 0),
];

test('an overdub preserves the original at its shared timeline coordinates', () => {
  const take = overdubTake(original, second, 800);
  expect(take.version).toBe(2);
  expect(take.durationMs).toBe(1200);
  expect(recordingTracks(take).map(track => track.events)).toEqual([recordingTracks(original)[0].events, second]);
  expect(takePlaybackEvents(take)).toEqual([
    marker(0, 144, 60, 70), marker(200, 176, 64, 90), marker(300, 176, 64, 100),
    marker(750, 128, 60, 0), marker(800, 176, 64, 90), marker(900, 176, 64, 0),
  ]);
});

test('each mute exposes the other complete part and MIDI keeps track boundaries', async () => {
  const take = overdubTake(original, second, 1200);
  if (take.version !== 2) throw new Error('Expected an overdub take.');
  const [first, last] = take.tracks;
  expect(takePlaybackEvents({ ...take, tracks: [{ ...first, muted: true }, last] })).toEqual(second);
  expect(takePlaybackEvents({ ...take, tracks: [first, { ...last, muted: true }] })).toEqual(first.events);
  const exported = new DataView(await exportTakeToSmf(take).arrayBuffer());
  expect(exported.getUint16(8)).toBe(1);
  expect(exported.getUint16(10)).toBe(2);
  expect(new DataView(await exportTakeToSmf(original).arrayBuffer()).getUint16(8)).toBe(0);
});
