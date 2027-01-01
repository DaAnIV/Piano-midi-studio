import { describe, expect, test } from 'bun:test';
import { computeDamperTauSeconds } from '../audio/pianoEngine';
import {
  doesPedalMatchIncoming,
  getEffectivePedalSource,
  preparePedalsForSourceMode,
  resizePedalList,
  resolveConfiguredPedalValue,
  resolvePedalValue,
  updatePedalConfig,
} from '../hooks/useDualPedals';
import { buildSteps } from '../hooks/useTrainingSession';
import {
  hasCustomPedalRouting,
  isDedicatedExternalPedalPort,
  isKnownKeyboardPort,
  isSameMidiDeviceName,
  migrateLegacySamePianoThruMode,
  resolveAutoPortRouting,
  shouldSendMidiThru,
  shouldUseSamePianoHandoff,
} from '../services/midiManager';
import {
  HANDOFF_CHANNELS,
  HANDOFF_MUTED_EXPRESSION,
  MidiThruHandoffEngine,
} from '../services/midiThruHandoff';
import type { MidiPortInfo, PedalConfig, RecordingTake } from '../types/midi';
import type { ScoreNote, TrainingPiece } from '../types/training';
import {
  encodeBleMidiPacket,
  exportTakeToSmf,
  parseBleMidiPacket,
} from '../utils/midiProtocol';
import { trainingPieceToMusicXml } from '../utils/musicXmlSerializer';
import { computeMetronomeQuarterBpm, parseMidiFile } from '../utils/sheetParsers';

function buildFormat0TwoChannelMidi(): ArrayBuffer {
  const trackEvents = [
    // Tempo 120 BPM (500,000 us/quarter = 0x07A120)
    0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20,
    // Time sig 4/4
    0x00, 0xff, 0x58, 0x04, 0x04, 0x02, 0x18, 0x08,
    // Key sig: G major (+1 sharp)
    0x00, 0xff, 0x59, 0x02, 0x01, 0x00,
    // Channel 0 (higher treble notes -> RH): E5 (76), G5 (79)
    0x00, 0x90, 76, 90,
    0x83, 0x60, 0x80, 76, 0, // 480 ticks
    0x00, 0x90, 79, 92,
    0x83, 0x60, 0x80, 79, 0,
    // Channel 1 (lower bass notes -> LH): C3 (48), G3 (55)
    0x00, 0x91, 48, 84,
    0x83, 0x60, 0x81, 48, 0,
    0x00, 0x91, 55, 86,
    0x83, 0x60, 0x81, 55, 0,
    // End of track
    0x00, 0xff, 0x2f, 0x00,
  ];
  const header = [
    0x4d, 0x54, 0x68, 0x64,
    0x00, 0x00, 0x00, 0x06,
    0x00, 0x00, // Format 0
    0x00, 0x01, // 1 track
    0x01, 0xe0, // 480 PPQ
    0x4d, 0x54, 0x72, 0x6b,
    (trackEvents.length >>> 24) & 0xff,
    (trackEvents.length >>> 16) & 0xff,
    (trackEvents.length >>> 8) & 0xff,
    trackEvents.length & 0xff,
  ];
  return new Uint8Array([...header, ...trackEvents]).buffer;
}

describe('computeDamperTauSeconds', () => {
  test('handles dry, half-damper, and open zones with register scaling', () => {
    const dryC4 = computeDamperTauSeconds(0.05, true, 1.0, 60);
    const halfLow = computeDamperTauSeconds(0.25, true, 1.0, 60);
    const halfHigh = computeDamperTauSeconds(0.65, true, 1.0, 60);
    const open = computeDamperTauSeconds(0.85, true, 1.0, 60);

    expect(dryC4).toBeGreaterThan(0.05);
    expect(dryC4).toBeLessThan(0.15);
    expect(halfLow).toBeGreaterThan(dryC4);
    expect(halfHigh).toBeGreaterThan(halfLow);
    expect(open).toBe(Infinity);

    // Bass register (C2 = 36) decays slower than Middle C (60)
    const halfBass = computeDamperTauSeconds(0.45, true, 1.0, 36);
    const halfMid = computeDamperTauSeconds(0.45, true, 1.0, 60);
    expect(halfBass).toBeGreaterThan(halfMid);

    // Switch mode (half-damper disabled)
    expect(computeDamperTauSeconds(0.49, false, 1.0, 60)).toBeLessThan(0.2);
    expect(computeDamperTauSeconds(0.5, false, 1.0, 60)).toBe(Infinity);
  });
});

describe('BLE MIDI encode/parse', () => {
  test('round-trips a 3-byte Note On message', () => {
    const encoded = encodeBleMidiPacket([0x90, 64, 100]);
    const parsed = parseBleMidiPacket(new DataView(encoded.buffer));
    expect(parsed.length).toBe(1);
    expect(Array.from(parsed[0])).toEqual([0x90, 64, 100]);
  });

  test('parses multiple messages with running status', () => {
    // Header 0x80, ts 0x81, NoteOn ch1 60 80, running NoteOn 64 90, ts 0x82, NoteOff 60 0
    const raw = new Uint8Array([0x80, 0x81, 0x90, 60, 80, 64, 90, 0x82, 60, 0]);
    const parsed = parseBleMidiPacket(new DataView(raw.buffer));
    expect(parsed.map((m) => Array.from(m))).toEqual([
      [0x90, 60, 80],
      [0x90, 64, 90],
      [0x90, 60, 0],
    ]);
  });
});

describe('SMF export and MIDI parsing', () => {
  test('round-trips exported RecordingTake through parseMidiFile', async () => {
    const take: RecordingTake = {
      id: 't1',
      name: 'Test Take',
      createdAt: 1700000000000,
      durationMs: 1200,
      events: [
        { t: 0, status: 0x90, data1: 60, data2: 90 },
        { t: 500, status: 0x80, data1: 60, data2: 0 },
        { t: 500, status: 0x90, data1: 48, data2: 85 },
        { t: 1000, status: 0x80, data1: 48, data2: 0 },
      ],
    };

    const blob = exportTakeToSmf(take);
    const buffer = await blob.arrayBuffer();
    const piece = parseMidiFile(buffer, 'test-take.mid');

    expect(piece.notes.length).toBe(2);
    expect(piece.notes.map((n) => n.midi)).toEqual([60, 48]);
    expect(piece.bpm).toBe(120);
  });

  test('splits Format-0 two-channel MIDI into RH and LH accurately', () => {
    const buf = buildFormat0TwoChannelMidi();
    const piece = parseMidiFile(buf, 'format0.mid');

    expect(piece.keySignatureFifths).toBe(1);
    expect(piece.analysisNotes).toContain('2-channel hand split');
    expect(piece.notes.filter((n) => n.hand === 'rh').map((n) => n.midi)).toEqual([76, 79]);
    expect(piece.notes.filter((n) => n.hand === 'lh').map((n) => n.midi)).toEqual([48, 55]);
  });
});

describe('computeMetronomeQuarterBpm', () => {
  test('converts simple, dotted compound, and cut-time markings', () => {
    expect(computeMetronomeQuarterBpm(96, 'quarter', 0)).toBe(96);
    expect(computeMetronomeQuarterBpm(52, 'quarter', 1)).toBe(78);
    expect(computeMetronomeQuarterBpm(60, 'half', 0)).toBe(120);
    expect(computeMetronomeQuarterBpm(100, 'eighth', 0)).toBe(50);
  });
});

describe('trainingPieceToMusicXml', () => {
  test('emits valid 2-staff MusicXML with key signature change', () => {
    const piece: TrainingPiece = {
      id: 'p1',
      title: 'Two Bar Study',
      composer: 'Test',
      sourceType: 'builtin',
      keySignatureFifths: 0,
      keySignatureLabel: 'C Major',
      keyChanges: [
        { measure: 1, fifths: 0 },
        { measure: 2, fifths: 2 },
      ],
      timeSignatureBeats: 4,
      timeSignatureBeatType: 4,
      bpm: 88,
      totalMeasures: 2,
      notes: [
        { id: 'n1', midi: 60, measure: 1, beat: 1, startBeat: 0, durationBeats: 2, hand: 'rh' },
        { id: 'n2', midi: 48, measure: 1, beat: 1, startBeat: 0, durationBeats: 4, hand: 'lh' },
        { id: 'n3', midi: 62, measure: 2, beat: 1, startBeat: 4, durationBeats: 4, hand: 'rh' },
      ],
      analysisNotes: '',
      createdAt: 0,
    };

    const xml = trainingPieceToMusicXml(piece);
    expect(xml).toContain('<score-partwise version="3.1">');
    expect(xml).toContain('<staves>2</staves>');
    expect(xml).toContain('<fifths>0</fifths>');
    expect(xml).toContain('<fifths>2</fifths>');
    expect(xml).toContain('<clef number="1">');
    expect(xml).toContain('<clef number="2">');
  });
});

describe('MIDI port routing', () => {
  test('deduplicates BLE mirror port and separates keyboard vs external pedal box', () => {
    expect(isSameMidiDeviceName('Roland FP-10', 'FP-10 Bluetooth')).toBe(true);
    expect(isSameMidiDeviceName('DOREMiDi MPC-10', 'Roland FP-10')).toBe(false);

    const inputs: MidiPortInfo[] = [
      { id: 'ble-mirror', name: 'Roland FP-10 Bluetooth', manufacturer: 'Roland', type: 'input' },
      { id: 'usb-kb', name: 'Roland FP-10', manufacturer: 'Roland', type: 'input' },
      { id: 'usb-pedal', name: 'DOREMiDi MPC-10 Pedal', manufacturer: 'DOREMiDi', type: 'input' },
    ];
    const outputs: MidiPortInfo[] = [
      { id: 'usb-out', name: 'Roland FP-10', manufacturer: 'Roland', type: 'output' },
    ];

    const routedUsbOnly = resolveAutoPortRouting({
      inputs,
      outputs,
      current: { keyboardInputId: '', pedalInputId: '', outputId: '' },
      preferred: { keyboardInputName: '', pedalInputName: '', outputName: '' },
      bleConnected: false,
      bleDeviceName: null,
    });
    expect(routedUsbOnly.pedalInputId).toBe('usb-pedal');
    expect(routedUsbOnly.keyboardInputId).toBe('ble-mirror'); // first matching known keyboard
    expect(routedUsbOnly.outputId).toBe('usb-out');

    const routedWithBle = resolveAutoPortRouting({
      inputs,
      outputs,
      current: { keyboardInputId: '', pedalInputId: '', outputId: '' },
      preferred: { keyboardInputName: '', pedalInputName: '', outputName: '' },
      bleConnected: true,
      bleDeviceName: 'Roland FP-10',
    });
    expect(routedWithBle.keyboardInputId).toBe('');
    expect(routedWithBle.pedalInputId).toBe('usb-pedal');
    expect(routedWithBle.outputId).toBe('');
  });

  test('normalizes underscores and slashes in port names without misclassifying Akai MPC', () => {
    expect(isDedicatedExternalPedalPort({ name: 'DOREMiDi_MPC10', manufacturer: '' })).toBe(true);
    expect(isDedicatedExternalPedalPort({ name: 'MPC_10', manufacturer: '' })).toBe(true);
    expect(isKnownKeyboardPort({ name: 'Roland_FP10', manufacturer: '' })).toBe(true);
    expect(isDedicatedExternalPedalPort({ name: 'Roland_FP10', manufacturer: '' })).toBe(false);
    expect(isKnownKeyboardPort({ name: 'Akai MPC Live', manufacturer: 'Akai' })).toBe(true);
    expect(isDedicatedExternalPedalPort({ name: 'Akai MPC Live', manufacturer: 'Akai' })).toBe(
      false
    );
  });

  test('detects custom pedal routing beyond default single sustain CC 64', () => {
    expect(hasCustomPedalRouting([{ fn: 'sustain', cc: 64, invert: false }])).toBe(false);
    expect(
      hasCustomPedalRouting([
        { fn: 'sustain', cc: 64, invert: false },
        { fn: 'off', cc: 66, invert: false },
      ])
    ).toBe(false);
    expect(
      hasCustomPedalRouting([
        { fn: 'sustain', cc: 64, invert: false },
        { fn: 'sostenuto', cc: 66, invert: false },
      ])
    ).toBe(true);
    expect(hasCustomPedalRouting([{ fn: 'sostenuto', cc: 66, invert: false }])).toBe(true);
    expect(hasCustomPedalRouting([{ fn: 'soft', cc: 67, invert: false }])).toBe(true);
    expect(hasCustomPedalRouting([{ fn: 'sustain', cc: 64, invert: true }])).toBe(true);
    expect(hasCustomPedalRouting([{ fn: 'sustain', cc: 21, invert: false }])).toBe(true);
  });

  test('evaluates shouldSendMidiThru across auto, on, off, playback, and transforms', () => {
    const base = {
      liveMode: 'hw-thru' as const,
      fromHardwarePiano: true,
      isSameOutputAsPiano: true,
      samePianoThruMode: 'auto' as const,
      hasExternalPedalPort: false,
      hasCustomPedalRouting: false,
      transpose: 0,
      velocityCurve: 'normal' as const,
      midiOutProgram: 0,
    };

    // Standalone same-piano with no transforms suppresses self-echo in auto mode
    expect(shouldSendMidiThru(base)).toBe(false);

    // Roland FP-10 + DOREMiDi MPC-10 enables thru in hw-thru and hybrid, never in app-audio
    expect(shouldSendMidiThru({ ...base, hasExternalPedalPort: true })).toBe(true);
    expect(
      shouldSendMidiThru({ ...base, liveMode: 'hybrid', hasExternalPedalPort: true })
    ).toBe(true);
    expect(
      shouldSendMidiThru({ ...base, liveMode: 'app-audio', hasExternalPedalPort: true })
    ).toBe(false);

    // Standalone piano with transforms enables thru automatically
    expect(shouldSendMidiThru({ ...base, hasCustomPedalRouting: true })).toBe(true);
    expect(shouldSendMidiThru({ ...base, transpose: 2 })).toBe(true);
    expect(shouldSendMidiThru({ ...base, velocityCurve: 'heavy' })).toBe(true);
    expect(shouldSendMidiThru({ ...base, midiOutProgram: 4 })).toBe(true);

    // Explicit off suppresses live keyboard echo, while external/transformed pedals and playback still send
    expect(
      shouldSendMidiThru({
        ...base,
        samePianoThruMode: 'off',
        hasExternalPedalPort: true,
      })
    ).toBe(false);
    expect(
      shouldSendMidiThru({
        ...base,
        samePianoThruMode: 'off',
        fromHardwarePiano: false,
      })
    ).toBe(true);
    expect(
      shouldSendMidiThru({
        ...base,
        samePianoThruMode: 'off',
        isTransformedPedal: true,
      })
    ).toBe(true);

    // Explicit on forces thru in hw-thru/hybrid, stays false in app-audio
    expect(shouldSendMidiThru({ ...base, samePianoThruMode: 'on' })).toBe(true);
    expect(
      shouldSendMidiThru({ ...base, liveMode: 'hybrid', samePianoThruMode: 'on' })
    ).toBe(true);
    expect(
      shouldSendMidiThru({ ...base, liveMode: 'app-audio', samePianoThruMode: 'on' })
    ).toBe(false);

    // Separate MIDI output always receives thru
    expect(shouldSendMidiThru({ ...base, isSameOutputAsPiano: false })).toBe(true);
  });

  test('migrates legacy echoKeyboardToSamePiano setting cleanly', () => {
    expect(migrateLegacySamePianoThruMode({ echoKeyboardToSamePiano: false })).toBe('auto');
    expect(migrateLegacySamePianoThruMode({ echoKeyboardToSamePiano: true })).toBe('on');
    expect(migrateLegacySamePianoThruMode({})).toBe('auto');
    expect(
      migrateLegacySamePianoThruMode({
        samePianoThruMode: 'off',
        echoKeyboardToSamePiano: true,
      })
    ).toBe('off');
    expect(migrateLegacySamePianoThruMode({ samePianoThruMode: 'auto' })).toBe('auto');
    expect(migrateLegacySamePianoThruMode({ samePianoThruMode: 'handoff' })).toBe('handoff');
    expect(migrateLegacySamePianoThruMode({ samePianoThruMode: 'on' })).toBe('on');
  });

  test('gates shouldUseSamePianoHandoff to live same-piano un-transposed Thru/Hybrid', () => {
    const base = {
      liveMode: 'hw-thru' as const,
      fromHardwarePiano: true,
      isSameOutputAsPiano: true,
      samePianoThruMode: 'handoff' as const,
      transpose: 0,
    };

    expect(shouldUseSamePianoHandoff(base)).toBe(true);
    expect(shouldUseSamePianoHandoff({ ...base, liveMode: 'hybrid' })).toBe(true);
    expect(shouldUseSamePianoHandoff({ ...base, liveMode: 'app-audio' })).toBe(false);
    expect(shouldUseSamePianoHandoff({ ...base, fromHardwarePiano: false })).toBe(false);
    expect(shouldUseSamePianoHandoff({ ...base, isSameOutputAsPiano: false })).toBe(false);
    expect(shouldUseSamePianoHandoff({ ...base, transpose: 2 })).toBe(false);
    expect(shouldUseSamePianoHandoff({ ...base, samePianoThruMode: 'auto' })).toBe(false);

    expect(
      shouldSendMidiThru({
        liveMode: 'hw-thru',
        fromHardwarePiano: true,
        isSameOutputAsPiano: true,
        samePianoThruMode: 'handoff',
        hasExternalPedalPort: false,
        hasCustomPedalRouting: false,
        transpose: 0,
        velocityCurve: 'normal',
        midiOutProgram: 0,
      })
    ).toBe(true);
  });
});

describe('MidiThruHandoffEngine', () => {
  test('pre-triggers dry note silently and reuses channel without resending muted CC 11', () => {
    const engine = new MidiThruHandoffEngine();
    engine.setProgram(2);

    const on1 = engine.noteOn(60, 88);
    expect(on1).toEqual([
      [0xc1, 2],
      [0xb1, 7, 127],
      [0xb1, 11, HANDOFF_MUTED_EXPRESSION],
      [0x91, 60, 88],
    ]);

    const off1 = engine.noteOff(60);
    expect(off1).toEqual([[0x81, 60, 0]]);
    expect(engine.hasActiveNotes()).toBe(false);

    const on2 = engine.noteOn(64, 72);
    expect(on2).toEqual([[0x91, 64, 72]]);
  });

  test('performs syncopated Sustain handoff and frees slot when damper releases', () => {
    const engine = new MidiThruHandoffEngine();
    engine.noteOn(60, 90);

    const damperDown = engine.setDamper(127);
    expect(damperDown).toEqual([[0xb1, 64, 127]]);

    const off = engine.noteOff(60);
    expect(off).toEqual([
      [0xb1, 11, 127],
      [0x81, 60, 0],
    ]);
    expect(engine.hasActiveNotes()).toBe(true);

    const damperUp = engine.setDamper(0);
    expect(damperUp).toEqual([[0xb1, 64, 0]]);
    expect(engine.hasActiveNotes()).toBe(false);
  });

  test('supports half-damper Sustain handoff and forwards continuous CC 64 updates', () => {
    const engine = new MidiThruHandoffEngine();
    engine.noteOn(62, 80);
    expect(engine.setDamper(52)).toEqual([[0xb1, 64, 52]]);

    expect(engine.noteOff(62)).toEqual([
      [0xb1, 11, 127],
      [0x81, 62, 0],
    ]);
    expect(engine.hasActiveNotes()).toBe(true);

    expect(engine.setDamper(40)).toEqual([[0xb1, 64, 40]]);
    // Below threshold frees slot and resets channel damper cleanly to 0
    expect(engine.setDamper(10)).toEqual([
      [0xb1, 64, 10],
      [0xb1, 64, 0],
    ]);
    expect(engine.hasActiveNotes()).toBe(false);
  });

  test('captures only held notes on Sostenuto and interacts cleanly with Sustain', () => {
    const engine = new MidiThruHandoffEngine();

    // Note 48 is already released under Sustain before Sostenuto is pressed
    engine.noteOn(48, 85);
    engine.setDamper(127);
    engine.noteOff(48);

    // Note 60 is held when Sostenuto engages
    engine.noteOn(60, 92);
    expect(engine.setSostenuto(true)).toEqual([]);

    // Releasing note 60 unmutes WITHOUT sending Note Off
    expect(engine.noteOff(60)).toEqual([[0xb2, 11, 127]]);

    // Lifting Sustain frees note 48 (not Sostenuto-captured) while note 60 stays held
    expect(engine.setDamper(0)).toEqual([
      [0xb1, 64, 0],
      [0xb2, 64, 0],
    ]);
    expect(engine.hasActiveNotes()).toBe(true);

    // Pressing Sustain again before releasing Sostenuto hands note 60 off to damper
    expect(engine.setDamper(127)).toEqual([[0xb2, 64, 127]]);
    expect(engine.setSostenuto(false)).toEqual([[0x82, 60, 0]]);
    expect(engine.hasActiveNotes()).toBe(true);

    expect(engine.setDamper(0)).toEqual([[0xb2, 64, 0]]);
    expect(engine.hasActiveNotes()).toBe(false);
  });

  test('re-striking a Sostenuto-captured note reuses its channel and preserves capture', () => {
    const engine = new MidiThruHandoffEngine();
    engine.noteOn(60, 80);
    engine.setSostenuto(true);
    expect(engine.noteOff(60)).toEqual([[0xb1, 11, 127]]);

    // Re-strike same note while Sostenuto is still down
    expect(engine.noteOn(60, 95)).toEqual([
      [0xb1, 11, HANDOFF_MUTED_EXPRESSION],
      [0x81, 60, 0],
      [0x91, 60, 95],
    ]);

    // Lifting again unmutes without Note Off because Sostenuto capture was preserved
    expect(engine.noteOff(60)).toEqual([[0xb1, 11, 127]]);
    expect(engine.setSostenuto(false)).toEqual([[0x81, 60, 0]]);
    expect(engine.hasActiveNotes()).toBe(false);
  });

  test('skips drum channel 9 across all 14 slots and recycles oldest sustained channel', () => {
    expect(HANDOFF_CHANNELS.length).toBe(14);
    expect(HANDOFF_CHANNELS.includes(9 as (typeof HANDOFF_CHANNELS)[number])).toBe(false);

    const engine = new MidiThruHandoffEngine();
    engine.setDamper(127);

    // Fill all 14 slots with sustained notes
    for (let i = 0; i < HANDOFF_CHANNELS.length; i++) {
      const note = 48 + i;
      const onMsgs = engine.noteOn(note, 80);
      const ch = onMsgs.at(-1)![0] & 0x0f;
      expect(ch).toBe(HANDOFF_CHANNELS[i]);
      expect(ch).not.toBe(9);
      engine.noteOff(note);
    }

    // 15th note recycles the oldest audible-sustained slot (HANDOFF_CHANNELS[0], note 48)
    const recycled = engine.noteOn(80, 90);
    expect(recycled).toEqual([
      [0xb1, 11, HANDOFF_MUTED_EXPRESSION],
      [0xb1, 64, 0],
      [0x81, 48, 0],
      [0xb1, 64, 127],
      [0x91, 80, 90],
    ]);
  });

  test('flushActive and reset release all active channels and restore CC 11 to 127', () => {
    const engine = new MidiThruHandoffEngine();
    engine.noteOn(60, 80);
    engine.noteOn(64, 85);

    const flushed = engine.flushActive();
    expect(engine.hasActiveNotes()).toBe(false);
    expect(flushed).toEqual([
      [0xb1, 64, 0],
      [0xb1, 66, 0],
      [0x81, 60, 0],
      [0xb1, 123, 0],
      [0xb1, 11, 127],
      [0xb2, 64, 0],
      [0xb2, 66, 0],
      [0x82, 64, 0],
      [0xb2, 123, 0],
      [0xb2, 11, 127],
    ]);

    engine.noteOn(67, 90);
    const resetMsgs = engine.reset();
    expect(engine.hasActiveNotes()).toBe(false);
    expect(resetMsgs).toEqual([
      [0xb1, 64, 0],
      [0xb1, 66, 0],
      [0x81, 67, 0],
      [0xb1, 123, 0],
      [0xb1, 11, 127],
    ]);

    // After reset(), channels must re-emit program and CC 7 = 127
    expect(engine.noteOn(60, 75)).toEqual([
      [0xc1, 0],
      [0xb1, 7, 127],
      [0xb1, 11, HANDOFF_MUTED_EXPRESSION],
      [0x91, 60, 75],
    ]);
  });
});

describe('buildSteps', () => {
  test('groups simultaneous chord notes within tolerance', () => {
    const notes: ScoreNote[] = [
      { id: 'a', midi: 60, measure: 1, beat: 1, startBeat: 0, durationBeats: 1, hand: 'lh' },
      { id: 'b', midi: 64, measure: 1, beat: 1.05, startBeat: 0.05, durationBeats: 1, hand: 'rh' },
      { id: 'c', midi: 67, measure: 1, beat: 2, startBeat: 1, durationBeats: 1, hand: 'rh' },
    ];
    const steps = buildSteps(notes);
    expect(steps.length).toBe(2);
    expect(steps[0].notes.map((n) => n.id)).toEqual(['a', 'b']);
    expect(steps[1].notes.map((n) => n.id)).toEqual(['c']);
  });

  test('does not mutate caller note order when sorting', () => {
    const notes: ScoreNote[] = [
      { id: 'late', midi: 67, measure: 1, beat: 2, startBeat: 1, durationBeats: 1, hand: 'rh' },
      { id: 'early', midi: 60, measure: 1, beat: 1, startBeat: 0, durationBeats: 1, hand: 'lh' },
    ];
    const originalIds = notes.map((n) => n.id);
    const steps = buildSteps(notes);

    expect(notes.map((n) => n.id)).toEqual(originalIds);
    expect(steps.map((s) => s.notes[0].id)).toEqual(['early', 'late']);
  });
});

describe('MIDI chunk decoding and immutability', () => {
  test('rejects invalid headers and skips unknown chunks before MTrk', () => {
    const bad = new Uint8Array(16).fill(0x41);
    expect(() => parseMidiFile(bad.buffer, 'bad.mid')).toThrow('not a valid Standard MIDI');

    // Construct Format 1 file with 2 chunks: unknown 'JUNK' chunk followed by valid 'MTrk'
    const junkData = [0x01, 0x02, 0x03, 0x04];
    const trackEvents = [
      0x00, 0x90, 60, 88,
      0x83, 0x60, 0x80, 60, 0x00,
      0x00, 0xff, 0x2f, 0x00,
    ];
    const bytes = new Uint8Array([
      0x4d, 0x54, 0x68, 0x64, 0x00, 0x00, 0x00, 0x06,
      0x00, 0x01, 0x00, 0x02, 0x01, 0xe0,
      // 'JUNK' chunk
      0x4a, 0x55, 0x4e, 0x4b, 0x00, 0x00, 0x00, junkData.length,
      ...junkData,
      // 'MTrk' chunk
      0x4d, 0x54, 0x72, 0x6b,
      (trackEvents.length >>> 24) & 0xff,
      (trackEvents.length >>> 16) & 0xff,
      (trackEvents.length >>> 8) & 0xff,
      trackEvents.length & 0xff,
      ...trackEvents,
    ]);
    const piece = parseMidiFile(bytes.buffer, 'with-junk.mid');
    expect(piece.notes.map((n) => n.midi)).toEqual([60]);
  });

  test('exportTakeToSmf and trainingPieceToMusicXml do not mutate input arrays', () => {
    const take: RecordingTake = {
      id: 't-immut',
      name: 'Unsorted Take',
      createdAt: 1700000000000,
      durationMs: 1000,
      events: [
        { t: 500, status: 0x80, data1: 60, data2: 0 },
        { t: 0, status: 0x90, data1: 60, data2: 90 },
      ],
    };
    const originalTimes = take.events.map((e) => e.t);
    exportTakeToSmf(take);
    expect(take.events.map((e) => e.t)).toEqual(originalTimes);

    const piece: TrainingPiece = {
      id: 'p-immut',
      title: 'Unsorted Study',
      composer: 'Test',
      sourceType: 'builtin',
      keySignatureFifths: 0,
      keySignatureLabel: 'C Major',
      timeSignatureBeats: 4,
      timeSignatureBeatType: 4,
      bpm: 100,
      totalMeasures: 1,
      notes: [
        { id: 'n2', midi: 67, measure: 1, beat: 2, startBeat: 1, durationBeats: 1, hand: 'rh' },
        { id: 'n1', midi: 60, measure: 1, beat: 1, startBeat: 0, durationBeats: 1, hand: 'rh' },
      ],
      analysisNotes: '',
      createdAt: 0,
    };
    const originalNoteIds = piece.notes.map((n) => n.id);
    trainingPieceToMusicXml(piece);
    expect(piece.notes.map((n) => n.id)).toEqual(originalNoteIds);
  });
});

describe('pedal configuration helpers', () => {
  test('calibrated pedals normalize travel and apply continuous or switch response', () => {
    const pedal = {
      id: 1, label: 'Pedal 1', hardwareTag: 'Continuous', fn: 'sustain', cc: 64,
      invert: true, continuous: true, calibration: { rest: 100, pressed: 20 },
    } as const;
    expect(resolveConfiguredPedalValue(pedal, 120, true)).toBe(0);
    expect(resolveConfiguredPedalValue(pedal, 60, true)).toBe(63);
    expect(resolveConfiguredPedalValue(pedal, 20, true)).toBe(127);
    expect(resolveConfiguredPedalValue({ ...pedal, continuous: false }, 65, true)).toBe(0);
    expect(resolveConfiguredPedalValue({ ...pedal, continuous: false }, 55, true)).toBe(127);
    expect(resolveConfiguredPedalValue(pedal, 60, false)).toBe(0);
    expect(resolveConfiguredPedalValue({ ...pedal, invert: false, calibration: undefined }, 60, true)).toBe(60);
  });

  test('resolvePedalValue handles sustain half-damper/switch, sostenuto binary, soft, off, and polarity', () => {
    // Sustain continuous
    expect(resolvePedalValue('sustain', 50, false, true)).toBe(50);
    expect(resolvePedalValue('sustain', 50, true, true)).toBe(77);
    // Sustain switch (on/off only)
    expect(resolvePedalValue('sustain', 63, false, false)).toBe(0);
    expect(resolvePedalValue('sustain', 64, false, false)).toBe(127);
    expect(resolvePedalValue('sustain', 10, true, false)).toBe(127);
    expect(resolvePedalValue('sustain', 100, true, false)).toBe(0);
    // Sostenuto is always binary
    expect(resolvePedalValue('sostenuto', 63, false, true)).toBe(0);
    expect(resolvePedalValue('sostenuto', 64, false, true)).toBe(127);
    expect(resolvePedalValue('sostenuto', 10, true, true)).toBe(127);
    // Soft passes continuous 0..127 and respects invert
    expect(resolvePedalValue('soft', 40, false, false)).toBe(40);
    expect(resolvePedalValue('soft', 40, true, false)).toBe(87);
    // Off always returns 0
    expect(resolvePedalValue('off', 127, false, true)).toBe(0);
  });

  test('doesPedalMatchIncoming isolates Piano vs External Adapter and disambiguates CC 64 in Both mode', () => {
    const pianoSustain: PedalConfig = {
      id: 1,
      label: 'Pedal 1',
      hardwareTag: 'Continuous',
      fn: 'sustain',
      cc: 64,
      invert: false,
      continuous: true,
      source: 'piano',
    };
    const adapterSostenutoOnCc64: PedalConfig = {
      id: 2,
      label: 'Pedal 2',
      hardwareTag: 'Switch',
      fn: 'sostenuto',
      cc: 64,
      invert: false,
      continuous: false,
      source: 'external',
    };

    // Piano mode ignores external adapter CC 64
    expect(doesPedalMatchIncoming(pianoSustain, 'piano', 64, 'piano')).toBe(true);
    expect(doesPedalMatchIncoming(pianoSustain, 'external', 64, 'piano')).toBe(false);

    // External mode ignores piano CC 64
    expect(doesPedalMatchIncoming(pianoSustain, 'external', 64, 'external')).toBe(true);
    expect(doesPedalMatchIncoming(pianoSustain, 'piano', 64, 'external')).toBe(false);

    // Both mode matches each pedal strictly to its own input source even on identical CC 64
    expect(doesPedalMatchIncoming(pianoSustain, 'piano', 64, 'both')).toBe(true);
    expect(doesPedalMatchIncoming(pianoSustain, 'external', 64, 'both')).toBe(false);
    expect(doesPedalMatchIncoming(adapterSostenutoOnCc64, 'external', 64, 'both')).toBe(true);
    expect(doesPedalMatchIncoming(adapterSostenutoOnCc64, 'piano', 64, 'both')).toBe(false);

    // Legacy pedal without explicit source defaults Pedal 1 -> piano, Pedal 2 -> external in Both mode
    const legacyP1: PedalConfig = { ...pianoSustain, source: undefined };
    const legacyP2: PedalConfig = { ...adapterSostenutoOnCc64, source: undefined };
    expect(getEffectivePedalSource(legacyP1, 'both')).toBe('piano');
    expect(getEffectivePedalSource(legacyP2, 'both')).toBe('external');
  });

  test('resizePedalList expands with unused standard roles and shrinks while preserving Pedal 1', () => {
    const onePedal: PedalConfig[] = [
      {
        id: 1,
        label: 'Pedal 1',
        hardwareTag: 'Continuous',
        fn: 'sustain',
        cc: 64,
        invert: true,
        continuous: true,
        source: 'piano',
      },
    ];

    const two = resizePedalList(onePedal, 2, 'piano');
    expect(two.length).toBe(2);
    expect(two[0].invert).toBe(true);
    expect(two[1].fn).toBe('sostenuto');
    expect(two[1].cc).toBe(66);

    const three = resizePedalList(two, 3, 'piano');
    expect(three.length).toBe(3);
    expect(three[2].fn).toBe('soft');
    expect(three[2].cc).toBe(67);

    const backToOne = resizePedalList(three, 1, 'piano');
    expect(backToOne.length).toBe(1);
    expect(backToOne[0].invert).toBe(true);
    expect(backToOne[0].cc).toBe(64);
  });

  test('updatePedalConfig auto-syncs standard CC only for non-auto-detected standard pedals', () => {
    const list: PedalConfig[] = [
      {
        id: 1,
        label: 'Pedal 1',
        hardwareTag: 'Continuous',
        fn: 'sustain',
        cc: 64,
        invert: false,
        continuous: true,
        source: 'piano',
      },
      {
        id: 2,
        label: 'Pedal 2',
        hardwareTag: 'Switch',
        fn: 'sostenuto',
        cc: 66,
        invert: false,
        continuous: false,
        source: 'piano',
        autoDetected: false,
      },
    ];

    // Standard non-detected pedal switches CC 66 -> 67 automatically
    const updatedStandard = updatePedalConfig(list, 2, { fn: 'soft' }, 'piano');
    expect(updatedStandard[1].cc).toBe(67);
    expect(updatedStandard[1].fn).toBe('soft');

    // Auto-detected / learned pedal keeps its hardware CC
    const learnedList = list.map((p) =>
      p.id === 2 ? { ...p, autoDetected: true, cc: 66 } : p
    );
    const updatedLearned = updatePedalConfig(learnedList, 2, { fn: 'soft' }, 'piano');
    expect(updatedLearned[1].cc).toBe(66);

    // Custom non-standard CC is preserved across function changes
    const customCcList = list.map((p) => (p.id === 2 ? { ...p, cc: 11 } : p));
    const updatedCustom = updatePedalConfig(customCcList, 2, { fn: 'soft' }, 'piano');
    expect(updatedCustom[1].cc).toBe(11);
  });

  test('preparePedalsForSourceMode expands to 2 pedals on entering both and preserves metadata', () => {
    const single: PedalConfig[] = [
      {
        id: 1,
        label: 'Pedal 1',
        hardwareTag: 'Continuous',
        fn: 'sustain',
        cc: 64,
        invert: false,
        continuous: true,
        source: 'piano',
      },
    ];

    const both = preparePedalsForSourceMode(single, 'both');
    expect(both.length).toBe(2);
    expect(both[0].source).toBe('piano');
    expect(both[1].source).toBe('external');

    // Leaving both preserves existing list and source metadata untouched
    const pianoAgain = preparePedalsForSourceMode(both, 'piano');
    expect(pianoAgain).toBe(both);
    expect(pianoAgain[0].source).toBe('piano');
    expect(pianoAgain[1].source).toBe('external');
  });
});
