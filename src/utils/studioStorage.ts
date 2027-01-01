import { createStore, get, set, update } from 'idb-keyval';

const store = createStore('concert_midi_studio_data_v1', 'kv');
const pending = new Map<string, unknown>();

export type StorageWrite = 'committed' | 'memory-only' | 'failed';

export type StorageRead<T> =
  | { status: 'committed' | 'missing' | 'memory-only'; value: T }
  | { status: 'failed'; value: T; error: unknown };

export async function savePersistedJson<T>(key: string, value: T): Promise<StorageWrite> {
  pending.set(key, value);
  try {
    await set(key, value, store);
    if (pending.get(key) === value) pending.delete(key);
    return 'committed';
  } catch {
    return 'memory-only';
  }
}

export async function loadPersistedJson<T>(
  key: string,
  legacyKey: string,
  fallback: T
): Promise<StorageRead<T>> {
  let stored: T | undefined;
  try {
    stored = await get<T>(key, store);
  } catch (error) {
    let value = fallback;
    try {
      const raw = localStorage.getItem(legacyKey);
      if (raw !== null) value = JSON.parse(raw) as T;
    } catch {
      // The database failure is already reported below.
    }
    return { status: 'failed', value: (pending.get(key) as T | undefined) ?? value, error };
  }

  if (pending.has(key)) return { status: 'memory-only', value: pending.get(key) as T };
  if (stored !== undefined) return { status: 'committed', value: stored };

  let raw: string | null;
  let legacy: T;
  try {
    raw = localStorage.getItem(legacyKey);
    if (raw === null) return { status: 'missing', value: fallback };
    legacy = JSON.parse(raw) as T;
  } catch (error) {
    return { status: 'failed', value: fallback, error };
  }

  // Another tab may have populated the key between the initial read and this write.
  let migrated = legacy;
  try {
    await update<T>(key, (current) => (migrated = current === undefined ? legacy : current), store);
  } catch {
    return { status: 'memory-only', value: legacy };
  }

  try {
    if (localStorage.getItem(legacyKey) === raw) localStorage.removeItem(legacyKey);
  } catch {
    // The durable copy is available even if cleanup is blocked.
  }
  return { status: 'committed', value: migrated };
}
