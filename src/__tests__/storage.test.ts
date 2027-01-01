import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test';
import 'fake-indexeddb/auto';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { createStore, get, set } from 'idb-keyval';
import { getRawMusicXml, saveRawMusicXml } from '../utils/musicXmlCache';
import { restorePracticePositions, loadPracticePositions } from '../utils/practicePosition';
import { restoreStudioBackup } from '../utils/studioBackup';
import { loadPersistedJson, savePersistedJson } from '../utils/studioStorage';

const dataStore = createStore('concert_midi_studio_data_v1', 'kv');
const xmlStore = createStore('concert_midi_studio_mxml_v1', 'raw_musicxml');
const legacyKey = 'studio-test-legacy';

const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
beforeEach(() => {
  const entries = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => entries.get(key) ?? null,
      setItem: (key: string, value: string) => entries.set(key, value),
      removeItem: (key: string) => entries.delete(key),
    },
  });
});
afterEach(() => {
  if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
  else Reflect.deleteProperty(globalThis, 'localStorage');
});

describe('legacy storage migration', () => {
  for (const failure of ['quota exception', 'transaction abort']) {
    test('preserves the legacy copy after a ' + failure, async () => {
      const originalPut = IDBObjectStore.prototype.put;
      const key = 'migration-' + failure;
      const value = [{ id: 'legacy' }];
      localStorage.setItem(legacyKey, JSON.stringify(value));
      const failWrite = spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
        this: IDBObjectStore,
        value: unknown,
        key?: IDBValidKey
      ) {
        if (failure === 'quota exception') throw new DOMException('Quota', 'QuotaExceededError');
        const request = originalPut.call(this, value, key);
        queueMicrotask(() => this.transaction.abort());
        return request;
      });

      try {
        expect(await loadPersistedJson(key, legacyKey, [])).toEqual({
          status: 'memory-only',
          value,
        });
        expect(localStorage.getItem(legacyKey)).toEqual(JSON.stringify(value));
      } finally {
        failWrite.mockRestore();
      }
      expect(await get(key, dataStore)).toBeUndefined();
      expect(await loadPersistedJson(key, legacyKey, [])).toEqual({ status: 'committed', value });
      expect(localStorage.getItem(legacyKey)).toBeNull();
      expect(await get(key, dataStore)).toEqual(value);
    });
  }
});

test('reads previously stored takes, scores, history, and original XML', async () => {
  for (const key of ['takes_v1', 'training_pieces_v1', 'training_history_v1']) {
    const value = [{ id: key }];
    await set(key, value, dataStore);
    expect(await loadPersistedJson(key, legacyKey, [])).toEqual({ status: 'committed', value });
  }
  await set('existing-xml', '<score-partwise/>', xmlStore);
  expect(await getRawMusicXml('existing-xml')).toBe('<score-partwise/>');
});

test('a denied database open reports a failed read and retries without losing the legacy value', async () => {
  // A fresh module instance avoids an already-open connection.
  const { loadPersistedJson: load } = await import('../utils/studioStorage.ts?denied-open');
  localStorage.setItem(legacyKey, '["legacy"]');
  const deny = spyOn(IDBFactory.prototype, 'open').mockImplementation(() => {
    throw new DOMException('Access denied', 'SecurityError');
  });
  try {
    expect(await load('blocked', legacyKey, [])).toMatchObject({
      status: 'failed',
      value: ['legacy'],
    });
    expect(localStorage.getItem(legacyKey)).toBe('["legacy"]');
  } finally {
    deny.mockRestore();
  }
  expect(await load('blocked', legacyKey, [])).toEqual({ status: 'committed', value: ['legacy'] });
});

test('an aborted replacement leaves both durable values intact', async () => {
  await set('replace-take', [{ id: 'old' }], dataStore);
  await set('replace-xml', '<old/>', xmlStore);
  const originalPut = IDBObjectStore.prototype.put;
  const abort = spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value: unknown,
    key?: IDBValidKey
  ) {
    const request = originalPut.call(this, value, key);
    queueMicrotask(() => this.transaction.abort());
    return request;
  });
  try {
    expect(await savePersistedJson('replace-take', [{ id: 'new' }])).toBe('memory-only');
    expect(await saveRawMusicXml('replace-xml', '<new/>')).toBe('memory-only');
  } finally {
    abort.mockRestore();
  }
  expect(await get('replace-take', dataStore)).toEqual([{ id: 'old' }]);
  expect(await get('replace-xml', xmlStore)).toBe('<old/>');
});

test('failed resume positions remain pending until a durable retry', async () => {
  const positions = new Map([['existing', 3]]);
  const restore = () => restoreStudioBackup({
    takes: [], scores: [], history: [], profiles: [], positions: [['new', 4]],
  }, {}, {
    takes: () => true, library: () => true, history: () => true, profiles: () => true,
    positions: incoming => restorePracticePositions(positions, new Map(incoming)),
  });
  const deny = spyOn(localStorage, 'setItem').mockImplementation(() => {
    throw new DOMException('Full', 'QuotaExceededError');
  });
  try {
    expect(await restore()).toEqual({ count: 0, pending: 1 });
    expect(positions.has('new')).toBe(false);
  } finally {
    deny.mockRestore();
  }
  expect(await restore()).toEqual({ count: 1, pending: 0 });
  expect(loadPracticePositions()).toEqual(new Map([['existing', 3], ['new', 4]]));
});
