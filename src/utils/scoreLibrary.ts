import type { TrainingPiece } from '../types/training';

export function searchScoreLibrary(
  library: readonly TrainingPiece[],
  query: string,
  archived: boolean,
): TrainingPiece[] {
  const tokens = query.toLocaleLowerCase().trim().split(/\s+/u).filter(Boolean);
  return library.filter((score) => {
    if (Boolean(score.archivedAt) !== archived) return false;
    const description = `${score.title} ${score.composer} ${score.keySignatureLabel}`.toLocaleLowerCase();
    return tokens.every((token) => description.includes(token));
  }).toSorted((a, b) => (b.lastOpenedAt ?? b.createdAt) - (a.lastOpenedAt ?? a.createdAt));
}
