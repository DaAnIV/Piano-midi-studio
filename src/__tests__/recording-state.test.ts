import { expect, test } from 'bun:test';
import { exportTakeToSmf } from '../utils/midiProtocol';
import { pedalSnapshot, restoreRecordingState } from '../utils/recordingState';

const note = (t: number, data1: number, data2: number) => ({ t, status: data2 > 0 ? 0x90 : 0x80, data1, data2 });
const cc = (t: number, data1: number, data2: number) => ({ t, status: 0xb0, data1, data2 });

test('seek recreates captured, damped, and physically held notes without consuming boundary events', () => {
  const events = [
    note(0, 60, 90),
    cc(10, 66, 127),
    note(20, 60, 0),
    cc(30, 64, 48),
    note(40, 62, 85),
    note(50, 62, 0),
    note(60, 65, 75),
    cc(70, 67, 41),
    note(100, 65, 0),
    cc(110, 64, 0),
    cc(120, 66, 0),
  ];
  const first = restoreRecordingState(events, 100, true);
  expect(first.prelude).toEqual([
    cc(100, 67, 41), cc(100, 64, 48),
    note(100, 60, 90), cc(100, 66, 127), note(100, 60, 0),
    note(100, 62, 85), note(100, 62, 0), note(100, 65, 75),
  ]);
  expect(events[first.next]).toEqual(note(100, 65, 0));
  expect(restoreRecordingState(events, 130, true).prelude).toEqual([cc(130, 67, 41)]);
  expect(restoreRecordingState(events, 100, true)).toEqual(first);
  expect(restoreRecordingState(events, 0, true)).toEqual({ next: 0, prelude: [] });
  expect(restoreRecordingState(events, 100, false).prelude).not.toContainEqual(note(100, 62, 85));
});

test('releasing sostenuto transfers released notes to sustain when the damper remains raised', () => {
  const events = [note(0, 60, 70), cc(1, 66, 127), note(2, 60, 0), cc(3, 64, 80), cc(4, 66, 0)];
  expect(restoreRecordingState(events, 5, true).prelude).toEqual([
    cc(5, 64, 80), note(5, 60, 70), note(5, 60, 0),
  ]);
});

test('recording starts with continuous pedal values and omits pedals already released', () => {
  const live = new Map<64 | 66 | 67, number>([[64, 46], [66, 0], [67, 23]]);
  const initial = pedalSnapshot(live);
  live.set(64, 0);
  expect(initial).toEqual([cc(0, 64, 46), cc(0, 67, 23)]);
  expect(pedalSnapshot(live)).toEqual([cc(0, 67, 23)]);
});

test('MIDI export puts initial half sustain before the first attack at zero delta', async () => {
  const events = [...pedalSnapshot(new Map([[64, 46]])), note(0, 60, 80)];
  const file = exportTakeToSmf({ id: 'snapshot', name: 'Snapshot', createdAt: 0, durationMs: 300, events });
  const bytes = Buffer.from(await file.arrayBuffer());
  expect(bytes.includes(Buffer.from([0, 0xb0, 64, 46, 0, 0x90, 60, 80]))).toBe(true);
});
