import { measureTiming } from './scoreTimeline';
import type { AccidentalKind, HandId, ScoreNote, TrainingPiece } from '../types/training';

/**
 * 24 ticks per quarter note gives exact integer divisions for whole (96),
 * dotted half (72), half (48), dotted quarter (36), quarter (24),
 * dotted eighth (18), eighth (12), dotted 16th (9), 16th (6), and 32nd (3).
 */
const DIVISIONS = 24;

interface RhythmicUnit {
  ticks: number;
  type: 'whole' | 'half' | 'quarter' | 'eighth' | '16th' | '32nd';
  dotted: boolean;
}

const RHYTHMIC_UNITS: RhythmicUnit[] = [
  { ticks: 96, type: 'whole', dotted: false },
  { ticks: 72, type: 'half', dotted: true },
  { ticks: 48, type: 'half', dotted: false },
  { ticks: 36, type: 'quarter', dotted: true },
  { ticks: 24, type: 'quarter', dotted: false },
  { ticks: 18, type: 'eighth', dotted: true },
  { ticks: 12, type: 'eighth', dotted: false },
  { ticks: 9, type: '16th', dotted: true },
  { ticks: 6, type: '16th', dotted: false },
  { ticks: 3, type: '32nd', dotted: false },
];

interface PitchSpelling {
  step: 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B';
  alter: number;
  octave: number;
}

const SHARP_SPELLING: Array<{ step: PitchSpelling['step']; alter: number }> = [
  { step: 'C', alter: 0 },
  { step: 'C', alter: 1 },
  { step: 'D', alter: 0 },
  { step: 'D', alter: 1 },
  { step: 'E', alter: 0 },
  { step: 'F', alter: 0 },
  { step: 'F', alter: 1 },
  { step: 'G', alter: 0 },
  { step: 'G', alter: 1 },
  { step: 'A', alter: 0 },
  { step: 'A', alter: 1 },
  { step: 'B', alter: 0 },
];

const FLAT_SPELLING: Array<{ step: PitchSpelling['step']; alter: number }> = [
  { step: 'C', alter: 0 },
  { step: 'D', alter: -1 },
  { step: 'D', alter: 0 },
  { step: 'E', alter: -1 },
  { step: 'E', alter: 0 },
  { step: 'F', alter: 0 },
  { step: 'G', alter: -1 },
  { step: 'G', alter: 0 },
  { step: 'A', alter: -1 },
  { step: 'A', alter: 0 },
  { step: 'B', alter: -1 },
  { step: 'B', alter: 0 },
];

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function spellPitch(
  midi: number,
  keyFifths: number,
  explicitAccidental?: AccidentalKind
): PitchSpelling {
  const clamped = Math.max(21, Math.min(108, Math.round(midi)));
  const pc = ((clamped % 12) + 12) % 12;
  let octave = Math.floor(clamped / 12) - 1;

  // Handle key-specific enharmonics for extreme sharp/flat keys
  if (keyFifths <= -6 && pc === 11 && explicitAccidental !== 'natural') {
    return { step: 'C', alter: -1, octave: octave + 1 };
  }
  if (keyFifths >= 6 && pc === 5 && explicitAccidental !== 'natural') {
    return { step: 'E', alter: 1, octave };
  }

  const useFlats =
    explicitAccidental === 'flat'
      ? true
      : explicitAccidental === 'sharp'
        ? false
        : keyFifths < 0;

  const entry = useFlats ? FLAT_SPELLING[pc] : SHARP_SPELLING[pc];
  return { step: entry.step, alter: entry.alter, octave };
}

function getKeyFifthsAtMeasure(piece: TrainingPiece, measureNum: number): number {
  let fifths = piece.keySignatureFifths || 0;
  if (piece.keyChanges && piece.keyChanges.length > 0) {
    for (const kc of piece.keyChanges) {
      if (kc.measure <= measureNum) {
        fifths = kc.fifths;
      } else {
        break;
      }
    }
  }
  return fifths;
}

/**
 * Decides per-measure clef ('G' treble or 'F' bass) for the lower piano staff using
 * smooth hysteresis so pieces like Debussy's Clair de Lune open with both staves in
 * Treble clef and transition cleanly to Bass clef when the bass register enters.
 */
function resolveLowerStaffClefs(piece: TrainingPiece): Array<'G' | 'F'> {
  const byMeasure = new Map<number, number[]>();
  for (const n of piece.notes) {
    if (n.hand !== 'lh') continue;
    const arr = byMeasure.get(n.measure);
    if (arr) arr.push(n.midi);
    else byMeasure.set(n.measure, [n.midi]);
  }

  // Detect opening LH register from the first 4 measures containing LH notes
  const openingMidis: number[] = [];
  for (let m = 1; m <= Math.min(piece.totalMeasures, 6); m++) {
    const list = byMeasure.get(m);
    if (list) openingMidis.push(...list);
    if (openingMidis.length >= 6) break;
  }

  let currentClef: 'G' | 'F' = 'F';
  if (openingMidis.length > 0) {
    const sorted = openingMidis.toSorted((a, b) => a - b);
    const min = sorted[0];
    const median = sorted[Math.floor(sorted.length / 2)];
    if (min >= 56 && median >= 60) {
      currentClef = 'G';
    }
  }

  const clefs: Array<'G' | 'F'> = [];
  for (let m = 1; m <= piece.totalMeasures; m++) {
    const list = byMeasure.get(m);
    if (list && list.length > 0) {
      const sorted = list.toSorted((a, b) => a - b);
      const min = sorted[0];
      const median = sorted[Math.floor(sorted.length / 2)];
      if (currentClef === 'G' && (min < 53 || median < 57)) {
        currentClef = 'F';
      } else if (currentClef === 'F' && min >= 60 && median >= 63) {
        currentClef = 'G';
      }
    }
    clefs.push(currentClef);
  }
  return clefs;
}

/**
 * Splits a tick span into valid standard MusicXML rhythmic units summing strictly
 * to `totalTicks`, respecting beat/compound-beat boundaries for readable rests/ties.
 */
function decomposeTicks(
  totalTicks: number,
  startTick: number,
  groupSizeTicks: number,
  allowDotted: boolean
): RhythmicUnit[] {
  const result: RhythmicUnit[] = [];
  let remaining = Math.max(0, Math.round(totalTicks / 3) * 3);
  let cursor = startTick;

  while (remaining >= 3) {
    // Respect beat-group boundaries when starting off-grid so notation reads cleanly
    const offsetInGroup = cursor % groupSizeTicks;
    const ticksToBoundary = offsetInGroup === 0 ? remaining : groupSizeTicks - offsetInGroup;
    const maxChunk = offsetInGroup === 0 ? remaining : Math.min(remaining, ticksToBoundary);

    let chosen: RhythmicUnit | null = null;
    for (const unit of RHYTHMIC_UNITS) {
      if (!allowDotted && unit.dotted) continue;
      if (unit.ticks <= maxChunk) {
        // Avoid dotted whole/half/quarter crossing awkwardly when not on a strong beat
        if (unit.dotted && offsetInGroup !== 0 && unit.ticks >= 18) continue;
        chosen = unit;
        break;
      }
    }

    if (!chosen) {
      chosen = RHYTHMIC_UNITS[RHYTHMIC_UNITS.length - 1];
    }

    result.push(chosen);
    remaining -= chosen.ticks;
    cursor += chosen.ticks;
  }

  return result;
}

interface MeasureChordEvent {
  startTick: number;
  durTicks: number;
  notes: Array<{
    midi: number;
    accidental?: AccidentalKind;
    tieStop: boolean;
    tieStart: boolean;
  }>;
}

interface PendingTieNote {
  midi: number;
  hand: HandId;
  remainingTicks: number;
  accidental?: AccidentalKind;
}

function buildVoiceXml(
  events: MeasureChordEvent[],
  measureTicks: number,
  voiceNumber: number,
  staffNumber: 1 | 2,
  keyFifths: number,
  groupSizeTicks: number
): string {
  if (events.length === 0) {
    return (
      `      <note>\n` +
      `        <rest measure="yes"/>\n` +
      `        <duration>${measureTicks}</duration>\n` +
      `        <voice>${voiceNumber}</voice>\n` +
      `        <staff>${staffNumber}</staff>\n` +
      `      </note>\n`
    );
  }

  const sorted = events.toSorted((a, b) => a.startTick - b.startTick);
  let xml = '';
  let cursor = 0;

  const appendRests = (gapTicks: number, atTick: number) => {
    const units = decomposeTicks(gapTicks, atTick, groupSizeTicks, groupSizeTicks === 36);
    for (const unit of units) {
      xml +=
        `      <note>\n` +
        `        <rest/>\n` +
        `        <duration>${unit.ticks}</duration>\n` +
        `        <voice>${voiceNumber}</voice>\n` +
        `        <type>${unit.type}</type>\n` +
        (unit.dotted ? `        <dot/>\n` : '') +
        `        <staff>${staffNumber}</staff>\n` +
        `      </note>\n`;
    }
  };

  for (let i = 0; i < sorted.length; i++) {
    const ev = sorted[i];
    if (ev.startTick < cursor) continue;

    if (ev.startTick > cursor) {
      appendRests(ev.startTick - cursor, cursor);
      cursor = ev.startTick;
    }

    const nextStart = i + 1 < sorted.length ? sorted[i + 1].startTick : measureTicks;
    const maxAvail = Math.max(3, Math.min(measureTicks, nextStart) - cursor);
    const actualDur = Math.max(3, Math.min(ev.durTicks, maxAvail));
    const units = decomposeTicks(actualDur, cursor, groupSizeTicks, true);

    units.forEach((unit, uIdx) => {
      const isFirstUnit = uIdx === 0;
      const isLastUnit = uIdx === units.length - 1;

      ev.notes.forEach((n, nIdx) => {
        const spelled = spellPitch(n.midi, keyFifths, n.accidental);
        const needsTieStop = (isFirstUnit && n.tieStop) || !isFirstUnit;
        const needsTieStart = (isLastUnit && n.tieStart) || !isLastUnit;

        xml += `      <note>\n`;
        if (nIdx > 0) xml += `        <chord/>\n`;
        xml +=
          `        <pitch>\n` +
          `          <step>${spelled.step}</step>\n` +
          (spelled.alter !== 0 ? `          <alter>${spelled.alter}</alter>\n` : '') +
          `          <octave>${spelled.octave}</octave>\n` +
          `        </pitch>\n` +
          `        <duration>${unit.ticks}</duration>\n`;

        if (needsTieStop) xml += `        <tie type="stop"/>\n`;
        if (needsTieStart) xml += `        <tie type="start"/>\n`;

        xml +=
          `        <voice>${voiceNumber}</voice>\n` +
          `        <type>${unit.type}</type>\n` +
          (unit.dotted ? `        <dot/>\n` : '') +
          `        <staff>${staffNumber}</staff>\n`;

        if (needsTieStop || needsTieStart) {
          xml += `        <notations>\n`;
          if (needsTieStop) xml += `          <tied type="stop"/>\n`;
          if (needsTieStart) xml += `          <tied type="start"/>\n`;
          xml += `        </notations>\n`;
        }
        xml += `      </note>\n`;
      });
    });

    cursor += units.reduce((sum, u) => sum + u.ticks, 0);
  }

  if (cursor < measureTicks) {
    appendRests(measureTicks - cursor, cursor);
  }

  return xml;
}

/**
 * Splits a staff's chord events in one measure into up to 2 clean non-overlapping voices
 * so held bass/soprano harmonies never collide awkwardly with moving eighth/sixteenth lines.
 */
function splitStaffIntoVoices(events: MeasureChordEvent[]): {
  voice1: MeasureChordEvent[];
  voice2: MeasureChordEvent[];
} {
  if (events.length <= 1) return { voice1: events, voice2: [] };

  const sorted = events.toSorted((a, b) => a.startTick - b.startTick);
  const voice1: MeasureChordEvent[] = [];
  const voice2: MeasureChordEvent[] = [];
  let v1End = 0;
  let v2End = 0;

  for (const ev of sorted) {
    if (ev.startTick >= v1End) {
      voice1.push(ev);
      v1End = ev.startTick + ev.durTicks;
    } else if (ev.startTick >= v2End) {
      voice2.push(ev);
      v2End = ev.startTick + ev.durTicks;
    } else {
      // Truncate prior voice1 event slightly to accommodate dense 3rd voice without tick overflow
      const prev = voice1[voice1.length - 1];
      if (prev && ev.startTick > prev.startTick) {
        prev.durTicks = Math.max(3, ev.startTick - prev.startTick);
        voice1.push(ev);
        v1End = ev.startTick + ev.durTicks;
      }
    }
  }

  return { voice1, voice2 };
}

/**
 * Serializes any TrainingPiece (MIDI, built-in study, AI-scanned sheet, or edited score)
 * into clean, measure-exact 2-staff Piano Partwise MusicXML 3.1 for OSMD + VexFlow engraving.
 */
export function trainingPieceToMusicXml(piece: TrainingPiece): string {
  const ticksPerScoreBeat = DIVISIONS * (4 / (piece.timeSignatureBeatType || 4));
  const totalMeasures = Math.max(1, piece.totalMeasures || 1);
  const lhClefs = resolveLowerStaffClefs(piece);

  // Group piece notes by measure
  const notesByMeasure = new Map<number, ScoreNote[]>();
  for (const n of piece.notes) {
    const arr = notesByMeasure.get(n.measure);
    if (arr) arr.push(n);
    else notesByMeasure.set(n.measure, [n]);
  }

  let carryTies: PendingTieNote[] = [];

  const header =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">\n` +
    `<score-partwise version="3.1">\n` +
    `  <work>\n` +
    `    <work-title>${escapeXml(piece.title || 'Untitled Score')}</work-title>\n` +
    `  </work>\n` +
    (piece.composer
      ? `  <identification>\n` +
        `    <creator type="composer">${escapeXml(piece.composer)}</creator>\n` +
        `  </identification>\n`
      : '') +
    `  <part-list>\n` +
    `    <score-part id="P1">\n` +
    `      <part-name>Piano</part-name>\n` +
    `      <part-abbreviation>Pno.</part-abbreviation>\n` +
    `    </score-part>\n` +
    `  </part-list>\n` +
    `  <part id="P1">\n`;

  let measuresXml = '';
  let prevKeyFifths = piece.keySignatureFifths || 0;
  let prevLhClef: 'G' | 'F' = lhClefs[0] ?? 'F';

  for (let m = 1; m <= totalMeasures; m++) {
    const timing = measureTiming(piece, m);
    const { beats: timeBeats, beatType: timeBeatType } = timing;
    const measureTicks = Math.max(3, Math.round((timing.endBeat - timing.startBeat) * ticksPerScoreBeat / 3) * 3);
    const nominalTicks = Math.round(timeBeats * DIVISIONS * 4 / timeBeatType);
    const previousMeter = m > 1 ? measureTiming(piece, m - 1) : null;
    const meterChanged = !previousMeter || previousMeter.beats !== timeBeats || previousMeter.beatType !== timeBeatType;
    const isCompound = timeBeatType === 8 && timeBeats % 3 === 0 && timeBeats >= 6;
    const groupSizeTicks = isCompound ? 36 : Math.round(DIVISIONS * 4 / timeBeatType);
    const keyFifths = getKeyFifthsAtMeasure(piece, m);
    const lhClef = lhClefs[m - 1] ?? 'F';
    const keyChanged = m > 1 && keyFifths !== prevKeyFifths;
    const clefChanged = m > 1 && lhClef !== prevLhClef;
    prevKeyFifths = keyFifths;
    prevLhClef = lhClef;

    measuresXml += `    <measure number="${m}"${measureTicks < nominalTicks ? ' implicit="yes"' : ''}>\n`;

    if (m === 1 || keyChanged || clefChanged || meterChanged) {
      measuresXml += `      <attributes>\n`;
      if (m === 1) {
        measuresXml += `        <divisions>${DIVISIONS}</divisions>\n`;
      }
      if (m === 1 || keyChanged) {
        measuresXml +=
          `        <key>\n` +
          `          <fifths>${keyFifths}</fifths>\n` +
          `        </key>\n`;
      }
      if (meterChanged) {
        measuresXml +=
          `        <time>\n` +
          `          <beats>${timeBeats}</beats>\n` +
          `          <beat-type>${timeBeatType}</beat-type>\n` +
          `        </time>\n`;
      }
      if (m === 1) {
        measuresXml +=
          `        <staves>2</staves>\n` +
          `        <clef number="1">\n` +
          `          <sign>G</sign>\n` +
          `          <line>2</line>\n` +
          `        </clef>\n` +
          `        <clef number="2">\n` +
          `          <sign>${lhClef}</sign>\n` +
          `          <line>${lhClef === 'G' ? 2 : 4}</line>\n` +
          `        </clef>\n`;
      } else if (clefChanged) {
        measuresXml +=
          `        <clef number="2">\n` +
          `          <sign>${lhClef}</sign>\n` +
          `          <line>${lhClef === 'G' ? 2 : 4}</line>\n` +
          `        </clef>\n`;
      }
      measuresXml += `      </attributes>\n`;
    }

    if (m === 1 && piece.bpm > 0) {
      const displayPerMin = isCompound ? Math.max(20, Math.round(piece.bpm * (2 / 3))) : piece.bpm;
      measuresXml +=
        `      <direction placement="above">\n` +
        `        <direction-type>\n` +
        `          <metronome>\n` +
        `            <beat-unit>quarter</beat-unit>\n` +
        (isCompound ? `            <beat-unit-dot/>\n` : '') +
        `            <per-minute>${displayPerMin}</per-minute>\n` +
        `          </metronome>\n` +
        `        </direction-type>\n` +
        `        <sound tempo="${piece.bpm}"/>\n` +
        `      </direction>\n`;
    }

    // Collect raw notes + tied continuations for RH and LH in this measure
    const rawInMeasure = notesByMeasure.get(m) ?? [];
    const nextCarryTies: PendingTieNote[] = [];

    const buildStaffEvents = (hand: HandId): MeasureChordEvent[] => {
      const byStart = new Map<number, MeasureChordEvent>();

      const pushNote = (
        startTick: number,
        rawDurTicks: number,
        midi: number,
        tieStop: boolean,
        accidental?: AccidentalKind
      ) => {
        const clampedStart = Math.max(
          0,
          Math.min(measureTicks - 3, Math.round(startTick / 3) * 3)
        );
        const remainingInMeasure = measureTicks - clampedStart;
        const snappedDur = Math.max(3, Math.round(rawDurTicks / 3) * 3);
        const spillsOver = snappedDur > remainingInMeasure && m < totalMeasures;
        const durInBar = spillsOver ? remainingInMeasure : Math.min(snappedDur, remainingInMeasure);

        if (spillsOver) {
          const leftover = snappedDur - remainingInMeasure;
          if (leftover >= 3) {
            nextCarryTies.push({
              midi,
              hand,
              remainingTicks: leftover,
              accidental,
            });
          }
        }

        let ev = byStart.get(clampedStart);
        if (!ev) {
          ev = { startTick: clampedStart, durTicks: durInBar, notes: [] };
          byStart.set(clampedStart, ev);
        }
        // Avoid duplicate identical pitch inside the same chord
        if (!ev.notes.some((existing) => existing.midi === midi)) {
          ev.notes.push({ midi, accidental, tieStop, tieStart: spillsOver });
          // Use shortest duration within a simultaneous chord for clean MusicXML chord validity
          ev.durTicks = Math.min(ev.durTicks, durInBar);
        }
      };

      for (const carry of carryTies) {
        if (carry.hand === hand) {
          pushNote(0, carry.remainingTicks, carry.midi, true, carry.accidental);
        }
      }

      for (const n of rawInMeasure) {
        if (n.hand !== hand) continue;
        const startTick = (piece.measureTimeline ? n.startBeat - timing.startBeat : n.beat - 1)
          * ticksPerScoreBeat;
        const durTicks = n.durationBeats * ticksPerScoreBeat;
        pushNote(startTick, durTicks, n.midi, false, n.accidental);
      }

      const events = Array.from(byStart.values()).sort((a, b) => a.startTick - b.startTick);
      for (const ev of events) {
        ev.notes.sort((a, b) => a.midi - b.midi);
      }
      return events;
    };

    const rhEvents = buildStaffEvents('rh');
    const lhEvents = buildStaffEvents('lh');
    carryTies = nextCarryTies;

    const rhVoices = splitStaffIntoVoices(rhEvents);
    const lhVoices = splitStaffIntoVoices(lhEvents);

    // Staff 1 (Treble / RH) — Voice 1 (+ optional Voice 2)
    measuresXml += buildVoiceXml(rhVoices.voice1, measureTicks, 1, 1, keyFifths, groupSizeTicks);
    if (rhVoices.voice2.length > 0) {
      measuresXml += `      <backup><duration>${measureTicks}</duration></backup>\n`;
      measuresXml += buildVoiceXml(rhVoices.voice2, measureTicks, 2, 1, keyFifths, groupSizeTicks);
    }

    // Rewind to beat 1 for Staff 2 (Lower / LH) — Voice 5 (+ optional Voice 6)
    measuresXml += `      <backup><duration>${measureTicks}</duration></backup>\n`;
    measuresXml += buildVoiceXml(lhVoices.voice1, measureTicks, 5, 2, keyFifths, groupSizeTicks);
    if (lhVoices.voice2.length > 0) {
      measuresXml += `      <backup><duration>${measureTicks}</duration></backup>\n`;
      measuresXml += buildVoiceXml(lhVoices.voice2, measureTicks, 6, 2, keyFifths, groupSizeTicks);
    }

    if (m === totalMeasures) {
      measuresXml +=
        `      <barline location="right">\n` +
        `        <bar-style>light-heavy</bar-style>\n` +
        `      </barline>\n`;
    }

    measuresXml += `    </measure>\n`;
  }

  return `${header}${measuresXml}  </part>\n</score-partwise>\n`;
}
