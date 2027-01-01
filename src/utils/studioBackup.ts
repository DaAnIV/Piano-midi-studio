import type { ScoreFileAttachment, ScoreLibraryEntry } from '../types/scoreLibrary';
import { normalizeMuseScoreUrl } from './scoreLibraryMetadata';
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
  library?: ScoreLibraryEntry[];
  positions?: Array<[string, number]>;
}

export interface StudioBackup extends BackupCollections {
  format: 'concert-midi-studio';
  version: 2;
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

const midiEvents = list(event => matches(event, {
  t: nonnegative,
  status: (status) => finite(status) && Number.isInteger(status) && status >= 0x80 && status <= 0xff,
  data1: midi, data2: midi,
}));
const take: Validator = (value) => {
  if (!object(value) || !matches(value, { id, name: text, createdAt: nonnegative, durationMs: nonnegative })) return false;
  if (value.version === undefined || value.version === 1) return midiEvents(value.events);
  if (value.version !== 2 || !Array.isArray(value.tracks) || value.tracks.length !== 2) return false;
  return value.tracks.every((track, index) => matches(track, {
    id: oneOf(index === 0 ? 'part-1' : 'part-2'), muted: flag, events: midiEvents,
  }));
};

const note: Validator = (value) => matches(value, {
  id, midi, measure: measureNumber, beat: positive, startBeat: nonnegative, durationBeats: positive, hand,
}, { accidental: oneOf('sharp', 'flat', 'natural', null), finger: oneOf(1, 2, 3, 4, 5) });

const scoreEdit: Validator = (value) => {
  if (!object(value)) return false;
  switch (value.kind) {
    case 'note': return id(value.noteId) && matches(value.changes, {}, { midi, hand, durationBeats: positive });
    case 'delete': return id(value.noteId);
    case 'fingering': return id(value.noteId) && oneOf(1, 2, 3, 4, 5, null)(value.finger);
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
}, {
  pedalDeviceName: text,
  timingOffsets: (value) => object(value) && Object.entries(value).every(([key, offset]) =>
    ['usb', 'bluetooth', 'virtual'].includes(key) && finite(offset) && Math.abs(offset) <= 250),
});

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

const fileFormat = oneOf('musicxml', 'mxl', 'midi');
const fileRole = oneOf('practice', 'reference', 'attachment');

function encodeBytes(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let index = 0; index < bytes.length; index += 8192) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
  }
  return btoa(binary);
}

export function isBackupDeviceProfile(value: unknown): value is DeviceProfile {
  return profile(value);
}

export function validateLibraryEntry(value: unknown): asserts value is ScoreLibraryEntry {
  checkLibraryEntry(value, bytes => bytes === null || bytes instanceof ArrayBuffer);
}

function checkLibraryEntry(value: unknown, bytes: Validator) {
  if (!object(value) || !matches(value, {
    id, title: id, composer: text, arranger: text, edition: text, description: text,
    tags: list(text), sourceUrl: text, activeVersionId: id, createdAt: nonnegative,
    files: list(file => matches(file, {
      id, name: id, format: fileFormat, role: fileRole,
      bytes,
    }, { digest: text, cached: flag, removed: flag, superseded: flag })),
    versions: list(version => matches(version, { fileId: id, score })),
  }, { archivedAt: nonnegative, lastOpenedAt: nonnegative, revision: count })) {
    throw new Error('The backup contains an invalid library entry.');
  }
  const entry = value as unknown as ScoreLibraryEntry;
  if (normalizeMuseScoreUrl(entry.sourceUrl) !== entry.sourceUrl) {
    throw new Error('The backup contains an unsupported source link.');
  }
  const fileIds = new Set(entry.files.map(file => file.id));
  const active = entry.versions.find(version => version.score.id === entry.activeVersionId);
  if (fileIds.size !== entry.files.length || !active || !entry.versions.every(version => fileIds.has(version.fileId))) {
    throw new Error('The backup contains invalid attachment or version references.');
  }
  return entry;
}

function decodeLibraryEntry(value: unknown): ScoreLibraryEntry {
  const entry = checkLibraryEntry(value, bytes => bytes === null || (typeof bytes === 'string' && bytes.length > 0));
  const files = (entry.files as unknown as Array<Omit<ScoreFileAttachment, 'bytes'> & { bytes: string | null }>).map(file => ({
    ...file,
    bytes: file.bytes === null ? null : Uint8Array.from(atob(file.bytes), character => character.charCodeAt(0)).buffer,
  }));
  return { ...entry, files };
}

export function parseStudioBackup(source: string): StudioBackup {
  const data: unknown = JSON.parse(source);
  if (!object(data) || data.format !== 'concert-midi-studio' || data.version !== 2 ||
      !oneOf('library', 'profiles')(data.kind) || !text(data.exportedAt)) {
    throw new Error('This backup format or version is unsupported.');
  }
  if (!validCollection(data.takes, take) || !validCollection(data.history, history) ||
    !validCollection(data.profiles, profile) || !Array.isArray(data.library) ||
    (data.annotations !== undefined && !validCollection(data.annotations, inkStroke)) || !object(data.musicXml)) {
    throw new Error('The backup contains invalid or duplicate records.');
  }
  const library = data.library.map(decodeLibraryEntry);
  const scores = library.flatMap(entry => entry.versions.map(version => version.score));
  const scoreIds = new Set(scores.map(score => score.id));
  if (scoreIds.size !== scores.length || new Set(library.map(entry => entry.id)).size !== library.length) {
    throw new Error('The backup contains duplicate scores or versions.');
  }
  if (!Object.entries(data.musicXml).every(([key, xml]) => scoreIds.has(key) && validMusicXml(xml))) {
    throw new Error('The backup contains invalid or unlinked MusicXML.');
  }
  const positions: unknown = data.positions ?? [];
  if (!Array.isArray(positions) || !positions.every((entry): entry is [string, number] =>
    Array.isArray(entry) && entry.length === 2 && id(entry[0]) && nonnegative(entry[1])
  ) || new Set(positions.map(entry => entry[0])).size !== positions.length) {
    throw new Error('The backup contains invalid or duplicate resume positions.');
  }
  if (data.kind === 'profiles' && (library.length || positions.length || (data.takes as unknown[]).length ||
    (data.history as unknown[]).length || (data.annotations as unknown[] | undefined)?.length)) {
    throw new Error('A profiles backup must contain only device profiles.');
  }
  return {
    format: 'concert-midi-studio', version: 2, kind: data.kind as StudioBackup['kind'],
    exportedAt: data.exportedAt as string,
    takes: data.takes as RecordingTake[],
    scores,
    library,
    positions,
    history: data.history as PracticeRunRecord[],
    profiles: data.profiles as DeviceProfile[],
    ...(data.annotations === undefined ? {} : { annotations: data.annotations as StandStroke[] }),
    musicXml: data.musicXml as Record<string, string>,
  };
}

export function missingBackupRecords<T extends { id: string }>(existing: T[], incoming: T[]): T[] {
  const present = new Set(existing.map((record) => record.id));
  return incoming.filter((record) => !present.has(record.id));
}

export function additionsForBackup(existing: BackupCollections, backup: StudioBackup, profilesOnly: boolean): BackupCollections {
  const existingIds = new Set(existing.scores.map(score => score.id));
  const library = profilesOnly ? [] : missingBackupRecords(existing.library ?? [], backup.library ?? []).filter(entry =>
    !entry.versions.some(version => existingIds.has(version.score.id)));
  const scores = library.flatMap(entry => entry.versions.map(version => version.score));
  const allowed = new Set([...existingIds, ...scores.map(score => score.id)]);
  const incomingVersions = new Set(backup.scores.map(score => score.id));
  const hasVersion = (id: string) => allowed.has(id) || !incomingVersions.has(id);
  const previousPositions = new Set((existing.positions ?? []).map(([id]) => id));
  return {
    takes: profilesOnly ? [] : missingBackupRecords(existing.takes, backup.takes),
    scores,
    library,
    positions: profilesOnly ? [] : (backup.positions ?? []).filter(([id]) => hasVersion(id) && !previousPositions.has(id)),
    history: profilesOnly ? [] : missingBackupRecords(existing.history, backup.history).filter(run => hasVersion(run.pieceId)),
    profiles: missingBackupRecords(existing.profiles, backup.profiles),
    ...(backup.annotations && !profilesOnly ? { annotations: missingBackupRecords(existing.annotations ?? [], backup.annotations)
      .filter(stroke => hasVersion(stroke.documentId)) } : {}),
  };
}

type BackupWriters = Pick<{ [K in keyof BackupCollections]: (items: NonNullable<BackupCollections[K]>) => Promise<boolean> | boolean },
  'takes' | 'history' | 'profiles' | 'annotations'> & {
  library: (entries: ScoreLibraryEntry[]) => Promise<boolean> | boolean;
  positions?: (positions: Array<[string, number]>) => boolean;
};

export async function restoreStudioBackup(
  incoming: BackupCollections,
  musicXml: StudioBackup['musicXml'],
  writers: BackupWriters
) {
  const requested = incoming.library ?? [];
  const blocked = new Set<string>();
  const ready: ScoreLibraryEntry[] = [];
  for (const entry of requested) {
    let canSave = true;
    for (const version of entry.versions) {
      const versionId = version.score.id;
      const original = Object.hasOwn(musicXml, versionId) ? musicXml[versionId] : undefined;
      if (original !== undefined && await saveRawMusicXml(versionId, original) !== 'committed') canSave = false;
    }
    if (canSave) ready.push(entry);
    else entry.versions.forEach(version => blocked.add(version.score.id));
  }
  const librarySaved = ready.length === 0 || await writers.library(ready);
  if (!librarySaved) ready.forEach(entry => entry.versions.forEach(version => blocked.add(version.score.id)));
  const runs = incoming.history.filter(run => !blocked.has(run.pieceId));
  const annotations = (incoming.annotations ?? []).filter(stroke => !blocked.has(stroke.documentId));
  const positions = (incoming.positions ?? []).filter(([id]) => !blocked.has(id));
  const positionsSaved = positions.length === 0 || writers.positions?.(positions);
  const writes = await Promise.all([
    incoming.takes.length === 0 || writers.takes(incoming.takes),
    runs.length === 0 || writers.history(runs),
    incoming.profiles.length === 0 || writers.profiles(incoming.profiles),
    annotations.length === 0 || (writers.annotations?.(annotations) ?? false),
  ]);
  const count = (writes[0] ? incoming.takes.length : 0)
    + (librarySaved ? ready.length : 0)
    + (writes[1] ? runs.length : 0)
    + (writes[2] ? incoming.profiles.length : 0)
    + (writes[3] ? annotations.length : 0)
    + (positionsSaved ? positions.length : 0);
  return {
    count,
    pending: incoming.takes.length + requested.length + incoming.history.length + incoming.profiles.length + (incoming.annotations?.length ?? 0) + (incoming.positions?.length ?? 0) - count,
  };
}

export async function createStudioBackup(data: BackupCollections, kind: StudioBackup['kind']): Promise<StudioBackup> {
  const collections = kind === 'profiles'
    ? { ...data, takes: [], library: [], scores: [], history: [], annotations: undefined, positions: [] }
    : data;
  const originals = await Promise.all(collections.scores.filter((score) => score.hasRawMusicXml).map(async (score) => {
    try {
      const xml = await getRawMusicXml(score.id);
      return xml === null ? [] : [[score.id, xml]];
    } catch {
      return [];
    }
  }));
  return {
    ...collections, library: collections.library ?? [], format: 'concert-midi-studio', version: 2, kind,
    exportedAt: new Date().toISOString(), musicXml: Object.fromEntries(originals.flat()),
  };
}

export function downloadStudioBackup(data: StudioBackup, name: string) {
  const { scores: _scores, library, ...collections } = data;
  const payload = {
    ...collections,
    library: (library ?? []).map(entry => ({
      ...entry,
      files: entry.files.map(file => ({ ...file, bytes: file.bytes ? encodeBytes(file.bytes) : null })),
    })),
  };
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
