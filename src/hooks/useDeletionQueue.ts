import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const KEY = 'concert_midi_studio_pending_deletions_v1';
const UNDO_MS = 15_000;

export type DeletionTarget =
  | { kind: 'take'; id: string }
  | { kind: 'score'; id: string; versionIds?: string[] }
  | { kind: 'attachment'; id: string; entryId: string }
  | { kind: 'profile'; id: string; updatedAt: number }
  | { kind: 'history'; id: string; runIds: string[] };

type DeletionRequest = DeletionTarget & { label: string; runCount?: number };
export type PendingDeletion = DeletionRequest & { key: string; expiresAt: number; workspace?: string };
export type DeletionQueue = Pick<ReturnType<typeof useDeletionQueue>, 'entries' | 'stage'>;

function readQueue(): PendingDeletion[] {
  const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
  return Array.isArray(parsed) ? parsed : [];
}

function accountScoped(entry: DeletionTarget) {
  return entry.kind === 'score' || entry.kind === 'attachment' || entry.kind === 'profile';
}

export function useDeletionQueue(onError: (message: string) => void, workspace?: string) {
  const [allEntries, setEntries] = useState(() => {
    try {
      return readQueue();
    } catch {
      return [];
    }
  });
  const entries = useMemo(() => allEntries.filter(entry => !accountScoped(entry) || entry.workspace === workspace),
    [allEntries, workspace]);
  const [now, setNow] = useState(Date.now);
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const running = useRef(new Set<string>());

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key !== KEY && event.key !== null) return;
      try {
        setEntries(readQueue());
      } catch {
        onError('Unable to read pending removals');
      }
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [onError]);

  const update = useCallback((change: (previous: PendingDeletion[]) => PendingDeletion[]) => {
    try {
      const next = change(readQueue());
      localStorage.setItem(KEY, JSON.stringify(next));
      setEntries(next);
      setNow(Date.now());
      return true;
    } catch {
      onError('Unable to save the removal. Your recovery data is still on this device.');
      return false;
    }
  }, [onError]);

  const stage = useCallback((request: DeletionRequest) => update((previous) => [
    ...previous,
    { ...request, key: crypto.randomUUID(), expiresAt: Date.now() + UNDO_MS,
      workspace: accountScoped(request) ? workspace : undefined },
  ]), [update, workspace]);

  const remove = useCallback((key: string) =>
    update((previous) => previous.filter((entry) => entry.key !== key)), [update]);

  const undo = useCallback((key: string) => {
    if (!running.current.has(key)) remove(key);
  }, [remove]);

  const blur = useCallback((key: string) => {
    setFocusedKey(null);
    update((previous) => previous.map((entry) => entry.key === key
      ? { ...entry, expiresAt: Math.max(entry.expiresAt, Date.now() + UNDO_MS) }
      : entry));
  }, [update]);

  const upcoming = useMemo(() => entries.filter((entry) =>
    entry.expiresAt > now || entry.key === focusedKey), [entries, focusedKey, now]);

  useEffect(() => {
    const timeout = upcoming.reduce((soonest, entry) =>
      entry.key === focusedKey ? soonest : Math.min(soonest, entry.expiresAt), Infinity);
    if (!Number.isFinite(timeout)) return;
    const timer = window.setTimeout(() => setNow(Date.now()), Math.max(0, timeout - Date.now()));
    return () => window.clearTimeout(timer);
  }, [focusedKey, upcoming]);

  const expire = useCallback((
    finalize: (entry: PendingDeletion, finished: () => void) => void,
    ready: (entry: PendingDeletion) => boolean = () => true,
  ) => {
    for (const entry of entries) {
      if (entry.expiresAt > now || entry.key === focusedKey || running.current.has(entry.key) || !ready(entry)) continue;
      running.current.add(entry.key);
      finalize(entry, () => remove(entry.key));
    }
  }, [entries, focusedKey, now, remove]);

  return { entries, upcoming, stage, undo, expire, focus: setFocusedKey, blur };
}
