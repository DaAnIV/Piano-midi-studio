import type {
  DeviceSoundPreset,
  MidiOutSoundPreset,
  RecordedMidiEvent,
  RecordingTake,
  SoundPresetId,
  VelocityCurve,
} from '../types/midi';

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export const DEVICE_SOUND_PRESETS: DeviceSoundPreset[] = [
  {
    id: 'yamaha-c5',
    name: 'Yamaha C5 Grand',
    description:
      'Multi-sampled concert grand with balanced open-lid projection and sympathetic string resonance.',
    usesSamples: true,
  },
  {
    id: 'mellow-grand',
    name: 'Mellow Grand',
    description:
      'Intimate felt-voiced concert grand with softened upper harmonics and a gentler hammer attack.',
    usesSamples: true,
  },
  {
    id: 'bright-stage',
    name: 'Bright Stage',
    description:
      'Cutting live-stage concert grand with crisp upper-mid presence and sparkling dynamic bite.',
    usesSamples: true,
  },
  {
    id: 'electric-piano',
    name: 'Electric Piano',
    description:
      'Warm vintage tine-and-bell electric piano synthesizer with gentle tremolo and full half-damper support.',
    usesSamples: false,
  },
];

export function getDeviceSoundPreset(id: SoundPresetId): DeviceSoundPreset {
  return DEVICE_SOUND_PRESETS.find((p) => p.id === id) ?? DEVICE_SOUND_PRESETS[0];
}

export const MIDI_OUT_SOUNDS: MidiOutSoundPreset[] = [
  { program: 0, name: 'Acoustic Grand Piano', category: 'Piano' },
  { program: 1, name: 'Bright Acoustic Piano', category: 'Piano' },
  { program: 2, name: 'Electric Grand Piano', category: 'Piano' },
  { program: 3, name: 'Honky-Tonk Piano', category: 'Piano' },
  { program: 4, name: 'Rhodes Electric Piano (EP 1)', category: 'Electric Piano' },
  { program: 5, name: 'DX Electric Piano (EP 2)', category: 'Electric Piano' },
  { program: 6, name: 'Harpsichord', category: 'Keys & Organ' },
  { program: 7, name: 'Clavinet', category: 'Keys & Organ' },
  { program: 8, name: 'Celesta', category: 'Keys & Organ' },
  { program: 11, name: 'Vibraphone', category: 'Keys & Organ' },
  { program: 16, name: 'Drawbar Organ', category: 'Keys & Organ' },
  { program: 18, name: 'Rock Organ', category: 'Keys & Organ' },
  { program: 19, name: 'Church Pipe Organ', category: 'Keys & Organ' },
  { program: 20, name: 'Reed Organ', category: 'Keys & Organ' },
  { program: 24, name: 'Acoustic Guitar (Nylon)', category: 'Strings & Pads' },
  { program: 48, name: 'String Ensemble 1', category: 'Strings & Pads' },
  { program: 49, name: 'Slow String Ensemble', category: 'Strings & Pads' },
  { program: 52, name: 'Choir Aahs', category: 'Strings & Pads' },
  { program: 88, name: 'New Age Pad', category: 'Strings & Pads' },
  { program: 89, name: 'Warm Pad', category: 'Strings & Pads' },
];

export function getMidiSoundName(program: number): string {
  const found = MIDI_OUT_SOUNDS.find((s) => s.program === program);
  return found ? found.name : `Program ${program + 1}`;
}

export function midiToNoteName(note: number): string {
  const clamped = Math.max(0, Math.min(127, Math.round(note)));
  const octave = Math.floor(clamped / 12) - 1;
  return `${NOTE_NAMES[clamped % 12]}${octave}`;
}

export function midiToFreq(note: number, a4Hz = 440): number {
  return a4Hz * Math.pow(2, (note - 69) / 12);
}

export function applyVelocityCurve(velocity: number, curve: VelocityCurve): number {
  if (velocity <= 0) return 0;
  const norm = Math.max(1, Math.min(127, velocity)) / 127;
  let shaped = norm;
  switch (curve) {
    case 'soft':
      shaped = Math.pow(norm, 0.72);
      break;
    case 'heavy':
      shaped = Math.pow(norm, 1.45);
      break;
    case 'fixed':
      return 96;
    case 'normal':
    default:
      shaped = norm;
      break;
  }
  return Math.max(1, Math.min(127, Math.round(shaped * 127)));
}

export function formatTimeMs(ms: number): string {
  const safe = Math.max(0, ms);
  const totalSeconds = Math.floor(safe / 1000);
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  const tenths = Math.floor((safe % 1000) / 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

export function describeMidiMessage(data: Uint8Array | number[]): string {
  const status = data[0] ?? 0;
  const cmd = status & 0xf0;
  const ch = (status & 0x0f) + 1;
  const d1 = data[1] ?? 0;
  const d2 = data[2] ?? 0;

  switch (cmd) {
    case 0x90:
      return d2 > 0
        ? `Note On  ${midiToNoteName(d1).padEnd(4)} vel ${String(d2).padStart(3)} (ch ${ch})`
        : `Note Off ${midiToNoteName(d1).padEnd(4)} vel   0 (ch ${ch})`;
    case 0x80:
      return `Note Off ${midiToNoteName(d1).padEnd(4)} vel ${String(d2).padStart(3)} (ch ${ch})`;
    case 0xb0: {
      const ccLabel =
        d1 === 64
          ? 'Damper'
          : d1 === 66
            ? 'Sostenuto'
            : d1 === 67
              ? 'Soft'
              : d1 === 123
                ? 'All Notes Off'
                : `CC ${d1}`;
      return `CC ${String(d1).padStart(3)} [${ccLabel}] = ${String(d2).padStart(3)} (ch ${ch})`;
    }
    case 0xc0:
      return `Program ${String(d1 + 1).padStart(3, '0')} [${getMidiSoundName(d1)}] (ch ${ch})`;
    case 0xe0:
      return `Pitch Bend ${((d2 << 7) | d1) - 8192} (ch ${ch})`;
    default:
      return `MIDI ${Array.from(data)
        .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
        .join(' ')}`;
  }
}

/**
 * Parses a standard Apple / MIDI Association BLE-MIDI 1.0 packet into
 * individual raw MIDI messages (supporting timestamps & running status).
 */
export function parseBleMidiPacket(dataView: DataView): Uint8Array[] {
  const messages: Uint8Array[] = [];
  const len = dataView.byteLength;
  if (len < 3) return messages;

  let i = 1; // byte 0 is header (high timestamp bits)
  let runningStatus = 0;

  while (i < len) {
    let b = dataView.getUint8(i);

    // Skip timestamp byte(s) where MSB is 1
    if (b & 0x80) {
      i++;
      if (i >= len) break;
      b = dataView.getUint8(i);
    }

    // Status byte
    if (b & 0x80) {
      // System Real-Time (1 byte)
      if (b >= 0xf8) {
        messages.push(new Uint8Array([b]));
        i++;
        continue;
      }
      // SysEx start: skip until 0xF7
      if (b === 0xf0) {
        i++;
        while (i < len && dataView.getUint8(i) !== 0xf7) {
          i++;
        }
        i++;
        runningStatus = 0;
        continue;
      }
      runningStatus = b;
      i++;
    }

    if (!runningStatus) {
      i++;
      continue;
    }

    const cmd = runningStatus & 0xf0;
    // 2-byte channel messages: Program Change (0xC0), Channel Pressure (0xD0)
    if (cmd === 0xc0 || cmd === 0xd0) {
      if (i < len) {
        messages.push(new Uint8Array([runningStatus, dataView.getUint8(i)]));
        i += 1;
      }
    } else if (cmd >= 0x80 && cmd <= 0xe0) {
      // 3-byte channel messages: Note Off, Note On, Poly Pressure, CC, Pitch Bend
      if (i + 1 < len) {
        messages.push(
          new Uint8Array([runningStatus, dataView.getUint8(i), dataView.getUint8(i + 1)])
        );
        i += 2;
      } else {
        break;
      }
    } else {
      i++;
    }
  }

  return messages;
}

/**
 * Encodes a single 2- or 3-byte MIDI message into a BLE-MIDI 1.0 packet.
 */
export function encodeBleMidiPacket(message: number[]): Uint8Array<ArrayBuffer> {
  const ts = Math.floor(performance.now()) & 0x1fff;
  const header = 0x80 | ((ts >> 7) & 0x3f);
  const timestampLow = 0x80 | (ts & 0x7f);
  const packet = new Uint8Array(new ArrayBuffer(2 + message.length));
  packet[0] = header;
  packet[1] = timestampLow;
  for (let i = 0; i < message.length; i++) {
    packet[2 + i] = message[i] & 0xff;
  }
  return packet;
}

function encodeVarLen(value: number): number[] {
  let v = Math.max(0, Math.floor(value));
  const bytes: number[] = [v & 0x7f];
  v >>= 7;
  while (v > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
    v >>= 7;
  }
  return bytes;
}

/**
 * Generates a Standard MIDI File (SMF Format 0, 480 PPQ @ 120 BPM) Blob
 * preserving all Note On/Off and continuous Half-Damper / Sostenuto / Soft CCs.
 */
export function exportTakeToSmf(take: RecordingTake): Blob {
  const ticksPerQuarter = 480;
  // At 120 BPM: 500,000 us per quarter note -> 0.96 ticks per ms
  const ticksPerMs = ticksPerQuarter / 500;

  const trackBytes: number[] = [];

  // Track Name Meta Event (FF 03)
  const nameBytes = Array.from(new TextEncoder().encode(take.name.slice(0, 64)));
  trackBytes.push(0x00, 0xff, 0x03, ...encodeVarLen(nameBytes.length), ...nameBytes);

  // Set Tempo Meta Event (120 BPM = 500,000 microseconds = 0x07A120)
  trackBytes.push(0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20);

  const sorted = [...take.events].sort((a, b) => a.t - b.t);
  let lastTick = 0;

  for (const ev of sorted) {
    const tick = Math.round(ev.t * ticksPerMs);
    const delta = Math.max(0, tick - lastTick);
    lastTick = tick;

    trackBytes.push(...encodeVarLen(delta));
    const cmd = ev.status & 0xf0;
    if (cmd === 0xc0 || cmd === 0xd0) {
      trackBytes.push(ev.status, ev.data1 & 0x7f);
    } else {
      trackBytes.push(ev.status, ev.data1 & 0x7f, ev.data2 & 0x7f);
    }
  }

  // End of Track Meta Event
  trackBytes.push(0x00, 0xff, 0x2f, 0x00);

  const trackLen = trackBytes.length;
  const header = [
    0x4d, 0x54, 0x68, 0x64, // "MThd"
    0x00, 0x00, 0x00, 0x06, // header length = 6
    0x00, 0x00, // Format 0
    0x00, 0x01, // 1 track
    (ticksPerQuarter >> 8) & 0xff,
    ticksPerQuarter & 0xff,
    0x4d, 0x54, 0x72, 0x6b, // "MTrk"
    (trackLen >>> 24) & 0xff,
    (trackLen >>> 16) & 0xff,
    (trackLen >>> 8) & 0xff,
    trackLen & 0xff,
  ];

  const fileBytes = new Uint8Array(header.length + trackBytes.length);
  fileBytes.set(header, 0);
  fileBytes.set(trackBytes, header.length);

  return new Blob([fileBytes], { type: 'audio/midi' });
}

/**
 * Expressive 14-second audition etude demonstrating:
 * 1) Sostenuto bass pedal capture (CC 66) under crisp staccato treble chords
 * 2) Continuous Half-Damper pedal sweep (CC 64 gliding through 15%-80% zone)
 * 3) Una Corda Soft pedal (CC 67) closing cadence
 */
export function createDemoEtude(): RecordingTake {
  const events: RecordedMidiEvent[] = [];

  const note = (startMs: number, durationMs: number, midi: number, vel: number) => {
    events.push({ t: startMs, status: 0x90, data1: midi, data2: vel });
    events.push({ t: startMs + durationMs, status: 0x80, data1: midi, data2: 0 });
  };

  const cc = (t: number, num: number, val: number) => {
    events.push({ t, status: 0xb0, data1: num, data2: Math.max(0, Math.min(127, Math.round(val))) });
  };

  // Reset pedals
  cc(0, 64, 0);
  cc(0, 66, 0);
  cc(0, 67, 0);

  // Section 1 (0 - 5200ms): Deep Db1 + Db2 octave captured by Sostenuto (CC 66)
  note(120, 420, 37, 86); // C#2 / Db2
  note(140, 400, 49, 80); // C#3 / Db3
  cc(260, 66, 127); // Engage Sostenuto while bass octave is held

  // Crisp dry upper chords while bass rings via Sostenuto
  const phrase1: Array<[number, number[], number]> = [
    [760, [65, 68, 73], 64],
    [1220, [63, 68, 72], 58],
    [1680, [61, 65, 68], 62],
    [2150, [65, 68, 73], 68],
    [2620, [68, 73, 77], 74],
    [3200, [66, 70, 75], 66],
    [3780, [65, 68, 73], 60],
  ];
  for (const [t, chord, vel] of phrase1) {
    chord.forEach((m, idx) => note(t + idx * 24, 240, m, vel));
  }
  cc(4800, 66, 0); // Release Sostenuto

  // Section 2 (5200 - 10200ms): Lush arpeggio with continuous Half-Damper sweep
  cc(5150, 64, 120); // Full damper
  const arp = [44, 51, 56, 60, 63, 68, 72, 75, 72, 68, 63, 60];
  arp.forEach((m, i) => note(5250 + i * 190, 260, m, 68 + (i % 4) * 6));

  // Smooth Half-Damper feathering sweep through 15%-80% zone
  const sweepPoints: Array<[number, number]> = [
    [7600, 112],
    [7850, 92],
    [8100, 74],
    [8350, 58],
    [8600, 46],
    [8900, 68],
    [9200, 98],
    [9700, 42],
    [10100, 0],
  ];
  for (const [t, v] of sweepPoints) {
    cc(t, 64, v);
  }

  // Section 3 (10400 - 13800ms): Warm Una Corda Soft + Half-Damper final DbMaj9 cadence
  cc(10300, 67, 127); // Engage Una Corda Soft
  cc(10450, 64, 88); // Half-to-full resonant damper
  [37, 49, 56, 61, 63, 65, 68, 73].forEach((m, idx) => {
    note(10550 + idx * 95, 1600, m, 52 + idx * 2);
  });
  cc(13200, 64, 38);
  cc(13700, 64, 0);
  cc(13800, 67, 0);

  events.sort((a, b) => a.t - b.t);

  return {
    id: 'demo-etude-grand',
    name: 'Concert Grand Dual-Pedal & Half-Damper Etude',
    createdAt: Date.now(),
    durationMs: 14100,
    events,
  };
}
