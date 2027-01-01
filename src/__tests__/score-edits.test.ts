import { expect, test } from 'bun:test';
import { appendScoreEdit, applyScoreEdits, undoScoreEdit } from '../utils/scoreEdits';
import { STARTER_TRAINING_PIECES } from '../utils/starterPieces';

test('note edits survive serialization without changing original IDs, notes or raw source availability', () => {
  const original = { ...STARTER_TRAINING_PIECES[0], hasRawMusicXml: true };
  const first = original.notes[0];
  const changed = appendScoreEdit(original, {
    kind:'note', noteId:first.id, changes:{ midi:first.midi+1, hand:'lh' },
  });
  const removed = appendScoreEdit(changed, { kind:'delete', noteId:first.id });
  const saved = JSON.parse(JSON.stringify(removed)) as typeof removed;
  expect(saved.notes).toEqual(original.notes);
  expect(saved.hasRawMusicXml).toBe(true);
  expect(applyScoreEdits(saved).notes.some((note) => note.id === first.id)).toBe(false);
  const undone = undoScoreEdit(saved);
  const working = applyScoreEdits(undone);
  expect(working.notes.find((note) => note.id === first.id)).toMatchObject({ midi:first.midi+1, hand:'lh' });
  expect(working.hasRawMusicXml).toBe(false);
  const restored = appendScoreEdit(undone,{ kind:'restore' });
  expect(applyScoreEdits(restored).notes).toEqual(original.notes);
  expect(applyScoreEdits(restored).hasRawMusicXml).toBe(true);
  expect(applyScoreEdits(undoScoreEdit(restored))).toEqual(working);
});

test('a tempo edit changes working tempo while preserving original engraving', () => {
  const original = { ...STARTER_TRAINING_PIECES[0], hasRawMusicXml: true };
  const tempo = appendScoreEdit(original, { kind:'tempo', bpm:90 });
  expect(applyScoreEdits(tempo)).toMatchObject({ bpm:90, hasRawMusicXml:true });
  expect(applyScoreEdits(appendScoreEdit(tempo,{ kind:'restore' })).bpm).toEqual(original.bpm);
});

test('chord fingering edits and clears preserve note identities and raw engraving', () => {
  const original = {
    ...STARTER_TRAINING_PIECES[0],
    hasRawMusicXml: true,
  };
  const [first, second] = original.notes;
  const marked = appendScoreEdit(appendScoreEdit(original,
    { kind: 'fingering', noteId: first.id, finger: 1 }),
  { kind: 'fingering', noteId: second.id, finger: 4 });
  const projected = applyScoreEdits(marked);
  expect(projected.notes.slice(0, 2).map(note => note.finger)).toEqual([1, 4]);
  expect(projected.notes.map(({ finger: _finger, ...note }) => note)).toEqual(original.notes);
  expect(projected.hasRawMusicXml).toBe(true);
  const cleared = appendScoreEdit(marked, { kind: 'fingering', noteId: first.id, finger: null });
  expect(applyScoreEdits(cleared).notes.slice(0, 2).map(note => note.finger)).toEqual([undefined, 4]);
  expect(applyScoreEdits(undoScoreEdit(cleared)).notes[0].finger).toBe(1);
});
