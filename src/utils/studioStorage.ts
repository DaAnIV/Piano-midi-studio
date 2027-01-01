import { createStore, get, set, update } from 'idb-keyval';

const store = createStore('concert_midi_studio_data_v1', 'kv');

export type StorageWrite = 'committed' | 'memory-only' | 'failed';

export type StorageRead<T> =
  | { status: 'committed' | 'missing' | 'memory-only'; value: T }
  | { status: 'failed'; value: T; error: unknown };

export async function savePersistedJson<T>(key: string, value: T): Promise<StorageWrite> {
  try {
    await set(key, value, store);
    return 'committed';
  } catch {
    return 'memory-only';
  }
}

export async function updatePersistedJson<T>(key: string, edit: (current: T) => T, initial?: T): Promise<T> {
  let result: T | undefined;
  await update<T>(key, (current = initial) => {
    if (current === undefined) throw new Error('The store is not initialized.');
    result = edit(current);
    return result;
  }, store);
  return result!;
}

export async function initializePersistedJson<T>(key: string, value: T): Promise<T> {
  let committed = value;
  await update<T>(key, current => (committed = current ?? value), store);
  return committed;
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
    return { status: 'failed', value, error };
  }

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
