export type HandId = 'rh' | 'lh';

export type HandFilter = 'both' | 'rh' | 'lh';

export type PracticeMode = 'wait' | 'tempo';

export type WaitPolicy = 'strict' | 'flow';

export type ScoreSourceType = 'builtin' | 'musicxml' | 'midi' | 'image' | 'pdf';

export type FingerNumber = 1 | 2 | 3 | 4 | 5;

export type AccidentalKind = 'sharp' | 'flat' | 'natural' | null;

export interface ScoreNote {
  id: string;
  midi: number;
  /** 1-indexed measure number */
  measure: number;
  /** 1-indexed beat inside measure (e.g., 1.0, 1.5, 2.0) */
  beat: number;
  /** Piece-global 0-indexed beat offset */
  startBeat: number;
  /** Duration in beats */
  durationBeats: number;
  hand: HandId;
  accidental?: AccidentalKind;
  finger?: FingerNumber;
}

export interface KeySignatureChange {
  /** 1-indexed measure where the new key signature takes effect */
  measure: number;
  fifths: number;
}

export type ScoreEdit =
  | { kind: 'note'; noteId: string; changes: Partial<Pick<ScoreNote, 'midi' | 'hand' | 'durationBeats'>> }
  | { kind: 'delete'; noteId: string }
  | { kind: 'fingering'; noteId: string; finger: FingerNumber | null }
  | { kind: 'tempo'; bpm: number }
  | { kind: 'restore' };

export interface ScoreMeasure {
  /** Cumulative offset in units of the score's initial meter denominator. */
  startBeat: number;
  endBeat: number;
  beats: number;
  beatType: number;
}

export interface TrainingPiece {
  id: string;
  title: string;
  composer: string;
  sourceType: ScoreSourceType;
  keySignatureFifths: number;
  keySignatureLabel: string;
  /** Optional mid-piece key signature changes (e.g. Db Major -> E Major -> Db Major) */
  keyChanges?: KeySignatureChange[];
  timeSignatureBeats: number;
  timeSignatureBeatType: number;
  bpm: number;
  totalMeasures: number;
  measureTimeline?: ScoreMeasure[];
  notes: ScoreNote[];
  analysisNotes: string;
  createdAt: number;
  lastOpenedAt?: number;
  archivedAt?: number;
  /** Replay edits over the original notes. A restore marker starts from the original again. */
  scoreEdits?: ScoreEdit[];
  /** True when unmodified original MusicXML/MXL text is cached in IndexedDB for native OSMD engraving */
  hasRawMusicXml?: boolean;
}

export type NoteGradeStatus = 'pending' | 'active' | 'hit' | 'wrong' | 'missed' | 'early' | 'late';

export type TrainingErrorKind = 'wrong-note' | 'missed-note' | 'early' | 'late';

export interface TrainingError {
  id: string;
  kind: TrainingErrorKind;
  measure: number;
  beat: number;
  expectedMidi: number[];
  playedMidi?: number;
  timingDeltaMs?: number;
  hand: HandId | 'both';
  timestampMs: number;
}

export interface LiveStepNoteSummary {
  id: string;
  midi: number;
  hand: HandId;
}

export interface StepOutcomeSummary {
  measure: number;
  beat: number;
  outcome: 'perfect' | 'partial' | 'missed';
  matchedMidi: number[];
  missedMidi: number[];
  wrongMidi: number[];
  timestampMs: number;
}

export interface LiveStepFeedback {
  measure: number;
  beat: number;
  stepIndex: number;
  totalSteps: number;
  totalNotesInStep: number;
  matchedNotes: LiveStepNoteSummary[];
  remainingNotes: LiveStepNoteSummary[];
  wrongMidiOnStep: number[];
  lastOutcome: StepOutcomeSummary | null;
}

export interface PracticeSettings {
  mode: PracticeMode;
  waitPolicy: WaitPolicy;
  handFilter: HandFilter;
  /** 0.4 to 1.25 */
  tempoScale: number;
  /** Semitone transposition (-6 to +6) synced with OSMD IntervalTransposeCalculator and MIDI grading */
  transposeSemitones: number;
  /** Play/practice only the chosen measure range (loopStartMeasure..loopEndMeasure) */
  sectionEnabled: boolean;
  /** When sectionEnabled is true, slice OSMD engraving to only render loopStartMeasure..loopEndMeasure */
  focusSectionOnly: boolean;
  loopEnabled: boolean;
  loopStartMeasure: number;
  loopEndMeasure: number;
  playInactiveHand: boolean;
  showKeyGuides: boolean;
  metronomeEnabled: boolean;
}

export type PracticeFinishReason = 'completed' | 'loop' | 'stopped' | 'interrupted';

export interface PracticeMeasureSummary {
  measure: number;
  hand: HandFilter;
  correct: number;
  timing: number;
  missed: number;
  wrong: number;
}

export interface PracticeDayTime {
  day: string;
  milliseconds: number;
}

export interface PracticeRunRecord {
  id: string;
  pieceId: string;
  pieceTitle: string;
  completedAt: number;
  mode: PracticeMode;
  handFilter: HandFilter;
  tempoScale: number;
  measureStart: number;
  measureEnd: number;
  totalExpectedNotes: number;
  attemptedNotes?: number;
  attemptedTargetIds?: string[];
  measureSummaries?: PracticeMeasureSummary[];
  activeDays?: PracticeDayTime[];
  guidedPracticeId?: string;
  guidedTargetPct?: number;
  detailsPruned?: boolean;
  sessionId?: string;
  passNumber?: number;
  startTempoScale?: number;
  finishReason?: PracticeFinishReason;
  correctNotes: number;
  wrongNotes: number;
  missedNotes: number;
  timingErrors: number;
  accuracyPct: number;
  errors: TrainingError[];
}

export interface PianoGuideState {
  expectedRh: Set<number>;
  expectedLh: Set<number>;
  matchedNotes: Set<number>;
  hitNotes: Set<number>;
  errorNotes: Set<number>;
}
