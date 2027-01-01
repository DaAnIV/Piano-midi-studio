import type { HandFilter, NoteGradeStatus, PracticeMeasureSummary, PracticeRunRecord, ScoreNote, TrainingError } from '../types/training';

type PassMetadata = Pick<PracticeRunRecord,
  'id' | 'pieceId' | 'pieceTitle' | 'mode' | 'handFilter' | 'measureStart' | 'measureEnd' |
  'sessionId' | 'passNumber' | 'startTempoScale' | 'tempoScale' | 'finishReason' | 'completedAt' | 'activeDays' | 'guidedPracticeId' | 'guidedTargetPct'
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
  const measures = new Map<string, PracticeMeasureSummary>();
  const bar = (measure: number, hand: HandFilter) => {
    const key = `${measure}:${hand}`;
    let summary = measures.get(key);
    if (!summary) {
      summary = { measure, hand, correct: 0, timing: 0, missed: 0, wrong: 0 };
      measures.set(key, summary);
    }
    return summary;
  };
  for (const note of targets) {
    const status = statuses[note.id];
    if (status === 'hit') {
      correctNotes++;
      bar(note.measure, note.hand).correct++;
    } else if (status === 'early' || status === 'late') {
      timingErrors++;
      bar(note.measure, note.hand).timing++;
    } else if (status === 'missed') {
      missedNotes++;
      bar(note.measure, note.hand).missed++;
    }
    else continue;
    attemptedTargetIds.push(note.id);
  }

  const attemptedNotes = attemptedTargetIds.length;
  let wrongNotes = 0;
  for (const error of errors) {
    if (error.kind === 'wrong-note') {
      wrongNotes++;
      bar(error.measure, error.hand === 'both' ? metadata.handFilter : error.hand).wrong++;
    }
  }
  if (attemptedNotes === 0 && wrongNotes === 0) return null;

  const rawScore = (correctNotes + timingErrors * 0.7) / (attemptedNotes + wrongNotes * 0.5);
  return {
    ...metadata,
    totalExpectedNotes: targets.length,
    attemptedNotes,
    attemptedTargetIds,
    measureSummaries: [...measures.values()],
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
