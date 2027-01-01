import type { RecordedMidiEvent } from '../types/midi';
import { buildScoreTimeline } from './scoreTimeline';
import { unzipSync, strFromU8 } from 'fflate';
import type {
  AccidentalKind,
  HandId,
  KeySignatureChange,
  ScoreNote,
  TrainingPiece,
} from '../types/training';

const BEAT_UNIT_QUARTER_FACTOR: Record<string, number> = {
  whole: 4,
  half: 2,
  quarter: 1,
  eighth: 0.5,
  '16th': 0.25,
  '32nd': 0.125,
};

/**
 * Converts a MusicXML <metronome> marking (e.g. dotted-quarter = 52 in 9/8 or half = 60 in 2/2)
 * into an equivalent quarter-note BPM.
 */
export function computeMetronomeQuarterBpm(
  perMinute: number,
  beatUnit?: string | null,
  dotCount = 0
): number {
  const unitFactor = BEAT_UNIT_QUARTER_FACTOR[beatUnit?.trim().toLowerCase() ?? 'quarter'] ?? 1;
  const dotFactor = dotCount >= 2 ? 1.75 : dotCount === 1 ? 1.5 : 1;
  return Math.round(perMinute * unitFactor * dotFactor);
}

const KEY_LABELS_BY_FIFTHS: Record<number, string> = {
  [-7]: 'Cb Major',
  [-6]: 'Gb Major',
  [-5]: 'Db Major',
  [-4]: 'Ab Major',
  [-3]: 'Eb Major',
  [-2]: 'Bb Major',
  [-1]: 'F Major',
  0: 'C Major',
  1: 'G Major',
  2: 'D Major',
  3: 'A Major',
  4: 'E Major',
  5: 'B Major',
  6: 'F# Major',
  7: 'C# Major',
};

const STEP_SEMITONES: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

export function fifthsToKeyLabel(fifths: number): string {
  const clamped = Math.max(-7, Math.min(7, Math.round(fifths)));
  return KEY_LABELS_BY_FIFTHS[clamped] ?? 'C Major';
}

function cleanTitleFromFileName(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || 'Uploaded Sheet';
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function roundBeat(value: number): number {
  return Math.round(value * 16) / 16;
}

/**
 * Parses uncompressed MusicXML (.musicxml / .xml) in the browser.
 * Preserves grand staff RH/LH hand assignment, chords, ties, key & time signatures, and tempo.
 */
export function parseMusicXmlText(xmlText: string, fileName: string): TrainingPiece {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');

  const parseError = doc.querySelector('parsererror');
  if (parseError) {
    throw new Error('This XML file could not be read as valid MusicXML.');
  }

  const titleEl =
    doc.querySelector('work > work-title') ??
    doc.querySelector('movement-title') ??
    doc.querySelector('credit-words');
  const title = titleEl?.textContent?.trim() || cleanTitleFromFileName(fileName);

  const composerEl =
    doc.querySelector('identification > creator[type="composer"]') ??
    doc.querySelector('identification > creator');
  const composer = composerEl?.textContent?.trim() || '';

  const parts = Array.from(doc.querySelectorAll('score-partwise > part'));
  if (parts.length === 0) {
    throw new Error('No playable parts found. Only standard partwise MusicXML files are supported.');
  }

  let keyFifths = 0;
  let timeBeats = 4;
  let timeBeatType = 4;
  let bpm = 96;
  let maxMeasureCount = 1;
  const notes: ScoreNote[] = [];
  const keyChangesMap = new Map<number, number>();
  const drafts: Parameters<typeof buildScoreTimeline>[0][number][] = [];

  // Process up to 2 piano parts (either 1 grand-staff part with staff 1 & 2, or 2 separate hand parts)
  const activeParts = parts.slice(0, 2);

  activeParts.forEach((partEl, partIndex) => {
    const measures = Array.from(partEl.querySelectorAll(':scope > measure'));
    maxMeasureCount = Math.max(maxMeasureCount, measures.length);

    let divisions = 1;
    let currentTimeBeats = timeBeats;
    let currentTimeBeatType = timeBeatType;
    const openTies = new Map<string, ScoreNote>();

    measures.forEach((measureEl, mIdx) => {
      const measureNum = mIdx + 1;
      let cursorTicks = 0;
      let lastNoteStartTicks = 0;
      let playedQuarters = 0;
      let fullRest = false;
      if (partIndex > 0 && drafts[mIdx]) {
        currentTimeBeats = drafts[mIdx].beats;
        currentTimeBeatType = drafts[mIdx].beatType;
      }

      // Read attributes (divisions, key, time)
      const attrEl = measureEl.querySelector(':scope > attributes');
      if (attrEl) {
        const divText = attrEl.querySelector('divisions')?.textContent;
        if (divText) {
          const parsedDiv = parseFloat(divText);
          if (Number.isFinite(parsedDiv) && parsedDiv > 0) divisions = parsedDiv;
        }
        const fifthsText = attrEl.querySelector('key > fifths')?.textContent;
        if (fifthsText && partIndex === 0) {
          const f = parseInt(fifthsText, 10);
          if (Number.isFinite(f)) {
            const clampedF = clamp(f, -7, 7);
            if (mIdx === 0) keyFifths = clampedF;
            keyChangesMap.set(measureNum, clampedF);
          }
        }
        const beatsText = attrEl.querySelector('time > beats')?.textContent;
        const beatTypeText = attrEl.querySelector('time > beat-type')?.textContent;
        if (beatsText && beatTypeText) {
          const b = parseInt(beatsText, 10);
          const bt = parseInt(beatTypeText, 10);
          if (Number.isFinite(b) && b >= 1 && b <= 12) {
            currentTimeBeats = b;
            if (mIdx === 0 && partIndex === 0) timeBeats = b;
          }
          if (Number.isFinite(bt) && [2, 4, 8, 16].includes(bt)) {
            currentTimeBeatType = bt;
            if (mIdx === 0 && partIndex === 0) timeBeatType = bt;
          }
        }
      }

      // Detect tempo if marked
      const soundTempo = measureEl.querySelector('sound[tempo]')?.getAttribute('tempo');
      if (soundTempo && mIdx === 0) {
        const parsedTempo = Math.round(parseFloat(soundTempo));
        if (Number.isFinite(parsedTempo) && parsedTempo >= 30 && parsedTempo <= 240) {
          bpm = parsedTempo;
        }
      } else if (mIdx === 0) {
        const metroEl = measureEl.querySelector('direction metronome');
        const perMin = metroEl?.querySelector('per-minute')?.textContent;
        if (metroEl && perMin) {
          const rawPerMin = parseFloat(perMin);
          if (Number.isFinite(rawPerMin) && rawPerMin > 0) {
            const beatUnit = metroEl.querySelector('beat-unit')?.textContent;
            const dotCount = metroEl.querySelectorAll('beat-unit-dot').length;
            const parsedTempo = computeMetronomeQuarterBpm(rawPerMin, beatUnit, dotCount);
            if (Number.isFinite(parsedTempo) && parsedTempo >= 30 && parsedTempo <= 240) {
              bpm = parsedTempo;
            }
          }
        }
      }

      // Quarter-note beat scaling factor for beatType (e.g., 4 -> 1.0, 8 -> 0.5)
      const ticksPerBeat = divisions * (4 / currentTimeBeatType);
      const ticksPerScoreBeat = divisions * (4 / timeBeatType);
      const nominalTicks = currentTimeBeats * ticksPerBeat;

      const children = Array.from(measureEl.children);
      for (const child of children) {
        const tag = child.tagName.toLowerCase();
        if (tag === 'backup') {
          const dur = parseFloat(child.querySelector('duration')?.textContent ?? '0');
          if (Number.isFinite(dur)) cursorTicks = Math.max(0, cursorTicks - dur);
          continue;
        }
        if (tag === 'forward') {
          const dur = parseFloat(child.querySelector('duration')?.textContent ?? '0');
          if (Number.isFinite(dur)) cursorTicks += dur;
          playedQuarters = Math.max(playedQuarters, cursorTicks / divisions);
          continue;
        }
        if (tag !== 'note') continue;

        // Skip grace notes cleanly
        if (child.querySelector('grace')) continue;

        const isChord = Boolean(child.querySelector('chord'));
        const rest = child.querySelector('rest');
        const fullBarRest = rest?.getAttribute('measure') === 'yes';
        const durTicks = parseFloat(child.querySelector('duration')?.textContent ?? '0');
        const safeDurTicks = Number.isFinite(durTicks) && durTicks > 0
          ? durTicks : fullBarRest ? nominalTicks : ticksPerBeat;

        const noteStartTicks = isChord ? lastNoteStartTicks : cursorTicks;
        if (!isChord) {
          lastNoteStartTicks = cursorTicks;
          cursorTicks += safeDurTicks;
        }

        playedQuarters = Math.max(playedQuarters, (noteStartTicks + safeDurTicks) / divisions);
        if (rest) {
          fullRest ||= fullBarRest;
          continue;
        }

        const pitchEl = child.querySelector('pitch');
        if (!pitchEl) continue;

        const step = (pitchEl.querySelector('step')?.textContent ?? 'C').trim().toUpperCase();
        const alter = parseInt(pitchEl.querySelector('alter')?.textContent ?? '0', 10) || 0;
        const octave = parseInt(pitchEl.querySelector('octave')?.textContent ?? '4', 10);
        if (!Number.isFinite(octave) || !(step in STEP_SEMITONES)) continue;

        const midi = clamp((octave + 1) * 12 + STEP_SEMITONES[step] + alter, 21, 108);

        const staffText = child.querySelector('staff')?.textContent;
        const staffNum = staffText ? parseInt(staffText, 10) : NaN;
        let hand: HandId;
        if (staffNum === 1) hand = 'rh';
        else if (staffNum === 2) hand = 'lh';
        else if (activeParts.length === 2) hand = partIndex === 0 ? 'rh' : 'lh';
        else hand = midi < 60 ? 'lh' : 'rh';

        const accText = child.querySelector('accidental')?.textContent?.trim().toLowerCase();
        const accidental: AccidentalKind =
          accText === 'sharp'
            ? 'sharp'
            : accText === 'flat'
              ? 'flat'
              : accText === 'natural'
                ? 'natural'
                : null;

        const ties = Array.from(child.querySelectorAll('tie, tied'));
        const tieStart = ties.some((tie) => tie.getAttribute('type') === 'start');
        const tieStop = ties.some((tie) => tie.getAttribute('type') === 'stop');
        const voice = child.querySelector('voice')?.textContent ?? '1';
        const tieId = `${staffText ?? hand}:${voice}:${midi}`;
        const durationBeats = safeDurTicks / ticksPerScoreBeat;
        const prior = tieStop ? openTies.get(tieId) : undefined;
        if (prior) {
          prior.durationBeats += durationBeats;
          if (!tieStart) openTies.delete(tieId);
          continue;
        }

        const note: ScoreNote = {
          id: `mxml-p${partIndex}-m${measureNum}-${notes.length}`,
          midi,
          measure: measureNum,
          beat: 1 + noteStartTicks / ticksPerBeat,
          startBeat: noteStartTicks / ticksPerScoreBeat,
          durationBeats,
          hand,
          accidental,
        };
        notes.push(note);
        if (tieStart) openTies.set(tieId, note);
      }

      const previous = drafts[mIdx];
      if (previous) {
        previous.playedQuarters = Math.max(previous.playedQuarters, playedQuarters);
        previous.fullRest ||= fullRest;
      } else {
        drafts[mIdx] = {
          beats: currentTimeBeats,
          beatType: currentTimeBeatType,
          playedQuarters,
          implicit: measureEl.getAttribute('implicit') === 'yes',
          fullRest,
        };
      }
    });
  });

  if (notes.length === 0) {
    throw new Error('No pitched notes were found inside this MusicXML file.');
  }

  const measureTimeline = buildScoreTimeline(drafts, timeBeatType);
  for (const note of notes) note.startBeat += measureTimeline[note.measure - 1].startBeat;
  notes.sort((a, b) => a.startBeat - b.startBeat || a.midi - b.midi);

  const rhCount = notes.filter((n) => n.hand === 'rh').length;
  const lhCount = notes.filter((n) => n.hand === 'lh').length;

  const keyChanges: KeySignatureChange[] = Array.from(keyChangesMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([measure, fifths]) => ({ measure, fifths }));

  return {
    id: `mxml-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title,
    composer,
    sourceType: 'musicxml',
    keySignatureFifths: keyFifths,
    keySignatureLabel: fifthsToKeyLabel(keyFifths),
    keyChanges: keyChanges.length > 0 ? keyChanges : undefined,
    timeSignatureBeats: timeBeats,
    timeSignatureBeatType: timeBeatType,
    measureTimeline,
    bpm,
    totalMeasures: Math.max(
      maxMeasureCount,
      notes.reduce((m, n) => Math.max(m, n.measure), 1)
    ),
    notes,
    analysisNotes: `Parsed locally from MusicXML · ${notes.length} notes (${rhCount} RH, ${lhCount} LH) with exact score timing.`,
    createdAt: Date.now(),
    hasRawMusicXml: true,
  };
}

/**
 * Decompresses a .mxl (Compressed MusicXML ZIP archive) 100% locally in the browser
 * and returns both the parsed TrainingPiece and the unmodified MusicXML string for OSMD.
 */
export async function parseMxlFileWithRaw(
  arrayBuffer: ArrayBuffer,
  fileName: string
): Promise<{ piece: TrainingPiece; rawXml: string }> {
  let archive: Record<string, Uint8Array>;
  try {
    archive = unzipSync(new Uint8Array(arrayBuffer));
  } catch {
    throw new Error('Could not unzip this .mxl file. Make sure it is a valid compressed MusicXML archive.');
  }

  let rootPath: string | null = null;
  const containerEntry = archive['META-INF/container.xml'];
  if (containerEntry) {
    const containerXml = strFromU8(containerEntry);
    const parser = new DOMParser();
    const containerDoc = parser.parseFromString(containerXml, 'application/xml');
    const rootFile = containerDoc.querySelector('rootfile[full-path]')?.getAttribute('full-path');
    if (rootFile && archive[rootFile]) {
      rootPath = rootFile;
    }
  }

  if (!rootPath) {
    rootPath =
      Object.keys(archive).find(
        (key) =>
          !key.startsWith('META-INF/') &&
          (key.toLowerCase().endsWith('.musicxml') || key.toLowerCase().endsWith('.xml'))
      ) ?? null;
  }

  if (!rootPath || !archive[rootPath]) {
    throw new Error('No MusicXML score found inside this .mxl archive.');
  }

  const rawXml = strFromU8(archive[rootPath]);
  const piece = parseMusicXmlText(rawXml, fileName);
  return { piece, rawXml };
}

export async function parseMxlFile(
  arrayBuffer: ArrayBuffer,
  fileName: string
): Promise<TrainingPiece> {
  const { piece } = await parseMxlFileWithRaw(arrayBuffer, fileName);
  return piece;
}

const asciiChunkDecoder = new TextDecoder();

/**
 * Standard MIDI File (SMF Format 0 & 1) binary parser.
 * Converts MIDI tracks into measure-aligned ScoreNotes with RH/LH hand separation.
 */
export function parseMidiFile(
  arrayBuffer: ArrayBuffer, fileName: string,
  capturePerformance?: (events: RecordedMidiEvent[], duration: number) => void,
): TrainingPiece {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);

  if (bytes.length < 14 || asciiChunkDecoder.decode(bytes.subarray(0, 4)) !== 'MThd') {
    throw new Error('This file is not a valid Standard MIDI (.mid) file.');
  }

  const headerLen = view.getUint32(4, false);
  if (headerLen < 6 || 8 + headerLen > bytes.length) {
    throw new Error('The MIDI file header is truncated or invalid.');
  }
  if (view.getUint16(8, false) > 1) {
    throw new Error('Only Standard MIDI Format 0 and 1 files are supported.');
  }
  const trackCount = view.getUint16(10, false);
  const division = view.getUint16(12, false);
  if (division & 0x8000) {
    throw new Error('SMPTE timecode MIDI files are not supported. Use standard PPQ MIDI files.');
  }
  const ticksPerQuarter = Math.max(1, division);

  let offset = 8 + headerLen;
  let bpm = 104;
  let hasOpeningTempo = false;
  let hasOpeningTimeSig = false;
  let timeBeats = 4;
  let timeBeatType = 4;
  let foundTrackName = '';

  const rawKeyEvents: Array<{ tick: number; fifths: number }> = [];

  interface RawMidiNote {
    trackIndex: number;
    channel: number;
    midi: number;
    startTick: number;
    endTick: number;
  }

  const rawNotes: RawMidiNote[] = [];
  const performanceEvents: RecordedMidiEvent[] = [];
  const tempoChanges: Array<{ tick: number; secondsPerQuarter: number }> = [];
  let lastTick = 0;
  const tracksWithNotes = new Set<number>();
  const channelsWithNotes = new Set<number>();

  const readVarLen = (pos: { idx: number }, end: number): number => {
    let val = 0;
    let count = 0;
    while (pos.idx < end && count < 4) {
      const b = bytes[pos.idx++];
      val = (val << 7) | (b & 0x7f);
      count++;
      if ((b & 0x80) === 0) break;
    }
    return val;
  };

  let trackIndex = 0;
  while (trackIndex < trackCount && offset + 8 <= bytes.length) {
    const chunkId = asciiChunkDecoder.decode(bytes.subarray(offset, offset + 4));
    const chunkLen = view.getUint32(offset + 4, false);
    offset += 8;
    const trackEnd = offset + chunkLen;
    if (trackEnd > bytes.length) throw new Error('The MIDI file contains a truncated chunk.');

    if (chunkId !== 'MTrk') {
      offset = trackEnd;
      continue;
    }

    const t = trackIndex++;
    const pos = { idx: offset };
    let absTick = 0;
    let runningStatus = 0;
    const activeByKey = new Map<number, number[]>();

    while (pos.idx < trackEnd) {
      const delta = readVarLen(pos, trackEnd);
      absTick += delta;
      lastTick = Math.max(lastTick, absTick);
      if (pos.idx >= trackEnd) break;

      let status = bytes[pos.idx];
      if (status & 0x80) {
        pos.idx++;
        if (status < 0xf0) runningStatus = status;
      } else {
        status = runningStatus;
      }

      if (status === 0xff) {
        // Meta event
        if (pos.idx >= trackEnd) break;
        const metaType = bytes[pos.idx++];
        const len = readVarLen(pos, trackEnd);
        const metaEnd = Math.min(trackEnd, pos.idx + len);

        if (metaType === 0x51 && len === 3 && pos.idx + 3 <= trackEnd) {
          const usPerQuarter =
            (bytes[pos.idx] << 16) | (bytes[pos.idx + 1] << 8) | bytes[pos.idx + 2];
          if (capturePerformance && usPerQuarter > 0) {
            tempoChanges.push({ tick: absTick, secondsPerQuarter: usPerQuarter / 1_000_000 });
          }
          // Keep the opening tempo rather than letting trailing ritardandos overwrite base BPM
          if (usPerQuarter > 0 && !hasOpeningTempo) {
            bpm = clamp(Math.round(60_000_000 / usPerQuarter), 36, 220);
            hasOpeningTempo = true;
          }
        } else if (metaType === 0x58 && len >= 2 && pos.idx + 2 <= trackEnd) {
          if (!hasOpeningTimeSig) {
            timeBeats = clamp(bytes[pos.idx], 1, 12);
            const denomPow = bytes[pos.idx + 1];
            const denom = Math.pow(2, denomPow);
            timeBeatType = [2, 4, 8, 16].includes(denom) ? denom : 4;
            hasOpeningTimeSig = true;
          }
        } else if (metaType === 0x59 && len >= 1 && pos.idx < trackEnd) {
          const signedFifths = bytes[pos.idx] > 127 ? bytes[pos.idx] - 256 : bytes[pos.idx];
          rawKeyEvents.push({ tick: absTick, fifths: clamp(signedFifths, -7, 7) });
        } else if (metaType === 0x03 && !foundTrackName && len > 0) {
          const decoded = new TextDecoder()
            .decode(bytes.slice(pos.idx, metaEnd))
            .replace(/\0/g, '')
            .trim();
          if (decoded && decoded.length > 1) foundTrackName = decoded;
        }

        pos.idx = metaEnd;
        continue;
      }

      if (status === 0xf0 || status === 0xf7) {
        const len = readVarLen(pos, trackEnd);
        pos.idx = Math.min(trackEnd, pos.idx + len);
        continue;
      }

      const cmd = status & 0xf0;
      const ch = status & 0x0f;

      if (cmd === 0xc0 || cmd === 0xd0) {
        pos.idx += 1;
        continue;
      }

      if (pos.idx + 2 > trackEnd) break;
      const d1 = bytes[pos.idx++];
      const d2 = bytes[pos.idx++];

      if (capturePerformance && ch !== 9 && (cmd === 0x80 || cmd === 0x90 || cmd === 0xb0)) {
        performanceEvents.push({ t: absTick, status, data1: d1, data2: d2 });
      }

      // Skip percussion channel 10 (index 9)
      if (ch === 9) continue;

      const noteKey = (ch << 8) | d1;
      if (cmd === 0x90 && d2 > 0) {
        const list = activeByKey.get(noteKey) ?? [];
        list.push(absTick);
        activeByKey.set(noteKey, list);
      } else if (cmd === 0x80 || (cmd === 0x90 && d2 === 0)) {
        const list = activeByKey.get(noteKey);
        if (list && list.length > 0) {
          const startTick = list.shift()!;
          const midi = clamp(d1, 21, 108);
          rawNotes.push({
            trackIndex: t,
            channel: ch,
            midi,
            startTick,
            endTick: Math.max(startTick + Math.round(ticksPerQuarter / 6), absTick),
          });
          tracksWithNotes.add(t);
          channelsWithNotes.add(ch);
        }
      }
    }

    offset = trackEnd;
  }

  if (trackIndex < trackCount && offset < bytes.length) {
    throw new Error('The MIDI file contains a truncated chunk header.');
  }
  if (rawNotes.length === 0) {
    throw new Error('No piano note events were found inside this MIDI file.');
  }

  if (capturePerformance) {
    const tempos = tempoChanges.toSorted((a, b) => a.tick - b.tick);
    const events = performanceEvents.toSorted((a, b) => a.t - b.t);
    let tempoIndex = 0;
    let previousTick = 0;
    let elapsed = 0;
    let millisecondsPerTick = 500 / ticksPerQuarter;
    const timeAt = (tick: number) => {
      while (tempoIndex < tempos.length && tempos[tempoIndex].tick <= tick) {
        const tempo = tempos[tempoIndex++];
        elapsed += (tempo.tick - previousTick) * millisecondsPerTick;
        previousTick = tempo.tick;
        millisecondsPerTick = tempo.secondsPerQuarter * 1000 / ticksPerQuarter;
      }
      return elapsed + (tick - previousTick) * millisecondsPerTick;
    };
    capturePerformance(events.map(event => ({ ...event, t: timeAt(event.t) })), timeAt(lastTick));
  }

  // Decide hand assignment:
  // 1) If exactly 2 distinct note tracks exist, assign higher average pitch track to RH and lower to LH.
  // 2) Otherwise if exactly 2 distinct channels exist (Format-0 MIDI), assign higher average pitch channel to RH.
  const trackOrder = Array.from(tracksWithNotes);
  const channelOrder = Array.from(channelsWithNotes);
  let rhTrackIdx: number | null = null;
  let lhTrackIdx: number | null = null;
  let rhChannel: number | null = null;
  let lhChannel: number | null = null;

  if (trackOrder.length === 2) {
    const avg = (idx: number) => {
      const subset = rawNotes.filter((n) => n.trackIndex === idx);
      return subset.reduce((sum, n) => sum + n.midi, 0) / Math.max(1, subset.length);
    };
    if (avg(trackOrder[0]) >= avg(trackOrder[1])) {
      rhTrackIdx = trackOrder[0];
      lhTrackIdx = trackOrder[1];
    } else {
      rhTrackIdx = trackOrder[1];
      lhTrackIdx = trackOrder[0];
    }
  } else if (channelOrder.length === 2) {
    const avg = (ch: number) => {
      const subset = rawNotes.filter((n) => n.channel === ch);
      return subset.reduce((sum, n) => sum + n.midi, 0) / Math.max(1, subset.length);
    };
    if (avg(channelOrder[0]) >= avg(channelOrder[1])) {
      rhChannel = channelOrder[0];
      lhChannel = channelOrder[1];
    } else {
      rhChannel = channelOrder[1];
      lhChannel = channelOrder[0];
    }
  }

  const ticksPerBeat = ticksPerQuarter * (4 / timeBeatType);
  const ticksPerMeasure = ticksPerBeat * timeBeats;

  // Shift earliest note to beat 0 if the MIDI starts with long leading silence (> 2 measures)
  const minTick = rawNotes.reduce((min, n) => Math.min(min, n.startTick), Infinity);
  const trimTicks = minTick > ticksPerMeasure * 2 ? Math.floor(minTick / ticksPerMeasure) * ticksPerMeasure : 0;

  // Resolve opening key signature & all mid-piece key signature changes (e.g. Db Major -> E Major -> Db Major)
  const keyByMeasure = new Map<number, number>();
  for (const ke of rawKeyEvents) {
    const measureNum = Math.max(1, Math.floor(Math.max(0, ke.tick - trimTicks) / ticksPerMeasure) + 1);
    keyByMeasure.set(measureNum, ke.fifths);
  }
  const keyChanges: KeySignatureChange[] = Array.from(keyByMeasure.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([measure, fifths]) => ({ measure, fifths }));
  const keyFifths = keyChanges[0]?.fifths ?? 0;

  // Snap expressive MIDI durations cleanly to standard musical values (in quarter-note equivalents)
  const STANDARD_QUARTER_DURS = [0.25, 0.375, 0.5, 0.75, 1.0, 1.5, 2.0, 3.0, 4.0, 4.5, 6.0];
  const snapScoreDuration = (rawScoreBeats: number): number => {
    const quarterFactor = 4 / timeBeatType;
    const rawQuarters = rawScoreBeats * quarterFactor;
    let bestQ = rawQuarters;
    let bestDiff = Infinity;
    for (const candidate of STANDARD_QUARTER_DURS) {
      const diff = Math.abs(rawQuarters - candidate);
      if (diff < bestDiff && diff <= candidate * 0.2) {
        bestDiff = diff;
        bestQ = candidate;
      }
    }
    const snappedScoreBeats = bestQ / quarterFactor;
    return clamp(Math.round(snappedScoreBeats * 4) / 4 || 0.5, 0.25, timeBeats * 2);
  };

  // Quantize to 16th/32nd musical grid for clean staff engraving
  const seenNoteKeys = new Set<string>();
  const notes: ScoreNote[] = [];

  rawNotes.forEach((n, idx) => {
    const startBeatRaw = (n.startTick - trimTicks) / ticksPerBeat;
    const quantizedStart = Math.max(0, Math.round(startBeatRaw * 4) / 4);
    const durRaw = (n.endTick - n.startTick) / ticksPerBeat;
    const durationBeats = snapScoreDuration(durRaw);

    const measure = Math.floor(quantizedStart / timeBeats) + 1;
    const beat = roundBeat((quantizedStart % timeBeats) + 1);

    let hand: HandId;
    if (rhTrackIdx !== null && lhTrackIdx !== null) {
      hand = n.trackIndex === lhTrackIdx ? 'lh' : 'rh';
    } else if (rhChannel !== null && lhChannel !== null) {
      hand = n.channel === lhChannel ? 'lh' : 'rh';
    } else {
      hand = n.midi < 60 ? 'lh' : 'rh';
    }

    const dedupKey = `${hand}-${roundBeat(quantizedStart)}-${n.midi}`;
    if (seenNoteKeys.has(dedupKey)) return;
    seenNoteKeys.add(dedupKey);

    notes.push({
      id: `mid-${idx}`,
      midi: n.midi,
      measure,
      beat,
      startBeat: roundBeat(quantizedStart),
      durationBeats,
      hand,
      accidental: null,
    });
  });

  notes.sort((a, b) => a.startBeat - b.startBeat || a.midi - b.midi);

  const totalMeasures = notes.reduce((m, n) => Math.max(m, n.measure), 1);
  const rhCount = notes.filter((n) => n.hand === 'rh').length;
  const lhCount = notes.filter((n) => n.hand === 'lh').length;

  const splitDescription =
    rhTrackIdx !== null
      ? ' using 2-track hand split'
      : rhChannel !== null
        ? ' using 2-channel hand split'
        : ' split at Middle C';

  return {
    id: `mid-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: cleanTitleFromFileName(fileName) || foundTrackName || 'Uploaded MIDI',
    composer: '',
    sourceType: 'midi',
    keySignatureFifths: keyFifths,
    keySignatureLabel: fifthsToKeyLabel(keyFifths),
    keyChanges: keyChanges.length > 0 ? keyChanges : undefined,
    timeSignatureBeats: timeBeats,
    timeSignatureBeatType: timeBeatType,
    bpm,
    totalMeasures,
    notes,
    analysisNotes: `Parsed locally from Standard MIDI · ${notes.length} notes (${rhCount} RH, ${lhCount} LH)${splitDescription}${
      keyChanges.length > 1 ? ` · ${keyChanges.length} key sections` : ''
    }.`,
    createdAt: Date.now(),
  };
}
