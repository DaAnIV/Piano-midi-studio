import { get, set, update } from 'idb-keyval';
import type { DeviceProfile } from '../../types/midi';
import type { ScoreLibraryEntry } from '../../types/scoreLibrary';
import { saveRawMusicXml, setMusicXmlWorkspace } from '../../utils/musicXmlCache';
import { authorize, authorizationConfigured, disconnectAuthorization, nativeAuthorizationAvailable, type AccessToken } from './authorization';
import { batchName, blobName, DriveError, isBatch, SyncDrive } from './drive';
import { currentChanges, decodeBatch, portableProfile, projectChanges, validPreference,
  type NewChange, type Preferences, type StoredScore, type SyncChange } from './model';

interface Account { id: string; label: string }
interface Batch { id: string; changeIds: string[]; driveId?: string }
interface Workspace {
  changes: SyncChange[];
  pending: string[];
  batches: Batch[];
  uploads: Record<string, string>;
  seenFiles: string[];
  lastSync: number | null;
}

interface Seed {
  preferences: Preferences;
  scores: ScoreLibraryEntry[];
  profiles: DeviceProfile[];
}

interface Snapshot {
  account: Account | null;
  preferences: Partial<Preferences>;
  scores: ScoreLibraryEntry[];
  profiles: DeviceProfile[];
  managedProfileIds: string[];
  pending: number;
  libraryReady: boolean;
  lastSync: number | null;
  status: 'local' | 'connecting' | 'syncing' | 'synced' | 'offline' | 'reconnect' | 'error';
  error: string | null;
}

const activeKey = 'studio.googleSync.account.v1';
const workspaceKey = (account: string) => 'studio.googleSync.v1:' + encodeURIComponent(account);
const bytesKey = (account: string, hash: string) => workspaceKey(account) + ':blob:' + hash;
const emptyWorkspace = (): Workspace => ({
  changes: [], pending: [], batches: [], uploads: {}, seenFiles: [], lastSync: null,
});
const initial: Snapshot = {
  account: null, preferences: {}, scores: [], profiles: [], managedProfileIds: [], pending: 0,
  lastSync: null, libraryReady: false, status: 'local', error: null,
};

async function digest(bytes: ArrayBuffer) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(hash, part => part.toString(16).padStart(2, '0')).join('');
}

async function storeScore(account: string, score: ScoreLibraryEntry): Promise<StoredScore> {
  const files = await Promise.all(score.files.map(async ({ bytes, ...file }) => {
    if (!bytes) return { ...file, blob: null };
    const blob = await digest(bytes);
    const key = bytesKey(account, blob);
    if (!(await get(key))) await set(key, bytes);
    return { ...file, blob };
  }));
  return { ...score, files };
}

function comparableScore({ lastOpenedAt: _opened, revision: _revision, ...score }: StoredScore) {
  return JSON.stringify(score);
}

async function readScore(account: string, score: StoredScore): Promise<ScoreLibraryEntry> {
  const files = await Promise.all(score.files.map(async ({ blob, ...file }) => {
    const bytes = blob ? await get<ArrayBuffer>(bytesKey(account, blob)) : null;
    if (blob && !bytes) throw new Error('A synced score attachment is missing.');
    return { ...file, bytes: bytes ?? null };
  }));
  return { ...score, files };
}

async function prepareEngraving(account: string, scores: ScoreLibraryEntry[]) {
  if (!scores.length) return;
  const { parseLibraryAttachment } = await import('../../utils/scoreLibraryFiles');
  for (const entry of scores) {
    for (const version of entry.versions) {
      if (!version.score.hasRawMusicXml) continue;
      const file = entry.files.find(candidate => candidate.id === version.fileId);
      if (!file?.bytes || file.format === 'midi') continue;
      const { rawXml } = await parseLibraryAttachment(file);
      if (rawXml && await saveRawMusicXml(version.score.id, rawXml, account) !== 'committed') {
        throw new Error('This device could not save the original MusicXML.');
      }
    }
  }
}

export class GoogleSyncController {
  private snapshot = initial;
  private listeners = new Set<() => void>();
  private token: AccessToken | null = null;
  private session = new AbortController();
  private running: Promise<void> | null = null;
  private workTimer: ReturnType<typeof setTimeout> | undefined;
  private reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  private channel: BroadcastChannel | null = null;
  private refreshSequence = 0;
  private scoreView = new Map<string, { signature: string; score: ScoreLibraryEntry }>();
  private initialized = false;
  private retryDelay = 4000;
  private preferenceOverlay: Partial<Preferences> = {};
  private preferenceRevision = 0;

  getSnapshot = () => this.snapshot;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private publish(update: Partial<Snapshot>) {
    this.snapshot = { ...this.snapshot, ...update };
    for (const listener of this.listeners) listener();
  }

  private read(account: string): Promise<Workspace> {
    return get<Workspace>(workspaceKey(account)).then(value => value ?? emptyWorkspace());
  }

  private async change(account: string, apply: (current: Workspace) => Workspace) {
    await update<Workspace>(workspaceKey(account), current => apply(current ?? emptyWorkspace()));
    this.channel?.postMessage(account);
  }

  private async show(account: Account, workspace: Workspace) {
    const sequence = ++this.refreshSequence;
    const projected = projectChanges(workspace.changes);
    const materialized = await Promise.all(projected.scores.map(async score => {
      const signature = comparableScore(score);
      const cached = this.scoreView.get(score.id);
      return cached?.signature === signature ? cached : { signature, score: await readScore(account.id, score) };
    }));
    if (sequence !== this.refreshSequence || this.snapshot.account?.id !== account.id) return;
    this.scoreView = new Map(materialized.map(item => [item.score.id, item]));
    const scores = materialized.map(item => item.score);
    const preferences = { ...projected.preferences, ...this.preferenceOverlay };
    const { profiles, managedProfileIds } = projected;
    this.publish({
      preferences: JSON.stringify(preferences) === JSON.stringify(this.snapshot.preferences) ? this.snapshot.preferences : preferences,
      scores: scores.length === this.snapshot.scores.length && scores.every((score, index) => score === this.snapshot.scores[index])
        ? this.snapshot.scores : scores,
      profiles: JSON.stringify(profiles) === JSON.stringify(this.snapshot.profiles) ? this.snapshot.profiles : profiles,
      managedProfileIds,
      pending: workspace.pending.length, lastSync: workspace.lastSync, libraryReady: true,
    });
  }

  private async refresh(account: Account) {
    await this.show(account, await this.read(account.id));
  }

  private fail(error: unknown) {
    this.publish({ status: 'error', error: error instanceof Error ? error.message : 'Google sync could not finish.' });
  }

  start = () => {
    if (this.initialized || !authorizationConfigured()) return;
    this.initialized = true;
    if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel('concert-midi-studio-google-sync');
      this.channel.onmessage = event => {
        const account = this.snapshot.account;
        if (account && event.data === account.id) void this.refresh(account).catch(error => this.fail(error));
      };
    }
    window.addEventListener('online', () => this.schedule(0));
    window.addEventListener('offline', () => {
      if (this.snapshot.account) this.publish({ status: 'offline', error: null });
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') this.schedule(0);
    });
    window.addEventListener('storage', event => {
      if (event.key !== activeKey && event.key !== null) return;
      const raw = localStorage.getItem(activeKey);
      if (!raw) this.resetSession();
      else {
        try {
          if ((JSON.parse(raw) as Account).id !== this.snapshot.account?.id) this.restoreSession();
        } catch (error) {
          this.fail(error);
        }
      }
    });
    this.restoreSession();
  };

  private restoreSession() {
    try {
      const raw = localStorage.getItem(activeKey);
      if (!raw) return;
      const account = JSON.parse(raw) as Account;
      if (typeof account?.id !== 'string' || typeof account.label !== 'string') return;
      this.resetSession();
      setMusicXmlWorkspace(account.id);
      this.publish({ account, status: navigator.onLine ? 'reconnect' : 'offline' });
      void this.refresh(account).then(() => this.schedule(0), error => this.fail(error));
    } catch (error) {
      this.fail(error);
    }
  }

  connect = async (seed?: Seed) => {
    if (!authorizationConfigured() || this.snapshot.status === 'connecting') return;
    const previous = this.snapshot.account;
    const signal = this.session.signal;
    this.publish({ status: 'connecting', error: null });
    try {
      const token = await authorize(true, previous?.label);
      signal.throwIfAborted();
      const drive = new SyncDrive(token.token, signal);
      const account = await drive.account();
      if (previous && account.id !== previous.id) throw new Error('Choose the originally connected Google account, or disconnect first.');
      let workspace = await this.pull(drive, account.id);
      if (!previous && seed) {
        const existing = projectChanges(workspace.changes);
        const preferences = Object.entries(seed.preferences).flatMap(([key, value]): NewChange[] =>
          validPreference(key, value) && !Object.hasOwn(existing.preferences, key)
            ? [{ kind: 'preference', key, value }] : []);
        const profiles = seed.profiles
          .filter(profile => !existing.profiles.some(candidate => candidate.id === profile.id && this.sameProfile(candidate, profile)))
          .map((profile): NewChange => ({ kind: 'profile', key: profile.id, value: portableProfile(profile), parent: null }));
        const scores = await Promise.all(seed.scores.map(async (score): Promise<NewChange> => ({
          kind: 'score', key: score.id, value: await storeScore(account.id, score), parent: null,
        })));
        const comparable = new Map(existing.scores.map(score => [score.id, comparableScore(score)]));
        await this.append(account.id, [...preferences, ...profiles, ...scores.filter(score =>
          score.kind === 'score' && score.value && comparable.get(score.key) !== comparableScore(score.value))]);
        workspace = await this.read(account.id);
      }
      const projected = projectChanges(workspace.changes);
      const scores = await Promise.all(projected.scores.map(score => readScore(account.id, score)));
      await prepareEngraving(account.id, scores);
      signal.throwIfAborted();
      localStorage.setItem(activeKey, JSON.stringify(account));
      this.token = token;
      setMusicXmlWorkspace(account.id);
      this.publish({
        account, scores, preferences: projected.preferences, profiles: projected.profiles, managedProfileIds: projected.managedProfileIds,
        pending: workspace.pending.length, lastSync: workspace.lastSync, libraryReady: true, status: 'syncing', error: null,
      });
      this.schedule(0);
    } catch (error) {
      if (!signal.aborted) this.fail(error);
    }
  };

  disconnect = async () => {
    try {
      localStorage.removeItem(activeKey);
    } catch (error) {
      this.fail(error);
      return;
    }
    this.resetSession();
    await disconnectAuthorization().catch(() => {});
  };

  private resetSession() {
    this.session.abort();
    this.session = new AbortController();
    this.refreshSequence++;
    this.scoreView.clear();
    this.token = null;
    this.running = null;
    this.preferenceOverlay = {};
    clearTimeout(this.workTimer);
    clearTimeout(this.reconnectTimer);
    setMusicXmlWorkspace(null);
    this.publish(initial);
  }

  private sameProfile(left: DeviceProfile, right: DeviceProfile) {
    return JSON.stringify({ ...portableProfile(left), updatedAt: 0 }) === JSON.stringify({ ...portableProfile(right), updatedAt: 0 });
  }

  private async append(account: string, changes: NewChange[]) {
    if (!changes.length) return;
    await this.change(account, state => {
      const current = currentChanges(state.changes);
      let clock = state.changes.reduce((maximum, change) => Math.max(maximum, change.clock), 0);
      const next = changes.map((change): SyncChange => ({
        ...change,
        id: crypto.randomUUID(),
        parent: change.parent === undefined ? current.get(change.kind + ':' + change.key)?.[0].id ?? null : change.parent,
        clock: ++clock,
      }));
      return { ...state, changes: [...state.changes, ...next], pending: [...state.pending, ...next.map(change => change.id)] };
    });
  }

  patchPreferences = (accountId: string, patch: Partial<Preferences>) => {
    const account = this.snapshot.account;
    if (!account || account.id !== accountId) return;
    const changes = Object.entries(patch).flatMap(([key, value]): NewChange[] =>
      validPreference(key, value) && this.snapshot.preferences[key] !== value ? [{ kind: 'preference', key, value }] : []);
    if (!changes.length) return;
    const revision = ++this.preferenceRevision;
    this.preferenceOverlay = { ...this.preferenceOverlay, ...patch };
    this.publish({ preferences: { ...this.snapshot.preferences, ...patch } });
    void this.append(account.id, changes).then(async () => {
      if (this.snapshot.account?.id !== account.id) return;
      if (this.preferenceRevision === revision) this.preferenceOverlay = {};
      await this.refresh(account);
      this.schedule();
    }).catch(error => { if (this.snapshot.account?.id === account.id) this.fail(error); });
  };

  editScores = async (accountId: string, edit: (scores: ScoreLibraryEntry[]) => ScoreLibraryEntry[]) => {
    const account = this.snapshot.account;
    if (!account || account.id !== accountId) throw new Error('The Google Sync workspace changed.');
    const workspace = await this.read(account.id);
    const previous = projectChanges(workspace.changes).scores;
    const items = await Promise.all(previous.map(score => readScore(account.id, score)));
    const source = new Map(items.map((score, index) => [score.id, { item: score, stored: previous[index] }]));
    const next = await Promise.all(edit(items).map(score => {
      const existing = source.get(score.id);
      if (existing?.item === score) return existing.stored;
      if (existing && existing.item.files === score.files) return { ...score, files: existing.stored.files };
      return storeScore(account.id, score);
    }));
    const before = new Map(previous.map(score => [score.id, comparableScore(score)]));
    const after = new Set(next.map(score => score.id));
    const heads = currentChanges(workspace.changes);
    const changes: NewChange[] = [
      ...next.filter(score => before.get(score.id) !== comparableScore(score))
        .map((score): NewChange => ({ kind: 'score', key: score.id, value: score, parent: heads.get('score:' + score.id)?.[0].id ?? null })),
      ...previous.filter(score => !after.has(score.id))
        .map((score): NewChange => ({ kind: 'score', key: score.id, value: null, parent: heads.get('score:' + score.id)?.[0].id ?? null })),
    ];
    await this.append(account.id, changes);
    if (this.snapshot.account?.id !== account.id) return [];
    await this.refresh(account);
    this.schedule();
    return this.snapshot.scores;
  };

  saveProfile = async (profile: DeviceProfile) => {
    const account = this.snapshot.account;
    if (!account) return;
    const existing = this.snapshot.profiles.find(candidate => candidate.id === profile.id);
    if (existing && this.sameProfile(existing, profile)) return;
    await this.append(account.id, [{ kind: 'profile', key: profile.id, value: portableProfile(profile) }]);
    if (this.snapshot.account?.id === account.id) {
      await this.refresh(account);
      this.schedule();
    }
  };

  deleteProfile = async (accountId: string, key: string, updatedAt: number) => {
    const account = this.snapshot.account;
    if (!account || account.id !== accountId) throw new Error('The Google Sync workspace changed.');
    if (this.snapshot.profiles.find(profile => profile.id === key)?.updatedAt !== updatedAt) return;
    await this.append(account.id, [{ kind: 'profile', key, value: null }]);
    if (this.snapshot.account?.id === account.id) {
      await this.refresh(account);
      this.schedule();
    }
  };

  private async pull(drive: SyncDrive, account: string) {
    const state = await this.read(account);
    const files = await drive.files();
    const seen = new Set(state.seenFiles);
    const changes: SyncChange[] = [];
    const readIds: string[] = [];
    const fileIds = new Map(files.map(file => [file.name, file.id]));
    for (const file of files) {
      if (!isBatch(file.name) || seen.has(file.id)) continue;
      const bytes = await drive.read(file.id);
      if (bytes.byteLength > 30_000_000) throw new Error('A Google Drive sync batch is too large.');
      const incoming = decodeBatch(JSON.parse(new TextDecoder().decode(bytes)));
      for (const change of incoming) {
        if (change.kind !== 'score' || !change.value) continue;
        for (const { blob } of change.value.files) {
          if (!blob || await get(bytesKey(account, blob))) continue;
          const id = fileIds.get(blobName(blob));
          if (!id) throw new Error('A score upload is incomplete. Sync will retry.');
          const original = await drive.read(id);
          if (await digest(original) !== blob) throw new Error('A Google Drive score attachment failed validation.');
          await set(bytesKey(account, blob), original);
        }
      }
      changes.push(...incoming);
      readIds.push(file.id);
    }
    if (readIds.length) {
      const current = await this.read(account);
      const known = new Set(current.changes.map(change => change.id));
      const before = new Map(projectChanges(current.changes).scores.map(score => [score.id, comparableScore(score)]));
      const incoming = changes.filter(change => !known.has(change.id));
      const changed = projectChanges([...current.changes, ...incoming]).scores
        .filter(score => before.get(score.id) !== comparableScore(score));
      await prepareEngraving(account, await Promise.all(changed.map(score => readScore(account, score))));
      await this.change(account, current => {
        const merged = new Map(current.changes.map(change => [change.id, change]));
        for (const change of changes) if (!merged.has(change.id)) merged.set(change.id, change);
        return { ...current, changes: [...merged.values()], seenFiles: [...new Set([...current.seenFiles, ...readIds])] };
      });
    }
    return this.read(account);
  }

  private batchItems(state: Workspace) {
    const pending = new Set(state.pending);
    const batch: string[] = [];
    let size = 0;
    for (const change of state.changes) {
      if (!pending.has(change.id)) continue;
      const bytes = new TextEncoder().encode(JSON.stringify(change)).byteLength;
      if (batch.length && (batch.length >= 20 || size + bytes > 4_000_000)) break;
      if (bytes > 29_000_000) throw new Error('A score has too many notes or edits for Google Sync.');
      batch.push(change.id);
      size += bytes;
    }
    return batch;
  }

  private async push(drive: SyncDrive, account: string, signal: AbortSignal) {
    const known = new Set((await drive.files()).map(file => file.name));
    while (!signal.aborted) {
      let state = await this.read(account);
      if (!state.pending.length) return;
      if (!state.batches.length) {
        const id = crypto.randomUUID();
        await this.change(account, current => current.batches.length ? current : {
          ...current,
          batches: [{ id, changeIds: this.batchItems(current) }],
        });
        state = await this.read(account);
      }
      const [batch] = state.batches;
      if (!batch) return;
      const ids = new Set(batch.changeIds);
      const changes = state.changes.filter(change => ids.has(change.id));
      for (const change of changes) {
        if (change.kind !== 'score' || !change.value) continue;
        for (const { blob } of change.value.files) {
          if (!blob || known.has(blobName(blob))) continue;
          const original = await get<ArrayBuffer>(bytesKey(account, blob));
          if (!original) throw new Error('An original score file is missing on this device.');
          const candidate = state.uploads[blob] ?? await drive.allocate();
          let fileId = candidate;
          await this.change(account, current => {
            fileId = current.uploads[blob] ?? candidate;
            return { ...current, uploads: { ...current.uploads, [blob]: fileId } };
          });
          await drive.upload(fileId, blobName(blob), new Blob([original], { type: 'application/octet-stream' }));
          known.add(blobName(blob));
        }
      }
      const candidate = batch.driveId ?? await drive.allocate();
      let driveId: string | undefined;
      await this.change(account, current => ({
        ...current,
        batches: current.batches.map(item => {
          if (item.id !== batch.id) return item;
          driveId = item.driveId ?? candidate;
          return { ...item, driveId };
        }),
      }));
      if (!driveId) continue;
      await drive.upload(driveId, batchName(batch.id), new Blob([JSON.stringify({ version: 1, changes })], { type: 'application/json' }));
      await this.change(account, current => ({
        ...current, pending: current.pending.filter(id => !ids.has(id)),
        batches: current.batches.filter(item => item.id !== batch.id), seenFiles: [...new Set([...current.seenFiles, driveId!])],
      }));
    }
  }

  private schedule(delay = 1500) {
    if (!this.snapshot.account) return;
    clearTimeout(this.workTimer);
    this.workTimer = setTimeout(() => { void this.sync(); }, delay);
  }

  sync = () => {
    const account = this.snapshot.account;
    if (!account || this.snapshot.status === 'connecting') return Promise.resolve();
    if (this.running) return this.running;
    const signal = this.session.signal;
    const task = this.run(account, signal).finally(() => {
      if (this.running === task) this.running = null;
    });
    this.running = task;
    return task;
  };

  private async run(account: Account, signal: AbortSignal) {
    if (!navigator.onLine) {
      this.publish({ status: 'offline', error: null });
      return;
    }
    try {
      const previousToken = this.token;
      let token = previousToken;
      if (!token || token.expiresAt <= Date.now() + 30_000) {
        if (!nativeAuthorizationAvailable()) {
          this.publish({ status: 'reconnect', error: null });
          return;
        }
        try {
          token = await authorize(false, account.label);
        } catch {
          if (!signal.aborted) this.publish({ status: 'reconnect', error: null });
          return;
        }
        signal.throwIfAborted();
      }
      const drive = new SyncDrive(token.token, signal);
      if (previousToken !== token) {
        const owner = await drive.account();
        signal.throwIfAborted();
        if (owner.id !== account.id) {
          this.token = null;
          this.publish({ status: 'reconnect', error: 'Reconnect the originally selected Google account.' });
          return;
        }
        this.token = token;
      }
      this.publish({ status: 'syncing', error: null });
      await this.pull(drive, account.id);
      signal.throwIfAborted();
      await this.push(drive, account.id, signal);
      await this.change(account.id, current => ({ ...current, lastSync: Date.now() }));
      signal.throwIfAborted();
      await this.refresh(account);
      this.publish({ status: 'synced', error: null });
      this.retryDelay = 4000;
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = setTimeout(() => this.schedule(0), Math.max(0, token.expiresAt - Date.now() - 30_000));
      if (this.snapshot.pending) this.schedule();
      else if (document.visibilityState === 'visible') this.schedule(60_000);
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof DriveError && error.status === 401) {
        this.token = null;
        this.publish({ status: 'reconnect', error: error.message });
        return;
      }
      this.fail(error);
      const retryAfter = error instanceof DriveError ? error.retryAfter : 0;
      this.schedule(Math.max(retryAfter, this.retryDelay + Math.floor(Math.random() * 1000)));
      this.retryDelay = Math.min(this.retryDelay * 2, 120_000);
    }
  }
}

export const googleSync = new GoogleSyncController();
