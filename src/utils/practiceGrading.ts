import type { NoteGradeStatus, PracticeRunRecord, ScoreNote, TrainingError } from '../types/training';

type PassMetadata = Pick<PracticeRunRecord,
  'id' | 'pieceId' | 'pieceTitle' | 'mode' | 'handFilter' | 'measureStart' | 'measureEnd' |
  'sessionId' | 'passNumber' | 'startTempoScale' | 'tempoScale' | 'finishReason' | 'completedAt'
>;

export function gradePracticePass(
  metadata: PassMetadata,
  targets: readonly ScoreNote[],
  statuses: Readonly<Record<string, NoteGradeStatus>>,
  errors: readonly TrainingError[],
): PracticeRunRecord | null {
  let correctNotes = 0;
  let timingErrors = 0;
  let missedNotes = 0;
  const attemptedTargetIds: string[] = [];
  for (const note of targets) {
    const status = statuses[note.id];
    if (status === 'hit') correctNotes++;
    else if (status === 'early' || status === 'late') timingErrors++;
    else if (status === 'missed') missedNotes++;
    else continue;
    attemptedTargetIds.push(note.id);
  }

  const attemptedNotes = attemptedTargetIds.length;
  const wrongNotes = errors.filter((error) => error.kind === 'wrong-note').length;
  if (attemptedNotes === 0 && wrongNotes === 0) return null;

  const rawScore = (correctNotes + timingErrors * 0.7) / (attemptedNotes + wrongNotes * 0.5);
  return {
    ...metadata,
    totalExpectedNotes: targets.length,
    attemptedNotes,
    attemptedTargetIds,
    correctNotes,
    timingErrors,
    missedNotes,
    wrongNotes,
    accuracyPct: Math.round(rawScore * 100),
    errors: [...errors],
  };
}

export function summarizePracticeSession(passes: readonly PracticeRunRecord[]) {
  const completed = passes.filter((pass) => pass.finishReason === 'loop' || pass.finishReason === 'completed');
  if (completed.length === 0) return null;
  const scores = completed.map((pass) => pass.accuracyPct);
  return {
    count: scores.length,
    last: scores[0],
    best: Math.max(...scores),
    average: Math.round(scores.reduce((total, score) => total + score, 0) / scores.length),
  };
}
