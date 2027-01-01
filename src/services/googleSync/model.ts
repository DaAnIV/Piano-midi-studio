import type { DeviceProfile, StudioSettings, ThemePreference } from '../../types/midi';
import type { ScoreFileAttachment, ScoreLibraryEntry } from '../../types/scoreLibrary';
import { isBackupDeviceProfile, validateLibraryEntry } from '../../utils/studioBackup';

export const preferenceKeys = [
  'keyboardZoom', 'soundPreset', 'showWaterfall', 'volume', 'reverb', 'brightness',
  'halfDamperEnabled', 'halfDamperCurve', 'velocityCurve', 'transpose', 'tuningHz', 'waitForNote',
] as const;
export type Preferences = Pick<StudioSettings, typeof preferenceKeys[number]> & { themePreference: ThemePreference };
type PreferenceKey = keyof Preferences;

export function sharedPreferences(settings: StudioSettings, themePreference: ThemePreference): Preferences {
  return { ...Object.fromEntries(preferenceKeys.map(key => [key, settings[key]])) as Omit<Preferences, 'themePreference'>, themePreference };
}

const preferenceChecks: { [Key in PreferenceKey]: (value: unknown) => boolean } = {
  keyboardZoom: value => value === 'touch' || value === 'full',
  soundPreset: value => ['yamaha-c5', 'mellow-grand', 'bright-stage', 'electric-piano'].includes(typeof value === 'string' ? value : ''),
  showWaterfall: value => typeof value === 'boolean',
  volume: value => inRange(value, 0, 1),
  reverb: value => inRange(value, 0, 1),
  brightness: value => inRange(value, 0, 1),
  halfDamperEnabled: value => typeof value === 'boolean',
  halfDamperCurve: value => inRange(value, 0.1, 10),
  velocityCurve: value => ['normal', 'soft', 'heavy', 'fixed'].includes(typeof value === 'string' ? value : ''),
  transpose: value => inRange(value, -48, 48) && Number.isInteger(value),
  tuningHz: value => inRange(value, 400, 500),
  waitForNote: value => typeof value === 'boolean',
  themePreference: value => value === 'light' || value === 'dark' || value === 'system',
};

function inRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

export function portableProfile(profile: DeviceProfile): DeviceProfile {
  const { timingOffsets: _timingOffsets, ...rest } = profile;
  return {
    ...rest,
    settings: {
      ...rest.settings,
      liveMode: 'app-audio', mutePianoLocalControl: false, samePianoThruMode: 'auto', midiOutProgram: 0,
    },
  };
}

type StoredFile = Omit<ScoreFileAttachment, 'bytes'> & { blob: string | null };
export type StoredScore = Omit<ScoreLibraryEntry, 'files'> & { files: StoredFile[] };

type ChangeBody =
  | { kind: 'score'; key: string; value: StoredScore | null }
  | { kind: 'profile'; key: string; value: DeviceProfile | null }
  | { kind: 'preference'; key: PreferenceKey; value: Preferences[PreferenceKey] };
export type SyncChange = ChangeBody & { id: string; parent: string | null; clock: number };
export type NewChange = ChangeBody & { parent?: string | null };

export function validPreference(key: string, value: unknown): key is PreferenceKey {
  return Object.hasOwn(preferenceChecks, key) && preferenceChecks[key as PreferenceKey](value);
}

function identifier(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 300 && !['__proto__', 'constructor', 'prototype'].includes(value);
}

export function decodeBatch(value: unknown): SyncChange[] {
  const batch = value as { version?: number; changes?: unknown[] } | null;
  if (batch?.version !== 1 || !Array.isArray(batch.changes) || batch.changes.length > 100) {
    throw new Error('This Google Drive sync format is unsupported.');
  }
  return batch.changes.map(item => {
    const change = item as SyncChange | null;
    if (!change || !identifier(change.id) || !identifier(change.key) ||
      !Number.isSafeInteger(change.clock) || change.clock < 1 ||
      !(change.parent === null || identifier(change.parent)) || change.id === change.parent) {
      throw new Error('A Google Drive sync change is invalid.');
    }
    switch (change.kind) {
      case 'preference':
        if (validPreference(change.key, change.value)) return change;
        break;
      case 'profile':
        if (change.value === null) return change;
        if (isBackupDeviceProfile(change.value) && change.key === change.value.id) {
          return { ...change, value: portableProfile(change.value) };
        }
        break;
      case 'score':
        if (change.value === null) return change;
        if (change.value.id === change.key && Array.isArray(change.value.files) && change.value.files.every(file =>
          file && (file.blob === null || (typeof file.blob === 'string' && /^[a-f0-9]{64}$/.test(file.blob))))) {
          validateLibraryEntry({ ...change.value, files: change.value.files.map(file => ({ ...file, bytes: null })) });
          return change;
        }
        break;
    }
    throw new Error('A Google Drive sync record is invalid.');
  });
}

function compareChanges(left: SyncChange, right: SyncChange) {
  return right.clock - left.clock || (left.id < right.id ? 1 : left.id > right.id ? -1 : 0);
}

export function currentChanges(changes: SyncChange[]) {
  const groups = new Map<string, SyncChange[]>();
  const byId = new Map(changes.map(change => [change.id, change]));
  const superseded = new Set<string>();
  for (const change of changes) {
    const parent = change.parent ? byId.get(change.parent) : undefined;
    if (parent?.kind === change.kind && parent.key === change.key && parent.clock < change.clock) {
      superseded.add(parent.id);
    }
  }
  for (const change of changes) {
    if (superseded.has(change.id)) continue;
    const key = change.kind + ':' + change.key;
    const group = groups.get(key) ?? [];
    group.push(change);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    group.sort((left, right) => Number(right.value === null) - Number(left.value === null) || compareChanges(left, right));
  }
  return groups;
}

function conflictScore(value: StoredScore, key: string): StoredScore {
  const versions = value.versions.map(version => ({
    ...version,
    score: { ...version.score, id: key + ':' + version.score.id },
  }));
  return { ...value, id: key, title: value.title + ' (sync conflict)', versions, activeVersionId: key + ':' + value.activeVersionId };
}

export function projectChanges(changes: SyncChange[]) {
  const groups = currentChanges(changes);
  const preferences: Partial<Preferences> = {};
  const scores: StoredScore[] = [];
  const profiles: DeviceProfile[] = [];
  const managedProfileIds: string[] = [];
  for (const group of groups.values()) {
    const [winner] = group;
    if (winner.kind === 'preference') {
      Object.assign(preferences, { [winner.key]: winner.value });
      continue;
    }
    if (winner.kind === 'profile') managedProfileIds.push(winner.key);
    for (const change of group) {
      if (change.kind === 'preference' || change.value === null) continue;
      const conflict = change !== winner;
      if (conflict && group.slice(0, group.indexOf(change)).some(previous =>
        JSON.stringify(previous.value) === JSON.stringify(change.value))) continue;
      const key = conflict ? 'conflict:' + change.id : change.key;
      if (conflict && groups.has(change.kind + ':' + key)) continue;
      if (change.kind === 'score') scores.push(conflict ? conflictScore(change.value, key) : change.value);
      else profiles.push(conflict ? { ...change.value, id: key, deviceName: change.value.deviceName + ' (sync conflict)' } : change.value);
    }
  }
  scores.sort((left, right) => right.createdAt - left.createdAt || left.id.localeCompare(right.id));
  profiles.sort((left, right) => right.updatedAt - left.updatedAt || left.id.localeCompare(right.id));
  return { preferences, scores, profiles, managedProfileIds: managedProfileIds.sort() };
}
