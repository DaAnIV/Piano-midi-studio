import type { StandStroke } from '../types/standInk';
import type { DeviceProfile, RecordingTake } from '../types/midi';
import type { PracticeRunRecord, TrainingPiece } from '../types/training';
import { getRawMusicXml, saveRawMusicXml } from './musicXmlCache';

export interface BackupCollections {
  takes: RecordingTake[];
  scores: TrainingPiece[];
  history: PracticeRunRecord[];
  profiles: DeviceProfile[];
  annotations?: StandStroke[];
}

export interface StudioBackup extends BackupCollections {
  format: 'concert-midi-studio';
  version: 1;
  kind: 'library' | 'profiles';
  exportedAt: string;
  musicXml: Record<string, string>;
}

type Validator = (value: unknown) => boolean;
type Dictionary = Record<string, unknown>;

function object(value: unknown): value is Dictionary {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function matches(value: unknown, required: Record<string, Validator>, optional: Record<string, Validator> = {}) {
  return object(value)
    && Object.entries(required).every(([key, valid]) => valid(value[key]))
    && Object.entries(optional).every(([key, valid]) => !Object.hasOwn(value, key) || valid(value[key]));
}

const text = (value: unknown) => typeof value === 'string';
const id = (value: unknown) => typeof value === 'string' && value.length > 0;
const flag = (value: unknown) => typeof value === 'boolean';
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const nonnegative = (value: unknown) => finite(value) && value >= 0;
const positive = (value: unknown): value is number => finite(value) && value > 0;
const count = (value: unknown) => nonnegative(value) && Number.isSafeInteger(value);
const measureNumber = (value: unknown) => positive(value) && Number.isSafeInteger(value) && value <= 100_000;
const midi = (value: unknown) => finite(value) && value >= 0 && value <= 127 && Number.isInteger(value);
const oneOf = (...options: unknown[]): Validator => (value) => options.includes(value);
const list = (validate: Validator): Validator => (value) => Array.isArray(value) && value.every(validate);
const hand = oneOf('lh', 'rh');
const handFilter = oneOf('lh', 'rh', 'both');

const take: Validator = (value) => matches(value, {
  id, name: text, createdAt: nonnegative, durationMs: nonnegative,
  events: list((event) => matches(event, {
    t: nonnegative,
    status: (status) => finite(status) && Number.isInteger(status) && status >= 0x80 && status <= 0xff,
    data1: midi, data2: midi,
  })),
});

const note: Validator = (value) => matches(value, {
  id, midi, measure: measureNumber, beat: positive, startBeat: nonnegative, durationBeats: positive, hand,
}, { accidental: oneOf('sharp', 'flat', 'natural', null) });

const scoreEdit: Validator = (value) => {
  if (!object(value)) return false;
  switch (value.kind) {
    case 'note': return id(value.noteId) && matches(value.changes, {}, { midi, hand, durationBeats: positive });
    case 'delete': return id(value.noteId);
    case 'tempo': return positive(value.bpm);
    case 'restore': return true;
    default: return false;
  }
};

const measure: Validator = (value) => object(value)
  && finite(value.startBeat) && value.startBeat >= 0
  && finite(value.endBeat) && value.endBeat > value.startBeat
  && measureNumber(value.beats) && measureNumber(value.beatType);

const score: Validator = (value) => matches(value, {
  id, title: text, composer: text, sourceType: oneOf('musicxml', 'midi', 'image', 'pdf'),
  keySignatureFifths: finite, keySignatureLabel: text, timeSignatureBeats: measureNumber,
  timeSignatureBeatType: measureNumber, bpm: positive, totalMeasures: measureNumber,
  notes: list(note), analysisNotes: text, createdAt: nonnegative,
}, {
  keyChanges: list((change) => matches(change, { measure: measureNumber, fifths: finite })),
  measureTimeline: list(measure), scoreEdits: list(scoreEdit), hasRawMusicXml: flag,
  archivedAt: nonnegative, lastOpenedAt: nonnegative,
}) && validScoreTimeline(value as TrainingPiece);

function validScoreTimeline(score: TrainingPiece): boolean {
  if (score.notes.some((note) => note.measure > score.totalMeasures)) return false;
  const measures = score.measureTimeline;
  return !measures || (measures.length === score.totalMeasures && measures.every((measure, index) =>
    measure.startBeat === (index ? measures[index - 1].endBeat : 0)
  ));
}

const history: Validator = (value) => matches(value, {
  id, pieceId: id, pieceTitle: text, completedAt: nonnegative, mode: oneOf('tempo', 'wait'),
  handFilter, tempoScale: positive, measureStart: measureNumber, measureEnd: measureNumber,
  totalExpectedNotes: count, correctNotes: count, wrongNotes: count, missedNotes: count,
  timingErrors: count, accuracyPct: nonnegative,
  errors: list((error) => matches(error, {
    id, kind: oneOf('wrong-note', 'missed-note', 'early', 'late'), measure: measureNumber,
    beat: positive, expectedMidi: list(midi), hand: handFilter, timestampMs: nonnegative,
  }, { playedMidi: midi, timingDeltaMs: finite })),
}, {
  measureSummaries: list((row) => matches(row, {
    measure: measureNumber, hand: handFilter, correct: count, timing: count, missed: count, wrong: count,
  })),
  activeDays: list((entry) => matches(entry, {
    day: (value) => text(value) && /^\d{4}-\d{2}-\d{2}$/.test(String(value)),
    milliseconds: nonnegative,
  })),
  detailsPruned: flag,
  guidedPracticeId: id, guidedTargetPct: (value) => finite(value) && value >= 0 && value <= 100,
  attemptedNotes: count, attemptedTargetIds: list(id), sessionId: id, passNumber: count,
  startTempoScale: positive, finishReason: oneOf('completed', 'loop', 'stopped', 'interrupted'),
});

const profileSettings: Validator = (value) => matches(value, {}, {
  theme: oneOf('light', 'dark'), keyboardZoom: oneOf('full', 'touch'),
  liveMode: oneOf('app-audio', 'hw-thru', 'hybrid'),
  soundPreset: oneOf('yamaha-c5', 'mellow-grand', 'bright-stage', 'electric-piano'),
  showWaterfall: flag, volume: nonnegative, reverb: nonnegative, brightness: nonnegative,
  halfDamperEnabled: flag, halfDamperCurve: positive, pedalSourceMode: oneOf('piano', 'external', 'both'),
  velocityCurve: oneOf('normal', 'soft', 'heavy', 'fixed'), transpose: finite, tuningHz: positive,
  hwSostenutoEmulation: flag, mutePianoLocalControl: flag, samePianoThruMode: oneOf('auto', 'handoff', 'on', 'off'),
  waitForNote: flag, midiOutProgram: midi, echoKeyboardToSamePiano: flag,
});

const profile: Validator = (value) => matches(value, {
  id, deviceName: id, updatedAt: nonnegative, settings: profileSettings,
  pedals: list((pedal) => matches(pedal, {
    id: oneOf(1, 2, 3), label: text, hardwareTag: text, fn: oneOf('sustain', 'sostenuto', 'soft', 'off'),
    cc: midi, invert: flag, continuous: flag,
  }, {
    source: oneOf('piano', 'external'), autoDetected: flag,
    calibration: (range) => object(range) && midi(range.rest) && midi(range.pressed) && range.rest !== range.pressed,
  })),
}, { pedalDeviceName: text });

function validCollection(value: unknown, validator: Validator): boolean {
  if (!Array.isArray(value) || !value.every(validator)) return false;
  return new Set(value.map((record) => record.id)).size === value.length;
}

function validMusicXml(xml: unknown): boolean {
  if (!id(xml)) return false;
  const document = new DOMParser().parseFromString(xml as string, 'application/xml');
  return document.getElementsByTagName('parsererror').length === 0
    && ['score-partwise', 'score-timewise'].includes(document.documentElement.localName);
}

const unit = (value: unknown) => finite(value) && value >= 0 && value <= 1;
const inkStroke: Validator = (value) => matches(value, {
  id,
  documentId: id,
  anchor: (anchor) => matches(anchor, { kind: oneOf('page', 'measure'), number: measureNumber }),
  points: (points) => Array.isArray(points) && points.length >= 1 && points.length <= 4096 &&
    points.every((point: unknown) => Array.isArray(point) && point.length === 2 && point.every(unit)),
});

export function parseStudioBackup(source: string): StudioBackup {
  const data: unknown = JSON.parse(source);
  if (!object(data)) throw new Error('Choose a Concert MIDI Studio backup.');
  const legacyRecovery = data.format === undefined && data.version === undefined;
  if (!legacyRecovery && (data.format !== 'concert-midi-studio' || data.version !== 1
    || !oneOf('library', 'profiles')(data.kind) || !text(data.exportedAt))) {
    throw new Error('This backup format or version is unsupported.');
  }

  if (!validCollection(data.takes, take) || !validCollection(data.scores, score)
    || !validCollection(data.history, history) || !validCollection(legacyRecovery ? [] : data.profiles, profile)
    || (data.annotations !== undefined && !validCollection(data.annotations, inkStroke))
    || !object(data.musicXml)) {
    throw new Error('The backup contains invalid or duplicate records.');
  }
  const scores = data.scores as TrainingPiece[];
  const scoreIds = new Set(scores.map((score) => score.id));
  if (!Object.entries(data.musicXml).every(([key, xml]) => scoreIds.has(key) && validMusicXml(xml))) {
    throw new Error('The backup contains invalid or unlinked MusicXML.');
  }
  if (data.kind === 'profiles' && (scoreIds.size || (data.takes as unknown[]).length || (data.history as unknown[]).length || (data.annotations as unknown[] | undefined)?.length)) {
    throw new Error('A profiles backup must contain only device profiles.');
  }
  return {
    format: 'concert-midi-studio', version: 1,
    kind: legacyRecovery ? 'library' : data.kind as StudioBackup['kind'],
    exportedAt: typeof data.exportedAt === 'string' ? data.exportedAt : '',
    takes: data.takes as RecordingTake[],
    scores: scores.map((score) => ({ ...score, hasRawMusicXml: Object.hasOwn(data.musicXml as Dictionary, score.id) || undefined })),
    history: data.history as PracticeRunRecord[],
    profiles: legacyRecovery ? [] : data.profiles as DeviceProfile[],
    ...(data.annotations === undefined ? {} : { annotations: data.annotations as StandStroke[] }),
    musicXml: data.musicXml as Record<string, string>,
  };
}

export function missingBackupRecords<T extends { id: string }>(existing: T[], incoming: T[]): T[] {
  const present = new Set(existing.map((record) => record.id));
  return incoming.filter((record) => !present.has(record.id));
}

export function additionsForBackup(existing: BackupCollections, backup: StudioBackup, profilesOnly: boolean): BackupCollections {
  return {
    takes: profilesOnly ? [] : missingBackupRecords(existing.takes, backup.takes),
    scores: profilesOnly ? [] : missingBackupRecords(existing.scores, backup.scores),
    history: profilesOnly ? [] : missingBackupRecords(existing.history, backup.history),
    profiles: missingBackupRecords(existing.profiles, backup.profiles),
    ...(backup.annotations && !profilesOnly ? { annotations: missingBackupRecords(existing.annotations ?? [], backup.annotations) } : {}),
  };
}

type BackupWriters = { [K in keyof BackupCollections]: (items: NonNullable<BackupCollections[K]>) => Promise<boolean> | boolean };

export async function restoreStudioBackup(
  incoming: BackupCollections,
  musicXml: StudioBackup['musicXml'],
  writers: BackupWriters
) {
  const skipped = new Set<string>();
  for (const score of incoming.scores) {
    const original = Object.hasOwn(musicXml, score.id) ? musicXml[score.id] : undefined;
    if (original !== undefined && await saveRawMusicXml(score.id, original) !== 'committed') skipped.add(score.id);
  }
  const scores = incoming.scores.filter((score) => !skipped.has(score.id));
  const history = incoming.history.filter((run) => !skipped.has(run.pieceId));
  const scoresSaved = scores.length === 0 || await writers.scores(scores);
  const independentRuns = scoresSaved ? history : history.filter((run) =>
    !scores.some((score) => score.id === run.pieceId)
  );
  const annotations = incoming.annotations ?? [];
  const independentAnnotations = annotations.filter((stroke) =>
    !skipped.has(stroke.documentId) && (scoresSaved || !scores.some((score) => score.id === stroke.documentId))
  );
  const writes = await Promise.all([
    incoming.takes.length === 0 || writers.takes(incoming.takes),
    independentRuns.length === 0 || writers.history(independentRuns),
    incoming.profiles.length === 0 || writers.profiles(incoming.profiles),
    independentAnnotations.length === 0 || (writers.annotations?.(independentAnnotations) ?? false),
  ]);
  const count = (writes[0] ? incoming.takes.length : 0)
    + (scoresSaved ? scores.length : 0)
    + (writes[1] ? independentRuns.length : 0)
    + (writes[2] ? incoming.profiles.length : 0)
    + (writes[3] ? independentAnnotations.length : 0);
  return {
    count,
    pending: incoming.takes.length + incoming.scores.length + incoming.history.length + incoming.profiles.length + annotations.length - count,
  };
}

export async function createStudioBackup(data: BackupCollections, kind: StudioBackup['kind']): Promise<StudioBackup> {
  const collections = kind === 'profiles' ? { ...data, takes: [], scores: [], history: [], annotations: undefined } : data;
  const originals = await Promise.all(collections.scores.filter((score) => score.hasRawMusicXml).map(async (score) => {
    try {
      const xml = await getRawMusicXml(score.id);
      return xml === null ? [] : [[score.id, xml]];
    } catch {
      return [];
    }
  }));
  return {
    ...collections, format: 'concert-midi-studio', version: 1, kind,
    exportedAt: new Date().toISOString(), musicXml: Object.fromEntries(originals.flat()),
  };
}

export function downloadStudioBackup(data: StudioBackup, name: string) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
