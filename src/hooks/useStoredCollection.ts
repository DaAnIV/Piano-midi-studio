import { useCallback, useEffect, useRef, useState } from 'react';
import { loadPersistedJson, updatePersistedJson, type StorageWrite } from '../utils/studioStorage';

type CollectionEdit<T> = (items: T[]) => T[];

export function useStoredCollection<T>(key: string, legacyKey: string, limit = Infinity) {
  const [items, setItems] = useState<T[]>(() => {
    try {
      const parsed: unknown = JSON.parse(localStorage.getItem(legacyKey) ?? '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [hydrated, setHydrated] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<'load' | 'save' | null>(null);
  const current = useRef(items);
  const ready = useRef(false);
  const edits = useRef<{ change: CollectionEdit<T>; afterCommit?: (items: T[]) => void }[]>([]);
  const readVersion = useRef(0);
  const writing = useRef<Promise<StorageWrite> | null>(null);

  const save = useCallback(() => {
    if (!edits.current.length) return Promise.resolve<StorageWrite>('committed');
    if (writing.current) return writing.current;
    setSaving(true);
    writing.current = (async (): Promise<StorageWrite> => {
      try {
        while (edits.current.length) {
          // Replay only this batch against the latest committed data from all tabs.
          const batch = edits.current.slice();
          const saved = await updatePersistedJson<T[]>(key, previous => {
            if (!Array.isArray(previous)) throw new Error('Invalid stored collection');
            return batch.reduce((items, { change }) => change(items).slice(0, limit), previous);
          }, []);
          edits.current.splice(0, batch.length);
          current.current = edits.current.reduce((items, { change }) => change(items).slice(0, limit), saved);
          setItems(current.current);
          for (const { afterCommit } of batch) afterCommit?.(saved);
        }
        setError(null);
        return 'committed';
      } catch {
        setError('save');
        return 'memory-only';
      } finally {
        writing.current = null;
        setSaving(false);
      }
    })();
    return writing.current;
  }, [key, limit]);

  const edit = useCallback((change: CollectionEdit<T>, afterCommit?: (items: T[]) => void) => {
    edits.current.push({ change, afterCommit });
    current.current = change(current.current).slice(0, limit);
    setItems(current.current);
    return ready.current ? save() : undefined;
  }, [limit, save]);

  const load = useCallback(async () => {
    const version = ++readVersion.current;
    const result = await loadPersistedJson<T[]>(key, legacyKey, []);
    if (version !== readVersion.current) return;
    if (result.status === 'failed' || result.status === 'memory-only' || !Array.isArray(result.value)) {
      setError('load');
      return;
    }

    let merged = result.value;
    const queued = edits.current;
    for (const { change } of queued) merged = change(merged).slice(0, limit);
    current.current = merged;
    ready.current = true;
    setItems(merged);
    setHydrated(true);
    setError(null);
    if (queued.length > 0) await save();
  }, [key, legacyKey, limit, save]);

  useEffect(() => {
    void load();
    return () => {
      readVersion.current++;
    };
  }, [load]);

  const retry = useCallback(() => {
    if (ready.current) return save();
    return load();
  }, [load, save]);

  return { items, edit, error, hydrated, retry, saving };
}
