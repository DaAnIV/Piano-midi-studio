import { useCallback, useEffect, useRef, useState } from 'react';
import { getRawMusicXml } from '../utils/musicXmlCache';
import { initializePersistedJson, loadPersistedJson, updatePersistedJson, type StorageRead, type StorageWrite } from '../utils/studioStorage';
import { metadataForScore } from '../utils/scoreLibraryMetadata';
import type { TrainingPiece } from '../types/training';
import type { ScoreLibraryEntry } from '../types/scoreLibrary';

const key = 'score_library_v2';

async function migrateScoreLibrary(): Promise<StorageRead<ScoreLibraryEntry[]>> {
  const previous = await loadPersistedJson<TrainingPiece[]>('training_pieces_v1', 'concert_midi_studio_training_pieces_v1', []);
  try {
    if (previous.status === 'failed' || previous.status === 'memory-only' || !Array.isArray(previous.value)) {
      throw new Error('Could not read the existing score library.');
    }
    const ids = new Set<string>();
    const entries = await Promise.all(previous.value.map(async (score): Promise<ScoreLibraryEntry> => {
      if (!score.id || ids.has(score.id)) throw new Error('Invalid or duplicate score identity.');
      ids.add(score.id);
      const rawXml = score.hasRawMusicXml ? await getRawMusicXml(score.id) : null;
      const fileId = `source:${score.id}`;
      const format = score.sourceType === 'midi' ? 'midi' : 'musicxml';
      return {
        ...metadataForScore(score),
        id: score.id,
        activeVersionId: score.id,
        createdAt: score.createdAt,
        archivedAt: score.archivedAt,
        lastOpenedAt: score.lastOpenedAt,
        versions: [{ score, fileId }],
        files: [{
          id: fileId, format, role: 'practice',
          name: rawXml ? 'Cached MusicXML' : 'Original unavailable',
          bytes: rawXml ? new TextEncoder().encode(rawXml).buffer : null,
          cached: Boolean(rawXml),
        }],
      };
    }));
    return { status: 'committed', value: await initializePersistedJson(key, entries) };
  } catch (error) {
    return { status: 'failed', value: [], error };
  }
}

export function useScoreLibraryStorage() {
  const [items, setItems] = useState<ScoreLibraryEntry[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<'load' | 'save' | null>(null);
  const pending = useRef(0);
  const attempt = useRef(0);

  const load = useCallback(async () => {
    const version = ++attempt.current;
    let result = await loadPersistedJson<ScoreLibraryEntry[]>(key, 'concert_midi_studio_score_library_v2', []);
    if (result.status === 'missing') result = await migrateScoreLibrary();
    if (version !== attempt.current) return;
    if (result.status !== 'committed' || !Array.isArray(result.value)) {
      setError('load');
      return;
    }
    setItems(result.value);
    setHydrated(true);
    setError(null);
  }, []);

  useEffect(() => {
    void load();
    return () => { attempt.current++; };
  }, [load]);

  const edit = useCallback((
    change: (items: ScoreLibraryEntry[]) => ScoreLibraryEntry[],
    afterCommit?: (items: ScoreLibraryEntry[]) => void,
  ): Promise<StorageWrite> | undefined => {
    if (!hydrated) return undefined;
    pending.current++;
    setSaving(true);
    return updatePersistedJson(key, change).then((saved) => {
      setItems(saved);
      setError(null);
      afterCommit?.(saved);
      return 'committed' as const;
    }, () => {
      setError('save');
      return 'failed' as const;
    }).finally(() => {
      if (--pending.current === 0) setSaving(false);
    });
  }, [hydrated]);

  return { items, hydrated, saving, error, edit, retry: load };
}
