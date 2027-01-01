import type { ScoreEdit, ScoreNote, TrainingPiece } from '../types/training';

/** Derive a working score without changing the original notes or cached file. */
export function applyScoreEdits(original: TrainingPiece): TrainingPiece {
  const journal = original.scoreEdits ?? [];
  const edits = journal.slice(journal.findLastIndex((edit) => edit.kind === 'restore') + 1);
  if (edits.length === 0) return original;

  let bpm = original.bpm;
  let changedNotation = false;
  const notes = new Map(original.notes.map((note) => [note.id, note]));
  for (const edit of edits) {
    if (edit.kind === 'tempo') {
      bpm = edit.bpm;
    } else if (edit.kind === 'delete') {
      changedNotation = notes.delete(edit.noteId) || changedNotation;
    } else if (edit.kind === 'note') {
      const note = notes.get(edit.noteId);
      if (!note) continue;
      notes.set(note.id, { ...note, ...edit.changes });
      changedNotation = true;
    }
  }
  return {
    ...original,
    bpm,
    notes: changedNotation
      ? [...notes.values()].sort((a, b) => a.startBeat - b.startBeat || a.midi - b.midi)
      : original.notes,
    hasRawMusicXml: original.hasRawMusicXml && !changedNotation,
  };
}

export function appendScoreEdit(original: TrainingPiece, edit: ScoreEdit): TrainingPiece {
  return { ...original, scoreEdits: [...(original.scoreEdits ?? []), edit] };
}

export function undoScoreEdit(original: TrainingPiece): TrainingPiece {
  return { ...original, scoreEdits: original.scoreEdits?.slice(0, -1) };
}

export type NoteChanges = Partial<Pick<ScoreNote, 'midi' | 'hand' | 'durationBeats'>>;
