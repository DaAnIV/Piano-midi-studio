import type { ScoreLibraryEntry, ScoreLibraryMetadata, ScorePracticeVersion } from '../types/scoreLibrary';
import type { TrainingPiece } from '../types/training';

export function normalizeMuseScoreUrl(value: string): string {
  if (!value.trim()) return '';
  const url = new URL(value.trim());
  if (url.protocol !== 'https:' || !['musescore.com', 'www.musescore.com'].includes(url.hostname) ||
      url.port || url.username || url.password ||
      [...url.searchParams.keys()].some(key => /(?:token|secret|auth|password|access.?key)/i.test(key)) ||
      !/^\/user\/[0-9]+\/scores\/[0-9]+\/?$/.test(url.pathname)) {
    throw new Error('Use a public MuseScore.com score-page URL.');
  }
  return `https://musescore.com${url.pathname.replace(/\/$/, '')}`;
}

export function metadataForScore(score: TrainingPiece): ScoreLibraryMetadata {
  return {
    title: score.title.trim(), composer: score.composer.trim(),
    arranger: '', edition: '', description: '', tags: [], sourceUrl: '',
  };
}

export function normalizeScoreMetadata(metadata: ScoreLibraryMetadata): ScoreLibraryMetadata {
  const title = metadata.title.trim();
  if (!title) throw new Error('Enter a title for this piece.');
  return {
    title, composer: metadata.composer.trim(), arranger: metadata.arranger.trim(),
    edition: metadata.edition.trim(), description: metadata.description.trim(),
    tags: [...new Set(metadata.tags.map(tag => tag.trim()).filter(Boolean))],
    sourceUrl: normalizeMuseScoreUrl(metadata.sourceUrl),
  };
}

export function activeLibraryVersion(entry: ScoreLibraryEntry): ScorePracticeVersion | undefined {
  return entry.versions.find(version => version.score.id === entry.activeVersionId);
}

export function libraryScore(entry: ScoreLibraryEntry, version = activeLibraryVersion(entry)): TrainingPiece | null {
  if (!version) return null;
  return {
    ...version.score, title: entry.title, composer: entry.composer,
    archivedAt: entry.archivedAt, lastOpenedAt: entry.lastOpenedAt,
  };
}

