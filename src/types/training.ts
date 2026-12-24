export type HandId = 'rh' | 'lh';

export type HandFilter = 'both' | 'rh' | 'lh';

export type PracticeMode = 'wait' | 'tempo';

export type ScoreSourceType = 'builtin' | 'musicxml' | 'midi' | 'image' | 'pdf';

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
}

export interface TrainingPiece {
  id: string;
  title: string;
  composer: string;
  sourceType: ScoreSourceType;
  keySignatureFifths: number;
  keySignatureLabel: string;
  timeSignatureBeats: number;
  timeSignatureBeatType: number;
  bpm: number;
  totalMeasures: number;
  notes: ScoreNote[];
  analysisNotes: string;
  createdAt: number;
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

export interface PracticeSettings {
  mode: PracticeMode;
  handFilter: HandFilter;
  /** 0.4 to 1.25 */
  tempoScale: number;
  /** Play/practice only the chosen measure range (loopStartMeasure..loopEndMeasure) */
  sectionEnabled: boolean;
  loopEnabled: boolean;
  loopStartMeasure: number;
  loopEndMeasure: number;
  playInactiveHand: boolean;
  showKeyGuides: boolean;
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
  hitNotes: Set<number>;
  errorNotes: Set<number>;
}

export interface RenderedPdfPage {
  pageNumber: number;
  thumbnailUrl: string;
  width: number;
  height: number;
}
