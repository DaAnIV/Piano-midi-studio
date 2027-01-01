import { expect, test } from 'bun:test';
import JZZ from 'jzz';
import installSmf from 'jzz-midi-smf';
import type { RecordingTake } from '../types/midi';
import { exportTakeToSmf } from '../utils/midiProtocol';
import { parseMidiFile } from '../utils/sheetParsers';

installSmf(JZZ);

const take: RecordingTake = {
  id: 'midi-check', name: 'Café שלום', createdAt: 1, durationMs: 750,
  events: [
    { t: 0, status: 0xb0, data1: 64, data2: 47 },
    { t: 0, status: 0x90, data1: 72, data2: 89 },
    { t: 0, status: 0x91, data1: 48, data2: 73 },
    { t: 125, status: 0xb0, data1: 66, data2: 127 },
    { t: 250, status: 0xb1, data1: 67, data2: 88 },
    { t: 375, status: 0x80, data1: 72, data2: 8 },
    { t: 375, status: 0xb0, data1: 64, data2: 13 },
    { t: 500, status: 0x81, data1: 48, data2: 4 },
    { t: 750, status: 0xb0, data1: 66, data2: 0 },
  ],
};

const expectedEvents = [
  [0, 0xb0, 64, 47], [0, 0x90, 72, 89], [0, 0x91, 48, 73],
  [120, 0xb0, 66, 127], [240, 0xb1, 67, 88],
  [360, 0x80, 72, 8], [360, 0xb0, 64, 13], [480, 0x81, 48, 4], [720, 0xb0, 66, 0],
];

async function readExport(recording: RecordingTake) {
  return new JZZ.MIDI.SMF(await exportTakeToSmf(recording).arrayBuffer());
}

function channelEvents(smf: ReturnType<typeof JZZ.MIDI.SMF>) {
  return Array.from(smf[0]).filter((event) => event.length > 0).map((event) => [event.tt, ...Array.from(event)]);
}

test('JZZ independently reads export timing, same-tick ordering, pedals, channels and UTF-8', async () => {
  const smf = await readExport(take);
  expect(smf.type).toBe(0);
  expect(smf.ppqn).toBe(480);
  expect(smf.validate()).toBeUndefined();
  expect(smf[0][0].getText()).toBe('Café שלום');
  expect(smf[0][1].getBPM()).toBe(120);
  expect(channelEvents(smf)).toEqual(expectedEvents);

  const wrongController = structuredClone(take);
  wrongController.events[0].data1 = 65;
  const wrongTime = structuredClone(take);
  wrongTime.events[3].t = 130;
  for (const changed of [wrongController, wrongTime]) {
    const malformed = await readExport(changed);
    expect(() => expect(channelEvents(malformed)).toEqual(expectedEvents)).toThrow();
  }
});

function makeTrack(events: number[]) {
  const track = Uint8Array.of(0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, events.length, ...events);
  return track;
}

function formatZeroPayload() {
  const header = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 1, 0xe0];
  return Uint8Array.of(...header, ...makeTrack([
    0, 0x90, 72, 89,
    0, 0x91, 48, 85,
    120, 0x90, 72, 80,
    120, 72, 0,
    0x81, 0x70, 72, 0,
    0, 0x81, 48, 4,
    0, 0xff, 0x2f, 0,
  ]));
}

test('explicit format 0 bytes preserve running status, FIFO releases and channel-based hands', () => {
  const payload = formatZeroPayload();
  const smf = new JZZ.MIDI.SMF(payload);
  expect(channelEvents(smf)).toEqual([
    [0, 0x90, 72, 89], [0, 0x91, 48, 85],
    [120, 0x90, 72, 80], [240, 0x90, 72, 0],
    [480, 0x90, 72, 0], [480, 0x81, 48, 4],
  ]);
  const score = parseMidiFile(payload.buffer, 'Overlap fixture.mid');
  expect(score.notes.map(({ midi, startBeat, durationBeats, hand }) => [midi, startBeat, durationBeats, hand])).toEqual([
    [48, 0, 1, 'lh'], [72, 0, 0.5, 'rh'], [72, 0.25, 0.75, 'rh'],
  ]);
});

test('JZZ format 1 retains all meter and tempo events while studio uses the opening values', () => {
  const file = new JZZ.MIDI.SMF(1, 480);
  const directions = new JZZ.MIDI.SMF.MTrk();
  const upper = new JZZ.MIDI.SMF.MTrk();
  const lower = new JZZ.MIDI.SMF.MTrk();
  file.push(directions, upper, lower);
  directions.add(0, JZZ.MIDI.smfBPM(100)).add(0, JZZ.MIDI.smfTimeSignature('3/4'))
    .add(1440, JZZ.MIDI.smfBPM(150)).add(1440, JZZ.MIDI.smfTimeSignature('6/8'));
  upper.add(0, JZZ.MIDI.noteOn(2, 76, 90)).add(480, JZZ.MIDI.noteOff(2, 76));
  lower.add(0, JZZ.MIDI.noteOn(2, 52, 90)).add(960, JZZ.MIDI.noteOff(2, 52));
  const bytes = Uint8Array.from(file.toUint8Array());
  const decoded = new JZZ.MIDI.SMF(bytes);
  expect(Array.from(decoded[0]).filter((event) => event.ff === 0x51).map((event) => [event.tt, event.getBPM()])).toEqual([[0, 100], [1440, 150]]);
  expect(Array.from(decoded[0]).filter((event) => event.ff === 0x58).map((event) => [event.tt, event.getTimeSignature()])).toEqual([[0, [3, 4]], [1440, [6, 8]]]);
  const score = parseMidiFile(bytes.buffer, 'Separate hands.mid');
  expect([score.bpm, score.timeSignatureBeats, score.timeSignatureBeatType]).toEqual([100, 3, 4]);
  expect(score.notes.map(({ midi, hand }) => [midi, hand])).toEqual([[52, 'lh'], [76, 'rh']]);
});

test('ignores an unknown chunk even with a correct track count and rejects a truncated track', () => {
  const payload = formatZeroPayload();
  const unknown = [0x4a, 0x55, 0x4e, 0x4b, 0, 0, 0, 1, 7];
  const counted = Uint8Array.of(...payload.subarray(0, 14), ...unknown, ...payload.subarray(14));
  const incorrectCount = counted.slice();
  incorrectCount[9] = 1;
  incorrectCount[11] = 2;
  expect(new JZZ.MIDI.SMF(counted).validate()).toBeUndefined();
  expect(new JZZ.MIDI.SMF(incorrectCount).validate()?.some((warning) => /track/i.test(warning.toString()))).toBe(true);
  expect(parseMidiFile(counted.buffer, 'Optional chunk.mid').notes).toEqual(
    parseMidiFile(incorrectCount.buffer, 'Legacy optional chunk.mid').notes,
  );
  expect(() => parseMidiFile(counted.slice(0, -2).buffer, 'Truncated.mid')).toThrow(/truncated chunk/i);
  const incompleteNextChunk = Uint8Array.of(...incorrectCount, 0x4d, 0x54);
  expect(() => parseMidiFile(incompleteNextChunk.buffer, 'Truncated header.mid')).toThrow(/truncated chunk header/i);
});

test('reports unsupported file format and SMPTE division explicitly', () => {
  const formatTwo = formatZeroPayload();
  formatTwo[9] = 2;
  expect(() => parseMidiFile(formatTwo.buffer, 'Format two.mid')).toThrow(/format 0 and 1/i);
  const smpte = formatZeroPayload();
  smpte[12] |= 0x80;
  expect(() => parseMidiFile(smpte.buffer, 'SMPTE.mid')).toThrow(/SMPTE/i);
});
