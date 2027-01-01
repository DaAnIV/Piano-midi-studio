import { expect, test } from 'bun:test';
import { searchScoreLibrary } from '../utils/scoreLibrary';
import { STARTER_TRAINING_PIECES } from '../utils/starterPieces';

test('library search and sorting keep identical titles separate and retain archived scores', () => {
  const seed = STARTER_TRAINING_PIECES[0];
  const old = { ...seed, id: 'old', createdAt: 10 };
  const recent = { ...seed, id: 'recent', createdAt: 8, lastOpenedAt: 20 };
  const archived = { ...seed, id: 'archived', createdAt: 12, archivedAt: 30 };
  const scores = [old, recent, archived];
  const firstWord = seed.title.split(' ')[0];
  expect(searchScoreLibrary(scores, firstWord.toUpperCase(), false)).toEqual([recent, old]);
  expect(searchScoreLibrary(scores, seed.composer, true)).toEqual([archived]);
  expect(searchScoreLibrary(scores, 'no matching score', false)).toEqual([]);
  expect(scores).toEqual([old, recent, archived]);
});
