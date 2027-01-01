import type { ScoreFileAttachment, ScoreFileFormat, ScoreLibraryEntry, ScoreLibraryMetadata } from '../types/scoreLibrary';
import { normalizeScoreMetadata } from './scoreLibraryMetadata';
import type { TrainingPiece } from '../types/training';
import { parseMidiFile, parseMusicXmlText, parseMxlFileWithRaw } from './sheetParsers';

export interface ParsedScoreFile {
  attachment: ScoreFileAttachment;
  score: TrainingPiece;
  rawXml?: string;
}

export function scoreFileFormat(name: string): ScoreFileFormat {
  const extension = name.toLowerCase().split('.').at(-1);
  if (extension === 'mxl') return 'mxl';
  if (extension === 'musicxml' || extension === 'xml') return 'musicxml';
  if (extension === 'mid' || extension === 'midi') return 'midi';
  throw new Error('Choose an MXL, MusicXML, or MIDI file.');
}

export async function parseLibraryFile(file: File): Promise<ParsedScoreFile> {
  const format = scoreFileFormat(file.name);
  const bytes = await file.arrayBuffer();
  let digest: string | undefined;
  if (crypto.subtle) {
    const result = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    digest = Array.from(result, byte => byte.toString(16).padStart(2, '0')).join('');
  }
  return parseLibraryAttachment({ id: crypto.randomUUID(), name: file.name, format, bytes, digest, role: 'attachment' });
}

export async function parseLibraryAttachment(attachment: ScoreFileAttachment): Promise<ParsedScoreFile> {
  if (!attachment.bytes) throw new Error('The original bytes for this file are unavailable.');
  if (attachment.format === 'mxl') {
    const { piece, rawXml } = await parseMxlFileWithRaw(attachment.bytes, attachment.name);
    return { attachment, score: piece, rawXml };
  }
  if (attachment.format === 'musicxml') {
    const rawXml = new TextDecoder().decode(attachment.bytes);
    return { attachment, score: parseMusicXmlText(rawXml, attachment.name), rawXml };
  }
  return { attachment, score: parseMidiFile(attachment.bytes, attachment.name) };
}

export function createLibraryEntry(
  metadata: ScoreLibraryMetadata,
  primary: ParsedScoreFile,
  extra: readonly ParsedScoreFile[],
): ScoreLibraryEntry {
  const fields = normalizeScoreMetadata(metadata);
  const file = { ...primary.attachment, role: 'practice' } as const;
  return {
    ...fields, id: crypto.randomUUID(), activeVersionId: primary.score.id,
    versions: [{ fileId: file.id, score: primary.score }],
    files: [file, ...extra.map(({ attachment }) => ({
      ...attachment, role: attachment.format === 'midi' ? 'reference' as const : 'attachment' as const,
    }))],
    createdAt: Date.now(),
  };
}
