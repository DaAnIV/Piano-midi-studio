import { expect, test } from 'bun:test';
import { additionsForBackup, parseStudioBackup } from '../utils/studioBackup';
import { STARTER_TRAINING_PIECES } from '../utils/starterPieces';

const score = {
  ...STARTER_TRAINING_PIECES[0],
  id: 'edited-score',
  sourceType: 'musicxml',
  scoreEdits: [{ kind: 'tempo', bpm: 90 }],
};
const take = {
  id: 'test-take',
  name: 'Test take',
  createdAt: 1,
  durationMs: 100,
  events: [{ t: 0, status: 0x90, data1: 60, data2: 90 }],
};
const source = {
  format: 'concert-midi-studio',
  version: 1,
  kind: 'library',
  exportedAt: new Date(0).toISOString(),
  takes: [take],
  scores: [score],
  history: [],
  profiles: [],
  musicXml: {},
};

test('matches backup records by ID and preserves an imported score edit journal', () => {
  const backup = parseStudioBackup(JSON.stringify(source));
  expect(backup.scores[0].scoreEdits).toEqual(score.scoreEdits);
  expect(backup.takes[0].events).toEqual(take.events);
  expect(additionsForBackup(backup, backup, false)).toEqual({
    takes: [], scores: [], history: [], profiles: [],
  });
  const existing = { takes: [take], scores: [], history: [], profiles: [] };
  expect(additionsForBackup(existing, backup, false).scores).toEqual(backup.scores);
  expect(additionsForBackup(existing, backup, true).scores).toEqual([]);
});

test('rejects duplicate IDs, invalid events and unsupported versions before import', () => {
  const invalid = [
    { ...source, takes: [take, take] },
    { ...source, takes: [{ ...take, events: [{ ...take.events[0], status: 'note on' }] }] },
    { ...source, version: 2 },
  ];
  for (const payload of invalid) {
    expect(() => parseStudioBackup(JSON.stringify(payload))).toThrow();
  }
});

test('opens the unversioned startup recovery download as a library backup', () => {
  const { takes, scores, history, musicXml } = source;
  const backup = parseStudioBackup(JSON.stringify({ takes, scores, history, musicXml }));
  expect(backup.version).toBe(1);
  expect(backup.takes).toEqual([take]);
  expect(backup.profiles).toEqual([]);
});
