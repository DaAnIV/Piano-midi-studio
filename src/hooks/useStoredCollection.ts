import { useCallback, useEffect, useRef, useState } from 'react';
import { loadPersistedJson, savePersistedJson } from '../utils/studioStorage';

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
  const edits = useRef<CollectionEdit<T>[]>([]);
  const commitEffects = useRef<((items: T[]) => void)[]>([]);
  const readVersion = useRef(0);
  const writeVersion = useRef(0);

  const save = useCallback(async (snapshot: T[]) => {
    const version = ++writeVersion.current;
    setSaving(true);
    const result = await savePersistedJson(key, snapshot);
    if (version !== writeVersion.current) return result;
    setSaving(false);
    setError(result === 'committed' ? null : 'save');
    if (result === 'committed') {
      for (const effect of commitEffects.current.splice(0)) effect(snapshot);
    }
    return result;
  }, [key]);

  const edit = useCallback((change: CollectionEdit<T>, afterCommit?: (items: T[]) => void) => {
    if (afterCommit) commitEffects.current.push(afterCommit);
    if (!ready.current) edits.current.push(change);
    current.current = change(current.current).slice(0, limit);
    setItems(current.current);
    return ready.current ? save(current.current) : undefined;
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
    for (const change of queued) merged = change(merged).slice(0, limit);
    edits.current = [];
    current.current = merged;
    ready.current = true;
    setItems(merged);
    setHydrated(true);
    setError(null);
    if (queued.length > 0) await save(merged);
  }, [key, legacyKey, limit, save]);

  useEffect(() => {
    void load();
    return () => {
      readVersion.current++;
      writeVersion.current++;
    };
  }, [load]);

  const retry = useCallback(() => {
    if (ready.current) return save(current.current);
    return load();
  }, [load, save]);

  return { items, edit, error, hydrated, retry, saving };
}
