import type { TrainingPiece } from './training';

export type ScoreFileFormat = 'musicxml' | 'mxl' | 'midi';
export type ScoreFileRole = 'practice' | 'reference' | 'attachment';

export interface ScoreFileAttachment {
  id: string;
  name: string;
  format: ScoreFileFormat;
  role: ScoreFileRole;
  bytes: ArrayBuffer | null;
  digest?: string;
  cached?: boolean;
  removed?: boolean;
  superseded?: boolean;
}

export interface ScoreLibraryMetadata {
  title: string;
  composer: string;
  arranger: string;
  edition: string;
  description: string;
  tags: string[];
  sourceUrl: string;
}

export interface ScorePracticeVersion {
  score: TrainingPiece;
  fileId: string;
}

export interface ScoreLibraryEntry extends ScoreLibraryMetadata {
  id: string;
  activeVersionId: string;
  revision?: number;
  versions: ScorePracticeVersion[];
  files: ScoreFileAttachment[];
  createdAt: number;
  archivedAt?: number;
  lastOpenedAt?: number;
}
