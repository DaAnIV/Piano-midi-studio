import { describe, expect, test } from 'bun:test';
import { decodeBatch, projectChanges, type StoredScore, type SyncChange } from '../services/googleSync/model';

const score = (title: string): StoredScore => ({
  id: 'piece', title, composer: '', arranger: '', edition: '', description: '',
  tags: [], sourceUrl: '', activeVersionId: 'version', createdAt: 1,
  files: [{ id: 'original', name: 'fixture.mxl', role: 'practice', format: 'mxl', blob: null }],
  versions: [{ fileId: 'original', score: {
    id: 'version', title, composer: '', sourceType: 'musicxml', keySignatureFifths: 0,
    keySignatureLabel: 'C', timeSignatureBeats: 4, timeSignatureBeatType: 4,
    bpm: 120, totalMeasures: 1, notes: [], analysisNotes: '', createdAt: 1,
  } }],
});

const original: SyncChange = { id: 'original', kind: 'score', key: 'piece', parent: null, clock: 1, value: score('Original') };

describe('Google Sync change batches', () => {
  test('validates score manifest references and preferences', () => {
    expect(decodeBatch({ version: 1, changes: [original] })).toEqual([original]);
    expect(() => decodeBatch({ version: 1, changes: [{ ...original, value: { ...score('Invalid'), activeVersionId: 'missing' } }] })).toThrow();
    expect(() => decodeBatch({ version: 2, changes: [] })).toThrow();
    expect(() => decodeBatch({ version: 1, changes: [
      { id: 'volume', parent: null, clock: 1, kind: 'preference', key: 'volume', value: -1 },
    ] })).toThrow();
  });

  test('converges per preference and preserves both offline edits to a score', () => {
    const changes: SyncChange[] = [
      original,
      { ...original, id: 'first', parent: original.id, clock: 2, value: score('First edit') },
      { ...original, id: 'second', parent: original.id, clock: 2, value: score('Second edit') },
      { kind: 'preference', key: 'volume', value: 0.5, id: 'volume-old', parent: null, clock: 1 },
      { kind: 'preference', key: 'volume', value: 0.7, id: 'volume-new', parent: 'volume-old', clock: 2 },
      { kind: 'preference', key: 'themePreference', value: 'dark', id: 'theme', parent: null, clock: 1 },
    ];
    const projected = projectChanges(changes);
    expect(projected).toEqual(projectChanges(changes.toReversed()));
    expect(projected.preferences).toEqual({ volume: 0.7, themePreference: 'dark' });
    expect(projected.scores.map(entry => [entry.title, entry.activeVersionId])).toEqual([
      ['First edit (sync conflict)', 'conflict:first:version'], ['Second edit', 'version'],
    ]);
  });

  test('deletes a known revision without losing a concurrent edit or restoring a dismissed conflict', () => {
    const deletion: SyncChange = { ...original, id: 'delete', parent: original.id, clock: 2, value: null };
    const offlineEdit: SyncChange = { ...original, id: 'offline-edit', parent: original.id, clock: 2, value: score('Offline edit') };
    expect(projectChanges([deletion, original]).scores).toEqual([]);
    expect(projectChanges([deletion, original, offlineEdit]).scores.map(entry => entry.id)).toEqual(['conflict:offline-edit']);
    expect(projectChanges([deletion, original, offlineEdit,
      { ...deletion, id: 'dismiss', key: 'conflict:offline-edit', parent: null, clock: 3 },
    ]).scores).toEqual([]);
  });
});
