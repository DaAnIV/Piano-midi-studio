/**
 * Lightweight client-side IndexedDB cache for raw uploaded MusicXML payloads.
 * Keeps large classical scores (500 KB - 3 MB) out of localStorage's 5 MB quota
 * while staying 100% offline and GitHub Pages compatible, with an in-memory fallback.
 */

const DB_NAME = 'concert_midi_studio_mxml_v1';
const STORE_NAME = 'raw_musicxml';

const memoryFallback = new Map<string, string>();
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

export async function saveRawMusicXml(pieceId: string, xml: string): Promise<void> {
  memoryFallback.set(pieceId, xml);
  const db = await openDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(xml, pieceId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function getRawMusicXml(pieceId: string): Promise<string | null> {
  const mem = memoryFallback.get(pieceId);
  if (mem) return mem;

  const db = await openDb();
  if (!db) return null;

  return new Promise<string | null>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(pieceId);
      req.onsuccess = () => {
        const result = typeof req.result === 'string' ? req.result : null;
        if (result) memoryFallback.set(pieceId, result);
        resolve(result);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function deleteRawMusicXml(pieceId: string): Promise<void> {
  memoryFallback.delete(pieceId);
  const db = await openDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(pieceId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
