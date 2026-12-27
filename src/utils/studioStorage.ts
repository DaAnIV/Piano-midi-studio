/**
 * Lightweight client-side IndexedDB key-value store for large browser-persisted data
 * (recorded MIDI takes with continuous pedal streams, imported scores, and practice history).
 * Automatically migrates legacy localStorage keys and frees localStorage quota.
 */

const DB_NAME = 'concert_midi_studio_data_v1';
const STORE_NAME = 'kv';

const memoryFallback = new Map<string, unknown>();
let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      try {
        const request = indexedDB.open(DB_NAME, 1);
        request.onupgradeneeded = () => {
          const db = request.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME);
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return dbPromise;
}

export async function savePersistedJson<T>(
  idbKey: string,
  value: T,
  onError?: () => void
): Promise<void> {
  memoryFallback.set(idbKey, value);
  const db = await openDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(value, idbKey);
      tx.oncomplete = () => resolve();
      tx.onerror = () => {
        onError?.();
        resolve();
      };
      tx.onabort = () => {
        onError?.();
        resolve();
      };
    } catch {
      onError?.();
      resolve();
    }
  });
}

export async function loadPersistedJson<T>(
  idbKey: string,
  legacyLocalStorageKey: string,
  fallback: T
): Promise<T> {
  const db = await openDb();

  if (db) {
    const idbValue = await new Promise<{ found: boolean; value: T | undefined }>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(idbKey);
        req.onsuccess = () => {
          if (req.result !== undefined) {
            resolve({ found: true, value: req.result as T });
          } else {
            resolve({ found: false, value: undefined });
          }
        };
        req.onerror = () => resolve({ found: false, value: undefined });
      } catch {
        resolve({ found: false, value: undefined });
      }
    });

    if (idbValue.found && idbValue.value !== undefined) {
      memoryFallback.set(idbKey, idbValue.value);
      return idbValue.value;
    }
  } else if (memoryFallback.has(idbKey)) {
    return memoryFallback.get(idbKey) as T;
  }

  // One-time migration from legacy localStorage key if present
  if (typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(legacyLocalStorageKey);
      if (raw !== null) {
        const parsed = JSON.parse(raw) as T;
        await savePersistedJson(idbKey, parsed);
        if (db) {
          localStorage.removeItem(legacyLocalStorageKey);
        }
        return parsed;
      }
    } catch {
      // Ignore corrupt or blocked localStorage
    }
  }

  return fallback;
}
