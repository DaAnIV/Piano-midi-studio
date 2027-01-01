import { compensatedInputTimestamp } from '../utils/latencyCalibration';
import { useScoreLibraryStorage } from './useScoreLibraryStorage';
import { activeLibraryVersion, libraryScore, metadataForScore } from '../utils/scoreLibraryMetadata';
import type { ScoreLibraryEntry, ScoreLibraryMetadata } from '../types/scoreLibrary';
import type { GuidedRange } from '../utils/guidedPractice';
import { usePracticeHistory } from './usePracticeHistory';
import { createPracticeDuration } from '../utils/practiceProgress';
import { buildSteps, CHORD_GROUP_TOLERANCE_BEATS, type ChordStep } from '../utils/scoreOnsets';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  FingerNumber,
  HandFilter,
  LiveStepFeedback,
  NoteGradeStatus,
  PianoGuideState,
  PracticeFinishReason,
  PracticeRunRecord,
  PracticeSettings,
  ScoreEdit,
  ScoreNote,
  StepOutcomeSummary,
  TrainingError,
  TrainingPiece,
} from '../types/training';
import { STARTER_TRAINING_PIECES } from '../utils/starterPieces';
import { deleteRawMusicXml } from '../utils/musicXmlCache';
import { isIosShell } from '../platform/capacitorEnvironment';
import { beatInMeasure, measureAtBeat, measureTiming, nextMeasurePulse } from '../utils/scoreTimeline';
import { clampPracticeBeat, loadActiveScore, loadPracticePositions, restorePracticePositions, storeActiveScore, storePracticePositions } from '../utils/practicePosition';
import { appendScoreEdit, applyScoreEdits, undoScoreEdit, type NoteChanges } from '../utils/scoreEdits';
import { matchPracticeOnset } from '../utils/practiceMatching';
import { gradePracticePass } from '../utils/practiceGrading';
import { emitPracticeTicks, PracticeClock } from '../utils/practiceClock';
import type { DeletionQueue } from './useDeletionQueue';


function clampMidi(midi: number): number {
  return Math.max(21, Math.min(108, Math.round(midi)));
}

const TEMPO_HIT_WINDOW_MS = 150;
const TEMPO_TIMING_WINDOW_MS = 340;

interface UseTrainingSessionOptions {
  deletions: DeletionQueue;
  inputTimingGraceMs?: number;
  onPlayAccompanimentNote: (midi: number, velocity: number, durationMs: number, releaseAt?: () => number) => void;
  onRetimingAccompaniment: () => void;
  onPlayMetronomeClick?: (isAccent: boolean) => void;
  onStopScheduledNotes: () => void;
  onNotify: (msg: string) => void;
}

interface PracticeAttempt {
  sessionId: string;
  passNumber: number;
  piece: TrainingPiece;
  settings: PracticeSettings;
  range: { start: number; end: number };
  targets: ScoreNote[];
}


function matchesHand(note: ScoreNote, filter: HandFilter): boolean {
  if (filter === 'both') return true;
  return note.hand === filter;
}

/**
 * Converts quarter-note BPM into milliseconds per score beat (e.g. in 9/8, 1 score beat = 1 eighth note = 0.5 quarter note).
 */
function getMsPerScoreBeat(piece: TrainingPiece, tempoScale: number): number {
  const effectiveQuarterBpm = Math.max(24, piece.bpm * tempoScale);
  const beatQuarterFactor = 4 / (piece.timeSignatureBeatType || 4);
  return (60000 / effectiveQuarterBpm) * beatQuarterFactor;
}

const CROSS_STEP_PITCH_DEBOUNCE_MS = 55;
const FLOW_CHORD_SETTLE_MS = 280;

export { buildSteps } from '../utils/scoreOnsets';

function computePracticeScope(piece: TrainingPiece, settings: PracticeSettings) {
  const maxM = Math.max(1, piece.totalMeasures);
  const range = settings.sectionEnabled
    ? {
        start: Math.max(1, Math.min(maxM, settings.loopStartMeasure)),
        end: Math.max(
          Math.max(1, Math.min(maxM, settings.loopStartMeasure)),
          Math.min(maxM, settings.loopEndMeasure)
        ),
      }
    : { start: 1, end: maxM };

  const practiceNotes = piece.notes.filter(
    (n) =>
      n.measure >= range.start &&
      n.measure <= range.end &&
      matchesHand(n, settings.handFilter)
  );

  const inactiveHandNotes =
    settings.handFilter === 'both'
      ? []
      : piece.notes.filter(
          (n) =>
            n.measure >= range.start &&
            n.measure <= range.end &&
            !matchesHand(n, settings.handFilter)
        );

  const steps = buildSteps(practiceNotes);
  return { range, practiceNotes, inactiveHandNotes, steps };
}

export function useTrainingSession({
  deletions: { entries, stage },
  inputTimingGraceMs = 0,
  onPlayAccompanimentNote,
  onRetimingAccompaniment,
  onPlayMetronomeClick,
  onStopScheduledNotes,
  onNotify,
}: UseTrainingSessionOptions) {
  const pieceStorage = useScoreLibraryStorage();
  const { items: storedEntries, edit: editLibrary, hydrated: piecesHydrated, workspace } = pieceStorage;
  const { storage: historyStorage, addPass } = usePracticeHistory();
  const [activeDuration] = useState(createPracticeDuration);
  const hiddenLibraryIds = useMemo(() => new Set(entries.flatMap(entry => entry.kind === 'score'
    ? [entry.id, ...(entry.versionIds ?? [])] : [])), [entries]);
  const libraryEntries = useMemo(() => storedEntries.filter(entry => !hiddenLibraryIds.has(entry.id)), [hiddenLibraryIds, storedEntries]);
  const storedScores = useMemo(() => libraryEntries.flatMap(entry => entry.versions.flatMap(version => {
    const score = libraryScore(entry, version);
    return score ? [score] : [];
  })), [libraryEntries]);
  const libraryScores = useMemo(() => libraryEntries.flatMap(entry => {
    const score = libraryScore(entry);
    return score ? [score] : [];
  }), [libraryEntries]);
  const userPieces = useMemo(() => libraryScores.filter(piece => !piece.archivedAt).map(applyScoreEdits), [libraryScores]);
  const backupScores = useMemo(() => storedScores, [storedScores]);
  const { items: storedHistory, edit: setHistory } = historyStorage;
  const clearedRuns = useMemo(() => new Set(entries.flatMap((entry) => entry.kind === 'history' ? entry.runIds : [])), [entries]);
  const history = useMemo(() => storedHistory.filter((run) =>
    !hiddenLibraryIds.has(run.pieceId) && !clearedRuns.has(run.id)
  ), [clearedRuns, hiddenLibraryIds, storedHistory]);

  const pieces = useMemo<TrainingPiece[]>(
    () => [...userPieces, ...STARTER_TRAINING_PIECES],
    [userPieces]
  );

  const [savedScore] = useState(loadActiveScore);
  const [selectedPieceId, setSelectedPieceId] = useState<string>(
    () => savedScore ?? userPieces[0]?.id ?? STARTER_TRAINING_PIECES[0].id
  );

  const selectedHydratedDefault = useRef(false);
  const firstUserPieceId = userPieces[0]?.id;
  useEffect(() => {
    if (!piecesHydrated || selectedHydratedDefault.current) return;
    selectedHydratedDefault.current = true;
    setSelectedPieceId((current) => {
      if (pieces.some((piece) => piece.id === current) && (savedScore || current !== STARTER_TRAINING_PIECES[0].id)) {
        return current;
      }
      return firstUserPieceId ?? STARTER_TRAINING_PIECES[0].id;
    });
  }, [firstUserPieceId, pieces, piecesHydrated, savedScore]);

  const activePiece = useMemo<TrainingPiece>(
    () => pieces.find((p) => p.id === selectedPieceId) ?? pieces[0],
    [pieces, selectedPieceId]
  );

  const [practiceSettings, setPracticeSettings] = useState<PracticeSettings>(() => ({
    mode: 'wait',
    waitPolicy: 'flow',
    handFilter: 'both',
    tempoScale: 1.0,
    transposeSemitones: 0,
    sectionEnabled: false,
    focusSectionOnly: false,
    loopEnabled: false,
    loopStartMeasure: 1,
    loopEndMeasure: activePiece?.totalMeasures ?? 8,
    playInactiveHand: true,
    showKeyGuides: true,
    metronomeEnabled: true,
  }));

  const [isPracticing, setIsPracticing] = useState(false);
  const [isPlayingPiece, setIsPlayingPiece] = useState(false);
  const [countInBeat, setCountInBeat] = useState<number>(0);
  const [initialPositions] = useState(loadPracticePositions);
  const positions = useRef(initialPositions);
  const initialBeat = initialPositions.get(activePiece.id) ?? 0;
  const [startMarkerBeat, setStartMarkerBeat] = useState(initialBeat);
  const [playheadBeat, setPlayheadBeat] = useState(initialBeat);
  const [isPaused, setIsPaused] = useState(false);
  const pausedAtRef = useRef<number | null>(null);
  const resumeFrameRef = useRef<FrameRequestCallback | null>(null);
  const playheadRef = useRef(playheadBeat);
  const [activeStepIndex, setActiveStepIndex] = useState<number>(0);
  const [noteStatuses, setNoteStatuses] = useState<Record<string, NoteGradeStatus>>({});
  const [liveErrors, setLiveErrors] = useState<TrainingError[]>([]);
  const [wrongMidiOnStep, setWrongMidiOnStep] = useState<number[]>([]);
  const [lastStepOutcome, setLastStepOutcome] = useState<StepOutcomeSummary | null>(null);
  const [lastRunReport, setLastRunReport] = useState<PracticeRunRecord | null>(null);
  const [flashHitNotes, setFlashHitNotes] = useState<Set<number>>(() => new Set());
  const [flashErrorNotes, setFlashErrorNotes] = useState<Set<number>>(() => new Set());

  // Refs for real-time MIDI grading & rAF loop without stale closures
  const isPracticingRef = useRef(isPracticing);
  const isPlayingPieceRef = useRef(isPlayingPiece);
  const settingsRef = useRef(practiceSettings);
  const manualPractice = useRef<{
    pieceId: string;
    beat: number;
    settings: PracticeSettings;
    guideId: string;
    target: number;
  } | null>(null);
  const pieceRef = useRef(activePiece);
  const noteStatusesRef = useRef<Record<string, NoteGradeStatus>>({});
  const liveErrorsRef = useRef<TrainingError[]>([]);
  const wrongMidiOnStepRef = useRef<number[]>([]);
  const flowSettleTimerRef = useRef<number | null>(null);
  const activeStepIndexRef = useRef(0);
  const matchedInStepRef = useRef<Set<string>>(new Set());
  const recentlyHitMidiInStepRef = useRef<Map<number, number>>(new Map());
  const lastAcceptedPitchAtRef = useRef<Map<number, number>>(new Map());
  const rafRef = useRef<number | null>(null);
  const attemptRef = useRef<PracticeAttempt | null>(null);

  useEffect(() => {
    playheadRef.current = playheadBeat;
  }, [playheadBeat]);
  const practiceClockRef = useRef<PracticeClock | null>(null);
  const timingGrace = useRef(inputTimingGraceMs);
  timingGrace.current = inputTimingGraceMs;
  const tempoStartBeatRef = useRef(0);
  const playedAccompIdsRef = useRef<Set<string>>(new Set());
  const playedListenIdsRef = useRef<Set<string>>(new Set());
  const flashTimersRef = useRef<number[]>([]);

  useEffect(() => {
    isPracticingRef.current = isPracticing;
  }, [isPracticing]);

  useEffect(() => {
    isPlayingPieceRef.current = isPlayingPiece;
  }, [isPlayingPiece]);

  useEffect(() => {
    settingsRef.current = practiceSettings;
  }, [practiceSettings]);

  useEffect(() => {
    const previous = pieceRef.current;
    pieceRef.current = activePiece;
    if (previous.id === activePiece.id && previous.bpm !== activePiece.bpm &&
      (isPlayingPieceRef.current || (isPracticingRef.current && settingsRef.current.mode === 'tempo'))) {
      practiceClockRef.current?.setTempo(getMsPerScoreBeat(activePiece, settingsRef.current.tempoScale), pausedAtRef.current ?? performance.now());
      onRetimingAccompaniment();
    }
  }, [activePiece, onRetimingAccompaniment]);

  // Cleanup timers and rAF on unmount
  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      if (flowSettleTimerRef.current !== null) {
        window.clearTimeout(flowSettleTimerRef.current);
        flowSettleTimerRef.current = null;
      }
      for (const t of flashTimersRef.current) window.clearTimeout(t);
    };
  }, []);

  useEffect(() => {
    const beat = clampPracticeBeat(activePiece, { start: 1, end: activePiece.totalMeasures },
      positions.current.get(activePiece.id) ?? 0);
    setStartMarkerBeat(beat);
    setPlayheadBeat(beat);
  }, [activePiece.id]);

  // Derive active measure window & steps for current piece + settings
  const measureRange = useMemo(() => {
    const maxM = Math.max(1, activePiece.totalMeasures);
    if (!practiceSettings.sectionEnabled) {
      return { start: 1, end: maxM };
    }
    const start = Math.max(1, Math.min(maxM, practiceSettings.loopStartMeasure));
    const end = Math.max(start, Math.min(maxM, practiceSettings.loopEndMeasure));
    return { start, end };
  }, [
    activePiece.totalMeasures,
    practiceSettings.sectionEnabled,
    practiceSettings.loopStartMeasure,
    practiceSettings.loopEndMeasure,
  ]);

  const practiceNotes = useMemo(() => {
    return activePiece.notes.filter(
      (n) =>
        n.measure >= measureRange.start &&
        n.measure <= measureRange.end &&
        matchesHand(n, practiceSettings.handFilter)
    );
  }, [activePiece.notes, measureRange.end, measureRange.start, practiceSettings.handFilter]);

  const inactiveHandNotes = useMemo(() => {
    if (practiceSettings.handFilter === 'both') return [];
    return activePiece.notes.filter(
      (n) =>
        n.measure >= measureRange.start &&
        n.measure <= measureRange.end &&
        !matchesHand(n, practiceSettings.handFilter)
    );
  }, [activePiece.notes, measureRange.end, measureRange.start, practiceSettings.handFilter]);

  const steps = useMemo(() => buildSteps(practiceNotes), [practiceNotes]);

  const stepsRef = useRef(steps);
  const practiceNotesRef = useRef(practiceNotes);
  const inactiveHandNotesRef = useRef(inactiveHandNotes);
  const measureRangeRef = useRef(measureRange);

  useEffect(() => {
    stepsRef.current = steps;
    practiceNotesRef.current = practiceNotes;
    inactiveHandNotesRef.current = inactiveHandNotes;
    measureRangeRef.current = measureRange;
  }, [steps, practiceNotes, inactiveHandNotes, measureRange]);

  const flashKey = useCallback((kind: 'hit' | 'error', midi: number) => {
    const setter = kind === 'hit' ? setFlashHitNotes : setFlashErrorNotes;
    setter((prev) => {
      const next = new Set(prev);
      next.add(midi);
      return next;
    });
    const timer = window.setTimeout(() => {
      setter((prev) => {
        if (!prev.has(midi)) return prev;
        const next = new Set(prev);
        next.delete(midi);
        return next;
      });
    }, kind === 'hit' ? 280 : 420);
    flashTimersRef.current.push(timer);
  }, []);

  const clearFlowSettleTimer = useCallback(() => {
    if (flowSettleTimerRef.current !== null) {
      window.clearTimeout(flowSettleTimerRef.current);
      flowSettleTimerRef.current = null;
    }
  }, []);

  const stopRaf = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const rememberPosition = useCallback((beat: number) => {
    const piece = pieceRef.current;
    const next = clampPracticeBeat(piece, measureRangeRef.current, beat);
    if (!manualPractice.current) {
      positions.current.set(piece.id, next);
      storePracticePositions(positions.current);
    }
    setStartMarkerBeat(next);
    return next;
  }, []);

  const currentPosition = useCallback(() => {
    if (isPlayingPieceRef.current || (isPracticingRef.current && settingsRef.current.mode === 'tempo')) {
      const clock = practiceClockRef.current;
      if (clock) {
        return Math.max(tempoStartBeatRef.current, clock.beatAt(pausedAtRef.current ?? performance.now()));
      }
    }
    return playheadRef.current;
  }, []);

  const clearPausedState = useCallback(() => {
    pausedAtRef.current = null;
    resumeFrameRef.current = null;
    setIsPaused(false);
  }, []);

  const pauseTransport = useCallback(() => {
    if ((!isPlayingPieceRef.current && !isPracticingRef.current) || pausedAtRef.current !== null) return;
    const beat = currentPosition();
    pausedAtRef.current = performance.now();
    activeDuration.pause();
    setIsPaused(true);
    setPlayheadBeat(beat);
    rememberPosition(beat);
    stopRaf();
    clearFlowSettleTimer();
    onStopScheduledNotes();
  }, [activeDuration, clearFlowSettleTimer, currentPosition, onStopScheduledNotes, rememberPosition, stopRaf]);

  const togglePause = useCallback(() => {
    if (!isPlayingPieceRef.current && !isPracticingRef.current) return;
    const now = performance.now();
    if (pausedAtRef.current !== null) {
      practiceClockRef.current?.shiftTime(now - pausedAtRef.current);
      pausedAtRef.current = null;
      if (isPracticingRef.current) activeDuration.start();
      setIsPaused(false);
      lastAcceptedPitchAtRef.current.clear();
      if (resumeFrameRef.current) rafRef.current = requestAnimationFrame(resumeFrameRef.current);
    } else pauseTransport();
  }, [activeDuration, pauseTransport]);

  const stopListenPlayback = useCallback(() => {
    if (isPlayingPieceRef.current) {
      rememberPosition(currentPosition());
      clearPausedState();
      stopRaf();
      setIsPlayingPiece(false);
      isPlayingPieceRef.current = false;
      onStopScheduledNotes();
    }
  }, [clearPausedState, currentPosition, onStopScheduledNotes, rememberPosition, stopRaf]);

  const updateTempoTargets = useCallback((clock: PracticeClock, now: number, markActive: boolean) => {
    const attempt = attemptRef.current;
    if (!attempt) return;
    let changed = false;
    const updated = { ...noteStatusesRef.current };
    const errors: TrainingError[] = [];
    for (const note of attempt.targets) {
      const status = updated[note.id];
      if (status && status !== 'pending' && status !== 'active') continue;
      const target = clock.deadline(note.startBeat);
      if (now > target + TEMPO_TIMING_WINDOW_MS + timingGrace.current) {
        updated[note.id] = 'missed';
        changed = true;
        errors.push({
          id: `err-miss-${note.id}-${attempt.passNumber}`,
          kind: 'missed-note',
          measure: note.measure,
          beat: note.beat,
          expectedMidi: [clampMidi(note.midi + settingsRef.current.transposeSemitones)],
          hand: note.hand,
          timestampMs: Date.now(),
        });
      } else if (markActive && now >= target - TEMPO_HIT_WINDOW_MS && status !== 'active') {
        updated[note.id] = 'active';
        changed = true;
      }
    }
    if (changed) {
      noteStatusesRef.current = updated;
      setNoteStatuses(updated);
    }
    if (errors.length) {
      liveErrorsRef.current = [...liveErrorsRef.current, ...errors];
      setLiveErrors(liveErrorsRef.current);
    }
  }, []);

  const savePracticePass = useCallback((finishReason: PracticeFinishReason) => {
    const attempt = attemptRef.current;
    if (!attempt) return;
    if (attempt.settings.mode === 'tempo' && practiceClockRef.current) {
      updateTempoTargets(practiceClockRef.current, pausedAtRef.current ?? performance.now(), false);
    }
    const record = gradePracticePass({
      id: `${attempt.sessionId}-${attempt.passNumber}`,
      sessionId: attempt.sessionId,
      passNumber: attempt.passNumber,
      finishReason,
      pieceId: attempt.piece.id,
      pieceTitle: attempt.piece.title,
      completedAt: Date.now(),
      activeDays: activeDuration.take(),
      guidedPracticeId: manualPractice.current?.guideId,
      guidedTargetPct: manualPractice.current?.target,
      mode: attempt.settings.mode,
      handFilter: attempt.settings.handFilter,
      startTempoScale: attempt.settings.tempoScale,
      tempoScale: settingsRef.current.tempoScale,
      measureStart: attempt.range.start,
      measureEnd: attempt.range.end,
    }, attempt.targets, noteStatusesRef.current, liveErrorsRef.current);

    if (record) {
      setLastRunReport(record);
      addPass(record);
    }
  }, [activeDuration, addPass, updateTempoTargets]);

  const prepareNextPass = useCallback(() => {
    savePracticePass('loop');
    activeDuration.start();
    const attempt = attemptRef.current;
    if (attempt) {
      const settings = settingsRef.current;
      const range = measureRangeRef.current;
      attemptRef.current = {
        ...attempt,
        passNumber: attempt.passNumber + 1,
        settings,
        range,
        targets: practiceNotesRef.current,
      };
    }
    noteStatusesRef.current = {};
    setNoteStatuses({});
    liveErrorsRef.current = [];
    setLiveErrors([]);
    setLastStepOutcome(null);
  }, [activeDuration, savePracticePass]);

  const finalizeRun = useCallback((reason?: PracticeFinishReason) => {
    if (reason) savePracticePass(reason);
    else activeDuration.take();
    if (reason !== 'completed' && isPracticingRef.current) rememberPosition(currentPosition());
    clearPausedState();
    attemptRef.current = null;
    stopRaf();
    clearFlowSettleTimer();
    setIsPracticing(false);
    isPracticingRef.current = false;
    setIsPlayingPiece(false);
    isPlayingPieceRef.current = false;
    setCountInBeat(0);
    wrongMidiOnStepRef.current = [];
    setWrongMidiOnStep([]);
    onStopScheduledNotes();
  }, [activeDuration, clearFlowSettleTimer, clearPausedState, currentPosition, onStopScheduledNotes, rememberPosition, savePracticePass, stopRaf]);

  const startTempoLoop = useCallback(
    (startBeat: number, withCountIn: boolean) => {
      stopRaf();
      const p = pieceRef.current;
      const s = settingsRef.current;
      const range = measureRangeRef.current;
      const startMeter = measureTiming(p, measureAtBeat(p, startBeat));
      const countInPulse = p.timeSignatureBeatType / startMeter.beatType;
      const countInBeats = withCountIn ? startMeter.beats : 0;
      setCountInBeat(countInBeats);
      const firstBeat = startBeat - countInBeats * countInPulse;
      const clock = new PracticeClock(firstBeat, performance.now(), getMsPerScoreBeat(p, s.tempoScale));
      practiceClockRef.current = clock;
      tempoStartBeatRef.current = startBeat;
      playedAccompIdsRef.current = new Set();
      let nextCountInTick = 0;
      let nextTick = nextMeasurePulse(p, startBeat);
      const endBeat = measureTiming(p, range.end).endBeat;

      const tick = (frameNow: number) => {
        if (!isPracticingRef.current || pausedAtRef.current !== null || settingsRef.current.mode !== 'tempo') return;

        const currentBeat = clock.beatAt(frameNow);
        nextCountInTick = emitPracticeTicks(nextCountInTick, (currentBeat - firstBeat) / countInPulse, countInBeats, (tick) => {
          if (settingsRef.current.metronomeEnabled) onPlayMetronomeClick?.(tick === 0);
        });
        while (nextTick <= currentBeat && nextTick < endBeat) {
          if (settingsRef.current.metronomeEnabled) onPlayMetronomeClick?.(Math.abs(beatInMeasure(p, nextTick) - 1) < 1e-7);
          nextTick = nextMeasurePulse(p, nextTick + 1e-6);
        }
        setCountInBeat(Math.max(0, Math.ceil((startBeat - currentBeat) / countInPulse)));
        setPlayheadBeat(Math.max(startBeat, currentBeat));

        if (currentBeat < startBeat) {
          rafRef.current = requestAnimationFrame(tick);
          return;
        }

        // Trigger soft accompaniment for inactive hand if enabled
        if (settingsRef.current.playInactiveHand && settingsRef.current.handFilter !== 'both') {
          const transpose = settingsRef.current.transposeSemitones || 0;
          for (const accomp of inactiveHandNotesRef.current) {
            if (
              !playedAccompIdsRef.current.has(accomp.id) &&
              accomp.startBeat >= tempoStartBeatRef.current - 0.05 &&
              accomp.startBeat <= currentBeat
            ) {
              playedAccompIdsRef.current.add(accomp.id);
              onPlayAccompanimentNote(
                clampMidi(accomp.midi + transpose),
                56,
                140,
                () => clock.deadline(accomp.startBeat + accomp.durationBeats * 0.9)
              );
            }
          }
        }

        updateTempoTargets(clock, frameNow, true);

        // Give the final target its full late window before grading or wrapping.
        if (currentBeat >= endBeat + 0.5 && !attemptRef.current?.targets.some(
          (note) => frameNow <= clock.deadline(note.startBeat) + TEMPO_TIMING_WINDOW_MS + timingGrace.current
        )) {
          if (settingsRef.current.loopEnabled) {
            prepareNextPass();
            const loopBeat = measureTiming(p, range.start).startBeat;
            startTempoLoop(loopBeat, false);
            return;
          } else {
            finalizeRun('completed');
            onNotify('Practice run complete — review your error breakdown below');
            return;
          }
        }

        rafRef.current = requestAnimationFrame(tick);
      };

      resumeFrameRef.current = tick;
      rafRef.current = requestAnimationFrame(tick);
    },
    [finalizeRun, onNotify, onPlayAccompanimentNote, onPlayMetronomeClick, prepareNextPass, stopRaf, updateTempoTargets]
  );

  const runListenLoop = useCallback(
    (startBeat: number) => {
      stopRaf();
      tempoStartBeatRef.current = startBeat;
      playedListenIdsRef.current = new Set();

      let clock = new PracticeClock(
        startBeat,
        performance.now(),
        getMsPerScoreBeat(pieceRef.current, settingsRef.current.tempoScale)
      );
      practiceClockRef.current = clock;

      const tick = (frameNow: number) => {
        if (!isPlayingPieceRef.current || pausedAtRef.current !== null) return;

        const p = pieceRef.current;
        const s = settingsRef.current;
        const range = measureRangeRef.current;
        let currentBeat = clock.beatAt(frameNow);

        const sectionStartBeat = measureTiming(p, range.start).startBeat;
        const endBeat = measureTiming(p, range.end).endBeat;

        // If user narrowed the section while playing and playhead is before the new start, jump in cleanly
        if (currentBeat < sectionStartBeat - 0.05) {
          currentBeat = sectionStartBeat;
          clock = new PracticeClock(sectionStartBeat, frameNow, getMsPerScoreBeat(p, s.tempoScale));
          practiceClockRef.current = clock;
          tempoStartBeatRef.current = sectionStartBeat;
          playedListenIdsRef.current = new Set();
        }

        setPlayheadBeat(currentBeat);

        const nextStatuses: Record<string, NoteGradeStatus> = {};
        let anyChanged = false;

        const transpose = s.transposeSemitones || 0;
        for (const n of practiceNotesRef.current) {
          if (n.startBeat < tempoStartBeatRef.current - 0.05) continue;

          if (!playedListenIdsRef.current.has(n.id) && n.startBeat <= currentBeat) {
            playedListenIdsRef.current.add(n.id);
            const velocity = n.hand === 'rh' ? 80 : 64;
            const startedClock = clock;
            onPlayAccompanimentNote(
              clampMidi(n.midi + transpose), velocity, 120,
              () => startedClock.deadline(n.startBeat + n.durationBeats * 0.92)
            );
          }

          if (currentBeat >= n.startBeat && currentBeat <= n.startBeat + Math.max(0.35, n.durationBeats)) {
            nextStatuses[n.id] = 'active';
            if (noteStatusesRef.current[n.id] !== 'active') anyChanged = true;
          } else if (noteStatusesRef.current[n.id] === 'active') {
            anyChanged = true;
          }
        }

        if (anyChanged) {
          noteStatusesRef.current = nextStatuses;
          setNoteStatuses(nextStatuses);
        }

        if (currentBeat >= endBeat + 0.5) {
          if (s.loopEnabled) {
            noteStatusesRef.current = {};
            setNoteStatuses({});
            runListenLoop(sectionStartBeat);
            return;
          }
          stopRaf();
          clearPausedState();
          setIsPlayingPiece(false);
          isPlayingPieceRef.current = false;
          noteStatusesRef.current = {};
          setNoteStatuses({});
          onStopScheduledNotes();
          setPlayheadBeat(sectionStartBeat);
          return;
        }

        rafRef.current = requestAnimationFrame(tick);
      };

      resumeFrameRef.current = tick;
      rafRef.current = requestAnimationFrame(tick);
    },
    [clearPausedState, onPlayAccompanimentNote, onStopScheduledNotes, stopRaf]
  );

  const startListenPlayback = useCallback(
    (fromMeasure?: number, fromBeat?: number) => {
      if (isPracticingRef.current) finalizeRun('interrupted');
      clearPausedState();
      stopRaf();
      onStopScheduledNotes();
      setIsPlayingPiece(false);
      isPlayingPieceRef.current = false;
      setIsPracticing(false);
      isPracticingRef.current = false;
      setCountInBeat(0);

      const p = pieceRef.current;
      const s = settingsRef.current;
      const scope = computePracticeScope(p, s);
      measureRangeRef.current = scope.range;
      practiceNotesRef.current = scope.practiceNotes;
      inactiveHandNotesRef.current = scope.inactiveHandNotes;
      stepsRef.current = scope.steps;

      const startBeat = rememberPosition(fromBeat ?? (fromMeasure === undefined
        ? (positions.current.get(p.id) ?? 0)
        : measureTiming(p, fromMeasure).startBeat));

      if (!scope.practiceNotes.some((note) => note.startBeat >= startBeat - 0.05)) {
        onNotify('No notes in the selected hand/measure range to play');
        return;
      }

      noteStatusesRef.current = {};
      setNoteStatuses({});
      setPlayheadBeat(startBeat);
      setIsPlayingPiece(true);
      isPlayingPieceRef.current = true;
      runListenLoop(startBeat);
    },
    [clearPausedState, finalizeRun, onNotify, onStopScheduledNotes, rememberPosition, runListenLoop, stopRaf]
  );

  const startPractice = useCallback(
    (fromMeasure?: number, fromBeat?: number) => {
      if (isPracticingRef.current) finalizeRun('interrupted');
      clearPausedState();
      stopRaf();
      clearFlowSettleTimer();
      onStopScheduledNotes();
      setIsPlayingPiece(false);
      isPlayingPieceRef.current = false;

      const p = pieceRef.current;
      const s = settingsRef.current;
      const scope = computePracticeScope(p, s);
      measureRangeRef.current = scope.range;
      practiceNotesRef.current = scope.practiceNotes;
      inactiveHandNotesRef.current = scope.inactiveHandNotes;
      stepsRef.current = scope.steps;

      const range = scope.range;
      const startBeat = rememberPosition(fromBeat ?? (fromMeasure === undefined
        ? (positions.current.get(p.id) ?? 0)
        : measureTiming(p, fromMeasure).startBeat));
      const startM = measureAtBeat(p, startBeat);

      const freshStatuses: Record<string, NoteGradeStatus> = {};
      noteStatusesRef.current = freshStatuses;
      setNoteStatuses(freshStatuses);

      liveErrorsRef.current = [];
      setLiveErrors([]);
      wrongMidiOnStepRef.current = [];
      setWrongMidiOnStep([]);
      setLastStepOutcome(null);
      setLastRunReport(null);
      matchedInStepRef.current = new Set();
      recentlyHitMidiInStepRef.current = new Map();
      lastAcceptedPitchAtRef.current = new Map();

      if (scope.steps.length === 0) {
        onNotify('No notes in the selected hand/measure range to practice');
        return;
      }

      const startTargets = scope.practiceNotes.filter((note) => note.startBeat >= startBeat - 0.05);
      if (startTargets.length === 0) {
        onNotify('No notes in the selected hand from this measure');
        return;
      }
      attemptRef.current = {
        sessionId: crypto.randomUUID(),
        passNumber: 1,
        piece: p,
        settings: s,
        range: { start: startM, end: range.end },
        targets: startTargets,
      };
      const foundIdx = scope.steps.findIndex(
        (st) => st.measure >= startM && st.startBeat >= startBeat - 0.05
      );
      const initialStepIdx = foundIdx >= 0 ? foundIdx : 0;
      activeStepIndexRef.current = initialStepIdx;
      setActiveStepIndex(initialStepIdx);

      setIsPracticing(true);
      isPracticingRef.current = true;
      activeDuration.start();

      if (s.mode === 'wait') {
        const firstStep = scope.steps[initialStepIdx];
        setPlayheadBeat(firstStep ? firstStep.startBeat : startBeat);
        setCountInBeat(0);
      } else {
        setPlayheadBeat(startBeat);
        startTempoLoop(startBeat, true);
      }
    },
    [activeDuration, clearFlowSettleTimer, clearPausedState, finalizeRun, onNotify, onStopScheduledNotes, rememberPosition, startTempoLoop, stopRaf]
  );

  const stopPractice = useCallback(
    (saveReport = true) => {
      finalizeRun(saveReport ? 'stopped' : undefined);
    },
    [finalizeRun]
  );

  const interruptPractice = useCallback(() => {
    if (isPracticingRef.current) finalizeRun('interrupted');
  }, [finalizeRun]);

  const restartPractice = useCallback(() => {
    const marker = positions.current.get(pieceRef.current.id) ?? 0;
    if (isPlayingPieceRef.current) startListenPlayback(undefined, marker);
    else startPractice(undefined, marker);
  }, [startListenPlayback, startPractice]);

  const fromBeginning = useCallback(() => {
    const measure = measureRangeRef.current.start;
    if (isPracticingRef.current) startPractice(measure);
    else if (isPlayingPieceRef.current) startListenPlayback(measure);
    else setPlayheadBeat(rememberPosition(measureTiming(pieceRef.current, measure).startBeat));
  }, [rememberPosition, startListenPlayback, startPractice]);

  const jumpToMeasure = useCallback(
    (measure: number) => {
      const range = measureRangeRef.current;
      if (isPracticingRef.current && (measure < range.start || measure > range.end)) return;
      const clamped = Math.max(1, Math.min(pieceRef.current.totalMeasures, measure));
      if (isPracticingRef.current) {
        startPractice(clamped);
      } else if (isPlayingPieceRef.current) {
        startListenPlayback(clamped);
      } else {
        const targetBeat = measureTiming(pieceRef.current, clamped).startBeat;
        setPlayheadBeat(rememberPosition(targetBeat));
        const idx = stepsRef.current.findIndex((st) => st.measure >= clamped);
        if (idx >= 0) {
          activeStepIndexRef.current = idx;
          setActiveStepIndex(idx);
        }
      }
    },
    [rememberPosition, startListenPlayback, startPractice]
  );

  const advanceWaitStep = useCallback(
    (completedIdx: number, stepList: ChordStep[], outcome: StepOutcomeSummary) => {
      clearFlowSettleTimer();
      const s = settingsRef.current;
      const p = pieceRef.current;
      const step = stepList[completedIdx];
      const transpose = s.transposeSemitones || 0;

      // Play inactive hand accompaniment at this beat if isolating one hand
      if (step && s.playInactiveHand && s.handFilter !== 'both') {
        const msPerBeat = getMsPerScoreBeat(p, s.tempoScale);
        for (const accomp of inactiveHandNotesRef.current) {
          if (Math.abs(accomp.startBeat - step.startBeat) <= CHORD_GROUP_TOLERANCE_BEATS) {
            onPlayAccompanimentNote(
              clampMidi(accomp.midi + transpose),
              56,
              Math.max(180, accomp.durationBeats * msPerBeat * 0.9)
            );
          }
        }
      }

      matchedInStepRef.current = new Set();
      recentlyHitMidiInStepRef.current = new Map();
      wrongMidiOnStepRef.current = [];
      setWrongMidiOnStep([]);
      setLastStepOutcome(outcome);

      const nextIdx = completedIdx + 1;
      if (nextIdx >= stepList.length) {
        if (s.loopEnabled) {
          activeStepIndexRef.current = 0;
          setActiveStepIndex(0);
          prepareNextPass();
          setPlayheadBeat(stepList[0]?.startBeat ?? 0);
        } else {
          finalizeRun('completed');
          onNotify('Practice run complete — review your error breakdown below');
        }
      } else {
        activeStepIndexRef.current = nextIdx;
        setActiveStepIndex(nextIdx);
        setPlayheadBeat(stepList[nextIdx].startBeat);
      }
    },
    [clearFlowSettleTimer, finalizeRun, onNotify, onPlayAccompanimentNote, prepareNextPass]
  );

  // Settles a beat in Flow-Through mode: keeps matched notes green ('hit'), marks unhit notes red ('missed'), and advances cleanly
  const settleFlowStep = useCallback(
    (expectedIdx: number) => {
      clearFlowSettleTimer();
      if (!isPracticingRef.current || pausedAtRef.current !== null || settingsRef.current.mode !== 'wait') return;
      if (activeStepIndexRef.current !== expectedIdx) return;

      const stepList = stepsRef.current;
      const step = stepList[expectedIdx];
      if (!step) return;

      const transpose = settingsRef.current.transposeSemitones || 0;
      const nextStatuses: Record<string, NoteGradeStatus> = { ...noteStatusesRef.current };
      const matchedMidi: number[] = [];
      const missedMidi: number[] = [];
      const missedErrors: TrainingError[] = [];
      const nowEpoch = Date.now();

      for (const n of step.notes) {
        const pitch = clampMidi(n.midi + transpose);
        if (matchedInStepRef.current.has(n.id)) {
          nextStatuses[n.id] = 'hit';
          if (!matchedMidi.includes(pitch)) matchedMidi.push(pitch);
        } else {
          nextStatuses[n.id] = 'missed';
          if (!missedMidi.includes(pitch)) missedMidi.push(pitch);
          missedErrors.push({
            id: `err-flow-miss-${n.id}-${nowEpoch}`,
            kind: 'missed-note',
            measure: n.measure,
            beat: n.beat,
            expectedMidi: [pitch],
            hand: n.hand,
            timestampMs: nowEpoch,
          });
        }
      }

      noteStatusesRef.current = nextStatuses;
      setNoteStatuses(nextStatuses);

      if (missedErrors.length > 0) {
        liveErrorsRef.current = [...liveErrorsRef.current, ...missedErrors];
        setLiveErrors(liveErrorsRef.current);
      }

      const outcome: StepOutcomeSummary = {
        measure: step.measure,
        beat: step.beat,
        outcome:
          missedMidi.length === 0
            ? 'perfect'
            : matchedMidi.length > 0
              ? 'partial'
              : 'missed',
        matchedMidi,
        missedMidi,
        wrongMidi: [...wrongMidiOnStepRef.current],
        timestampMs: nowEpoch,
      };

      advanceWaitStep(expectedIdx, stepList, outcome);
    },
    [advanceWaitStep, clearFlowSettleTimer]
  );

  // Unified real-time MIDI / Touch key grading callback
  const handlePlayedNote = useCallback(
    (midi: number, timestamp = performance.now(), timingOffset = 0) => {
      if (!isPracticingRef.current || pausedAtRef.current !== null) return;
      const s = settingsRef.current;
      const p = pieceRef.current;

      // === WAIT MODE (Strict Wait & Flow-Through) ===
      if (s.mode === 'wait') {
        const nowMs = timestamp;
        // Ignore rapid duplicate triggers of the exact same MIDI pitch across step transitions
        // (e.g. hardware key bounce, dual BLE+USB ports, or MIDI loopback echo)
        const lastAccepted = lastAcceptedPitchAtRef.current.get(midi);
        if (lastAccepted !== undefined && nowMs - lastAccepted < CROSS_STEP_PITCH_DEBOUNCE_MS) {
          return;
        }

        const transpose = s.transposeSemitones || 0;

        const tryMatchOnCurrentStep = (): boolean => {
          const stepList = stepsRef.current;
          const idx = activeStepIndexRef.current;
          const step = stepList[idx];
          if (!step) return true;

          const { notes: matchingNotes } = matchPracticeOnset({
            notes: step.notes,
            playedPitch: midi,
            pressedAt: step.startBeat,
            window: CHORD_GROUP_TOLERANCE_BEATS,
            pitchOf: (note) => clampMidi(note.midi + transpose),
            timeOf: (note) => note.startBeat,
            eligible: (note) => !matchedInStepRef.current.has(note.id),
          });

          if (matchingNotes.length === 0) return false;

          const nextStatuses: Record<string, NoteGradeStatus> = {
            ...noteStatusesRef.current,
          };
          for (const matchingNote of matchingNotes) {
            matchedInStepRef.current.add(matchingNote.id);
            nextStatuses[matchingNote.id] = 'hit';
          }
          recentlyHitMidiInStepRef.current.set(midi, nowMs);
          lastAcceptedPitchAtRef.current.set(midi, nowMs);
          noteStatusesRef.current = nextStatuses;
          setNoteStatuses(nextStatuses);
          flashKey('hit', midi);

          // Check if entire chord step is satisfied
          if (matchedInStepRef.current.size >= step.notes.length) {
            const matchedMidi = Array.from(
              new Set(step.notes.map((n) => clampMidi(n.midi + transpose)))
            );
            advanceWaitStep(idx, stepList, {
              measure: step.measure,
              beat: step.beat,
              outcome: 'perfect',
              matchedMidi,
              missedMidi: [],
              wrongMidi: [...wrongMidiOnStepRef.current],
              timestampMs: Date.now(),
            });
          }
          return true;
        };

        if (tryMatchOnCurrentStep()) {
          return;
        }

        // Ignore quick accidental double-bounce of an already-hit note in the same chord
        const recentHitTime = recentlyHitMidiInStepRef.current.get(midi);
        if (recentHitTime && nowMs - recentHitTime < 220) {
          return;
        }

        const stepList = stepsRef.current;
        const idx = activeStepIndexRef.current;
        const step = stepList[idx];
        if (!step) return;

        // Flow-Through Next-Beat Catch-Up:
        // If you already attempted this beat (hit some notes or made an error) and now play a note
        // from the next beat, lock partial green/red on this beat, advance, and credit the new beat's note immediately.
        if (
          s.waitPolicy === 'flow' &&
          (matchedInStepRef.current.size > 0 || wrongMidiOnStepRef.current.length > 0)
        ) {
          const nextStep = stepList[idx + 1];
          const matchesNextStep =
            nextStep?.notes.some((n) => clampMidi(n.midi + transpose) === midi) ?? false;
          if (matchesNextStep) {
            settleFlowStep(idx);
            if (isPracticingRef.current) {
              tryMatchOnCurrentStep();
            }
            return;
          }
        }

        // Wrong note pressed!
        flashKey('error', midi);
        const nextWrongList = wrongMidiOnStepRef.current.includes(midi)
          ? wrongMidiOnStepRef.current
          : [...wrongMidiOnStepRef.current.slice(-3), midi];
        wrongMidiOnStepRef.current = nextWrongList;
        setWrongMidiOnStep(nextWrongList);

        const remainingExpected = step.notes
          .filter((n) => !matchedInStepRef.current.has(n.id))
          .map((n) => clampMidi(n.midi + transpose));
        const err: TrainingError = {
          id: `err-wrong-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          kind: 'wrong-note',
          measure: step.measure,
          beat: step.beat,
          expectedMidi: remainingExpected,
          playedMidi: midi,
          hand: s.handFilter,
          timestampMs: Date.now(),
        };
        liveErrorsRef.current = [...liveErrorsRef.current, err];
        setLiveErrors(liveErrorsRef.current);

        // In Flow-Through mode, advance cleanly so training never gets stuck:
        // - Single-note beat: mark missed (red) and advance right away.
        // - Multi-note chord: wait 280ms so simultaneous correct notes from the other hand still turn green first.
        if (s.waitPolicy === 'flow') {
          if (step.notes.length <= 1) {
            settleFlowStep(idx);
          } else if (flowSettleTimerRef.current === null) {
            const targetIdx = idx;
            flowSettleTimerRef.current = window.setTimeout(() => {
              flowSettleTimerRef.current = null;
              settleFlowStep(targetIdx);
            }, FLOW_CHORD_SETTLE_MS);
          }
        }
        return;
      }

      // === TEMPO MODE ===
      const now = compensatedInputTimestamp(timestamp, timingOffset);
      const clock = practiceClockRef.current;
      if (!clock || now < clock.deadline(tempoStartBeatRef.current) - TEMPO_TIMING_WINDOW_MS) {
        // Still in count-in before beat 1
        return;
      }

      const transpose = s.transposeSemitones || 0;
      const { notes: matched, delta } = matchPracticeOnset({
        notes: attemptRef.current?.targets ?? [],
        playedPitch: midi,
        pressedAt: now,
        window: TEMPO_TIMING_WINDOW_MS,
        pitchOf: (note) => clampMidi(note.midi + transpose),
        timeOf: (note) => clock.deadline(note.startBeat),
        eligible: (note) => {
          const status = noteStatusesRef.current[note.id];
          return !status || status === 'pending' || status === 'active';
        },
      });

      if (matched.length > 0) {
        const status: NoteGradeStatus = Math.abs(delta) <= TEMPO_HIT_WINDOW_MS
          ? 'hit'
          : delta < 0 ? 'early' : 'late';

        const updated = { ...noteStatusesRef.current };
        const timingErrors: TrainingError[] = [];
        for (const note of matched) {
          updated[note.id] = status;
          if (status === 'early' || status === 'late') {
            timingErrors.push({
              id: `err-time-${note.id}-${Date.now()}`,
              kind: status,
              measure: note.measure,
              beat: note.beat,
              expectedMidi: [midi],
              playedMidi: midi,
              timingDeltaMs: Math.round(delta),
              hand: note.hand,
              timestampMs: Date.now(),
            });
          }
        }
        if (timingErrors.length) {
          liveErrorsRef.current = [...liveErrorsRef.current, ...timingErrors];
          setLiveErrors(liveErrorsRef.current);
        }
        noteStatusesRef.current = updated;
        setNoteStatuses(noteStatusesRef.current);
        flashKey('hit', midi);
      } else {
        // Unmatched pitch in Tempo Mode -> wrong-note error
        flashKey('error', midi);
        const currentBeat = Math.max(0, clock.beatAt(now));
        const approxMeasure = measureAtBeat(p, currentBeat);
        const approxBeat = Math.round(beatInMeasure(p, currentBeat) * 4) / 4;
        const nearbyExpected = practiceNotesRef.current
          .filter((n) => Math.abs(n.startBeat - currentBeat) <= 0.75)
          .map((n) => clampMidi(n.midi + transpose));

        const wrongErr: TrainingError = {
          id: `err-t-wrong-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          kind: 'wrong-note',
          measure: approxMeasure,
          beat: approxBeat,
          expectedMidi: Array.from(new Set(nearbyExpected)),
          playedMidi: midi,
          hand: s.handFilter,
          timestampMs: Date.now(),
        };
        liveErrorsRef.current = [...liveErrorsRef.current, wrongErr];
        setLiveErrors(liveErrorsRef.current);
      }
    },
    [advanceWaitStep, flashKey, settleFlowStep]
  );

  // Piece management helpers
  const selectPiece = useCallback(
    (pieceId: string, supplied?: TrainingPiece) => {
      selectedHydratedDefault.current = true;
      storeActiveScore(pieceId);
      const opened = Date.now();
      if (!supplied && userPieces.some((piece) => piece.id === pieceId)) {
        void editLibrary(previous => previous.map(entry =>
          entry.activeVersionId === pieceId ? { ...entry, lastOpenedAt: opened } : entry
        ));
      }
      if (isPracticingRef.current) finalizeRun('interrupted');
      else stopListenPlayback();
      clearPausedState();
      stopRaf();
      clearFlowSettleTimer();
      onStopScheduledNotes();
      setIsPracticing(false);
      isPracticingRef.current = false;
      setIsPlayingPiece(false);
      isPlayingPieceRef.current = false;
      setCountInBeat(0);
      setSelectedPieceId(pieceId);
      const found = supplied ?? pieces.find((p) => p.id === pieceId);
      const nextSettings: PracticeSettings = {
        ...settingsRef.current,
        transposeSemitones: 0,
        sectionEnabled: false,
        focusSectionOnly: false,
        loopEnabled: false,
        loopStartMeasure: 1,
        loopEndMeasure: found?.totalMeasures ?? 8,
      };
      settingsRef.current = nextSettings;
      if (found) {
        pieceRef.current = found;
        const scope = computePracticeScope(found, nextSettings);
        measureRangeRef.current = scope.range;
        practiceNotesRef.current = scope.practiceNotes;
        inactiveHandNotesRef.current = scope.inactiveHandNotes;
        stepsRef.current = scope.steps;
      }
      setPracticeSettings(nextSettings);
      noteStatusesRef.current = {};
      setNoteStatuses({});
      liveErrorsRef.current = [];
      setLiveErrors([]);
      wrongMidiOnStepRef.current = [];
      setWrongMidiOnStep([]);
      setLastStepOutcome(null);
      setLastRunReport(null);
      matchedInStepRef.current = new Set();
      recentlyHitMidiInStepRef.current = new Map();
      lastAcceptedPitchAtRef.current = new Map();
      activeStepIndexRef.current = 0;
      setActiveStepIndex(0);
      setPlayheadBeat(0);
    },
    [clearFlowSettleTimer, clearPausedState, editLibrary, finalizeRun, onStopScheduledNotes, pieces, stopListenPlayback, stopRaf, userPieces]
  );

  const saveLibraryEntry = useCallback(async (
    entry: ScoreLibraryEntry,
    originalXml: string | undefined,
    replace: boolean,
    select: boolean,
  ) => {
    const version = activeLibraryVersion(entry);
    if (!piecesHydrated || !version) return false;
    if (originalXml !== undefined) {
      const { saveRawMusicXml } = await import('../utils/musicXmlCache');
      if (await saveRawMusicXml(version.score.id, originalXml, workspace) !== 'committed') return false;
    }
    const saved = await editLibrary(previous => {
      if (!replace) return [{ ...entry, revision: 1 }, ...previous];
      const current = previous.find(candidate => candidate.id === entry.id);
      if (!current || (current.revision ?? 0) !== (entry.revision ?? 0)) {
        throw new Error('The piece changed in another operation.');
      }
      const updated = {
        ...entry, revision: (current.revision ?? 0) + 1,
        lastOpenedAt: Math.max(entry.lastOpenedAt ?? 0, current.lastOpenedAt ?? 0) || undefined,
      };
      return previous.map(candidate => candidate.id === entry.id ? updated : candidate);
    });
    if (saved !== 'committed') {
      if (originalXml !== undefined) void deleteRawMusicXml(version.score.id, workspace);
      return false;
    }
    if (select) {
      const score = libraryScore(entry, version);
      if (score) selectPiece(score.id, applyScoreEdits(score));
    }
    return true;
  }, [editLibrary, piecesHydrated, selectPiece, workspace]);

  const updateLibraryMetadata = useCallback(async (id: string, metadata: ScoreLibraryMetadata) =>
    (await editLibrary(previous => previous.map(entry => entry.id === id ? { ...entry, ...metadata, revision: (entry.revision ?? 0) + 1 } : entry))) === 'committed',
  [editLibrary]);

  const deletePiece = useCallback((pieceId: string) => {
    const entry = libraryEntries.find(candidate => candidate.id === pieceId || candidate.activeVersionId === pieceId);
    if (!entry) return;
    const versionIds = entry.versions.map(version => version.score.id);
    const runCount = storedHistory.filter(run => versionIds.includes(run.pieceId)).length;
    if (!stage({ kind: 'score', id: entry.id, label: entry.title, runCount, versionIds })) return;
    if (versionIds.includes(selectedPieceId)) selectPiece(STARTER_TRAINING_PIECES[0].id);
  }, [libraryEntries, selectPiece, selectedPieceId, stage, storedHistory]);

  const discardPiece = useCallback((id: string, versionIds: string[], finished: () => void) => {
    const remove = new Set(versionIds);
    let remaining = 2;
    const afterCommit = () => {
      if (--remaining > 0) return;
      void Promise.all(versionIds.map(async (version) => {
        if (await deleteRawMusicXml(version, workspace) !== 'committed') throw new Error('Original MusicXML cleanup failed');
        if (isIosShell()) {
          const { removeOfflineFilesForScore } = await import('../platform/offlineStudioFiles');
          await removeOfflineFilesForScore(version);
        }
        positions.current.delete(version);
      })).then(() => {
        storePracticePositions(positions.current);
        finished();
      }).catch(() => onNotify('Unable to remove the offline source from storage. Reopening the studio will retry.'));
    };
    void editLibrary(previous => previous.filter(entry => entry.id !== id && !remove.has(entry.activeVersionId)), afterCommit);
    setHistory(previous => previous.filter(run => !remove.has(run.pieceId)), afterCommit);
  }, [editLibrary, onNotify, setHistory, workspace]);

  const stageAttachmentRemoval = useCallback((id: string, fileId: string) => {
    const entry = libraryEntries.find(candidate => candidate.id === id);
    const file = entry?.files.find(candidate => candidate.id === fileId);
    if (!entry || !file || activeLibraryVersion(entry)?.fileId === fileId) return false;
    return stage({ kind: 'attachment', id: fileId, entryId: id, label: file.name });
  }, [libraryEntries, stage]);

  const discardAttachment = useCallback((entryId: string, fileId: string, finished: () => void) => {
    let linkedVersions: string[] = [];
    void editLibrary(previous => previous.map(entry => {
      if (entry.id !== entryId || activeLibraryVersion(entry)?.fileId === fileId) return entry;
      linkedVersions = entry.versions.filter(version => version.fileId === fileId).map(version => version.score.id);
      const files = linkedVersions.length ? entry.files.map(file => file.id === fileId ? { ...file, bytes: null, removed: true } : file)
        : entry.files.filter(file => file.id !== fileId);
      const versions = entry.versions.map(version => version.fileId === fileId
        ? { ...version, score: { ...version.score, hasRawMusicXml: undefined } } : version);
      return { ...entry, files, versions, revision: (entry.revision ?? 0) + 1 };
    }), () => {
      void Promise.all(linkedVersions.map(id => deleteRawMusicXml(id, workspace))).then(results => {
        if (results.every(result => result === 'committed')) finished();
        else onNotify('The original file cleanup will retry when the studio reopens.');
      });
    });
  }, [editLibrary, onNotify, workspace]);

  const archiveScore = useCallback((pieceId: string, archived: boolean) => {
    const entry = libraryEntries.find(candidate => candidate.id === pieceId || candidate.activeVersionId === pieceId);
    if (!entry) return;
    const archivedAt = archived ? Date.now() : undefined;
    void editLibrary(previous => previous.map(candidate =>
      candidate.id === entry.id ? { ...candidate, archivedAt, revision: (candidate.revision ?? 0) + 1 } : candidate
    ), () => {
      if (archived && selectedPieceId === entry.activeVersionId) {
        selectPiece(userPieces.find(piece => piece.id !== entry.activeVersionId)?.id ?? STARTER_TRAINING_PIECES[0].id);
      }
    });
  }, [editLibrary, libraryEntries, selectPiece, selectedPieceId, userPieces]);

  const openLibraryScore = useCallback((pieceId: string, fromBeginning: boolean) => {
    selectPiece(pieceId);
    startPractice(fromBeginning ? 1 : undefined);
  }, [selectPiece, startPractice]);

  const stopBeforeScoreEdit = useCallback(() => {
    if (isPracticingRef.current) finalizeRun('interrupted');
    else stopListenPlayback();
    noteStatusesRef.current = {};
    setNoteStatuses({});
    liveErrorsRef.current = [];
    setLiveErrors([]);
    setLastStepOutcome(null);
  }, [finalizeRun, stopListenPlayback]);

  const editStoredVersion = useCallback((scoreId: string, updater: (score: TrainingPiece) => TrainingPiece) => {
    void editLibrary(previous => previous.map(entry => entry.versions.some(version => version.score.id === scoreId)
      ? { ...entry, revision: (entry.revision ?? 0) + 1, versions: entry.versions.map(version => version.score.id === scoreId
        ? { ...version, score: updater(version.score) } : version) }
      : entry));
  }, [editLibrary]);

  const applyEdit = useCallback((edit: ScoreEdit) => {
    const current = pieceRef.current;
    if (!piecesHydrated) return;
    if (edit.kind !== 'fingering') stopBeforeScoreEdit();
    if (userPieces.some(piece => piece.id === current.id)) {
      editStoredVersion(current.id, piece => appendScoreEdit(piece, edit));
    } else {
      const now = Date.now();
      const score = appendScoreEdit({
        ...current, id: `custom-${crypto.randomUUID()}`, title: `${current.title} (Edited)`,
        sourceType: 'musicxml', createdAt: now, lastOpenedAt: now,
      }, edit);
      const fileId = `source:${score.id}`;
      void saveLibraryEntry({
        ...metadataForScore(score),
        id: score.id,
        createdAt: now,
        lastOpenedAt: now,
        activeVersionId: score.id,
        files: [{ id: fileId, name: 'Original unavailable', format: 'musicxml', role: 'practice', bytes: null }],
        versions: [{ score, fileId }],
      }, undefined, false, true);
    }
  }, [editStoredVersion, piecesHydrated, saveLibraryEntry, stopBeforeScoreEdit, userPieces]);

  const updateNoteInActivePiece = useCallback((noteId: string, partial: NoteChanges) => {
    const note = pieceRef.current.notes.find((entry) => entry.id === noteId);
    if (!note) return;
    const changes = {
      ...partial,
      ...(partial.midi === undefined ? {} : { midi: clampMidi(partial.midi) }),
    };
    if (Object.entries(changes).every(([key, value]) => note[key as keyof NoteChanges] === value)) return;
    applyEdit({ kind: 'note', noteId, changes });
  }, [applyEdit]);

  const setNoteFingering = useCallback((noteId: string, finger: FingerNumber | null) => {
    const note = pieceRef.current.notes.find(entry => entry.id === noteId);
    if (note && (note.finger ?? null) !== finger) applyEdit({ kind: 'fingering', noteId, finger });
  }, [applyEdit]);

  const deleteNoteInActivePiece = useCallback((noteId: string) => {
    if (pieceRef.current.notes.some((note) => note.id === noteId)) applyEdit({ kind: 'delete', noteId });
  }, [applyEdit]);

  const updateActivePieceBpm = useCallback((bpm: number) => {
    const clamped = Math.max(36, Math.min(220, Math.round(bpm)));
    if (clamped !== pieceRef.current.bpm) applyEdit({ kind: 'tempo', bpm: clamped });
  }, [applyEdit]);

  const undoActiveScoreEdit = useCallback(() => {
    const current = pieceRef.current;
    if (!current.scoreEdits?.length) return;
    if (current.scoreEdits.at(-1)?.kind !== 'fingering') stopBeforeScoreEdit();
    editStoredVersion(current.id, piece => undoScoreEdit(piece));
  }, [editStoredVersion, stopBeforeScoreEdit]);

  const restoreActiveScore = useCallback(() => {
    const edits = pieceRef.current.scoreEdits;
    if (edits?.length && edits.at(-1)?.kind !== 'restore') applyEdit({ kind: 'restore' });
  }, [applyEdit]);

  const updatePracticeSettings = useCallback(
    (partial: Partial<PracticeSettings>) => {
      const maxM = Math.max(1, pieceRef.current.totalMeasures);
      const prevSettings = settingsRef.current;
      const next: PracticeSettings = { ...prevSettings, ...partial };
      next.loopStartMeasure = Math.max(1, Math.min(maxM, next.loopStartMeasure));
      next.loopEndMeasure = Math.max(next.loopStartMeasure, Math.min(maxM, next.loopEndMeasure));
      next.transposeSemitones = Math.max(-6, Math.min(6, Math.round(next.transposeSemitones || 0)));
      if (!next.sectionEnabled) {
        next.focusSectionOnly = false;
      }

      const scopeChanged =
        next.mode !== prevSettings.mode || next.handFilter !== prevSettings.handFilter ||
        next.sectionEnabled !== prevSettings.sectionEnabled ||
        next.loopStartMeasure !== prevSettings.loopStartMeasure ||
        next.loopEndMeasure !== prevSettings.loopEndMeasure || next.transposeSemitones !== prevSettings.transposeSemitones;
      if (scopeChanged && isPracticingRef.current) {
        finalizeRun('interrupted');
        noteStatusesRef.current = {};
        setNoteStatuses({});
        liveErrorsRef.current = [];
        setLiveErrors([]);
        setLastStepOutcome(null);
      }
      if (
        partial.tempoScale !== undefined && next.tempoScale !== prevSettings.tempoScale &&
        (isPlayingPieceRef.current || (isPracticingRef.current && prevSettings.mode === 'tempo'))
      ) {
        practiceClockRef.current?.setTempo(getMsPerScoreBeat(pieceRef.current, next.tempoScale), pausedAtRef.current ?? performance.now());
        onRetimingAccompaniment();
      }
      settingsRef.current = next;
      const scope = computePracticeScope(pieceRef.current, next);
      measureRangeRef.current = scope.range;
      practiceNotesRef.current = scope.practiceNotes;
      inactiveHandNotesRef.current = scope.inactiveHandNotes;
      stepsRef.current = scope.steps;
      setPracticeSettings(next);

      if (scopeChanged && !isPracticingRef.current && !isPlayingPieceRef.current) {
        const beat = rememberPosition(positions.current.get(pieceRef.current.id) ?? 0);
        const index = Math.max(0, scope.steps.findIndex((step) => step.startBeat >= beat - 0.05));
        activeStepIndexRef.current = index;
        setActiveStepIndex(index);
        setPlayheadBeat(beat);
      }

      // Silence muted hand immediately when switching hand filter during Play Piece
      if (isPlayingPieceRef.current && partial.handFilter !== undefined) {
        onStopScheduledNotes();
        noteStatusesRef.current = {};
        setNoteStatuses({});
      }

      // Cancel any pending Flow-Through settle timer if switching to Strict Wait
      if (partial.waitPolicy === 'strict') {
        clearFlowSettleTimer();
      }

    },
    [clearFlowSettleTimer, finalizeRun, onRetimingAccompaniment, onStopScheduledNotes, rememberPosition]
  );

  const applyGuidedPractice = useCallback((range: GuidedRange, speed: number, guideId: string, target: number) => {
    const pieceId = pieceRef.current.id;
    manualPractice.current ??= {
      pieceId, beat: positions.current.get(pieceId) ?? 0, settings: settingsRef.current, guideId, target,
    };
    updatePracticeSettings({
      mode: 'tempo',
      sectionEnabled: true,
      focusSectionOnly: false,
      loopEnabled: false,
      loopStartMeasure: range.start,
      loopEndMeasure: range.end,
      tempoScale: speed,
    });
  }, [updatePracticeSettings]);

  const exitGuidedPractice = useCallback(() => {
    const manual = manualPractice.current;
    if (!manual) return;
    if (isPracticingRef.current) stopPractice(true);
    if (isPlayingPieceRef.current) stopListenPlayback();
    manualPractice.current = null;
    updatePracticeSettings(manual.settings);
    if (pieceRef.current.id === manual.pieceId) setPlayheadBeat(rememberPosition(manual.beat));
  }, [rememberPosition, stopListenPlayback, stopPractice, updatePracticeSettings]);

  const loopProblemMeasures = useCallback(
    (startMeasure: number, endMeasure: number) => {
      const maxM = Math.max(1, pieceRef.current.totalMeasures);
      const start = Math.max(1, Math.min(maxM, startMeasure));
      const end = Math.max(start, Math.min(maxM, endMeasure));
      const nextSettings: PracticeSettings = {
        ...settingsRef.current,
        sectionEnabled: true,
        loopEnabled: true,
        loopStartMeasure: start,
        loopEndMeasure: end,
      };
      settingsRef.current = nextSettings;
      const scope = computePracticeScope(pieceRef.current, nextSettings);
      measureRangeRef.current = scope.range;
      practiceNotesRef.current = scope.practiceNotes;
      inactiveHandNotesRef.current = scope.inactiveHandNotes;
      stepsRef.current = scope.steps;
      setPracticeSettings(nextSettings);
      startPractice(start);
      onNotify(`Looping section M${start}–M${end}`);
    },
    [onNotify, startPractice]
  );

  const clearHistoryForActivePiece = useCallback(() => {
    const runIds = history.filter((run) => run.pieceId === activePiece.id).map((run) => run.id);
    if (runIds.length > 0) {
      stage({ kind: 'history', id: activePiece.id, label: activePiece.title, runIds, runCount: runIds.length });
    }
  }, [activePiece, history, stage]);

  const discardRuns = useCallback((ids: string[], finished: () => void) => {
    const removed = new Set(ids);
    setHistory((previous) => previous.filter((run) => !removed.has(run.id)), finished);
    setLastRunReport((report) => report && removed.has(report.id) ? null : report);
  }, [setHistory]);

  // Compute live keyboard guide highlights (shifted by active transposeSemitones)
  const pianoGuideState = useMemo<PianoGuideState>(() => {
    const expectedRh = new Set<number>();
    const expectedLh = new Set<number>();
    const matchedNotes = new Set<number>();
    const transpose = practiceSettings.transposeSemitones || 0;

    if (isPlayingPiece) {
      // Animate currently sounding RH & LH keys live during Play Piece (including Piano Out mode)
      for (const n of practiceNotes) {
        if (noteStatuses[n.id] === 'active') {
          const midi = clampMidi(n.midi + transpose);
          if (n.hand === 'rh') expectedRh.add(midi);
          else expectedLh.add(midi);
        }
      }
    } else if (practiceSettings.showKeyGuides && steps.length > 0) {
      if (practiceSettings.mode === 'wait') {
        const currentStep = steps[activeStepIndex] ?? steps[0];
        if (currentStep) {
          for (const n of currentStep.notes) {
            const midi = clampMidi(n.midi + transpose);
            if (noteStatuses[n.id] === 'hit') {
              matchedNotes.add(midi);
              continue;
            }
            if (n.hand === 'rh') expectedRh.add(midi);
            else expectedLh.add(midi);
          }
        }
      } else {
        // In Tempo Mode, highlight notes within the upcoming 1.25 beat lookahead
        for (const n of practiceNotes) {
          const st = noteStatuses[n.id];
          if (st && st !== 'pending' && st !== 'active') continue;
          const dist = n.startBeat - playheadBeat;
          if (dist >= -0.35 && dist <= 1.25) {
            const midi = clampMidi(n.midi + transpose);
            if (n.hand === 'rh') expectedRh.add(midi);
            else expectedLh.add(midi);
          }
        }
      }
    }

    return {
      expectedRh,
      expectedLh,
      matchedNotes,
      hitNotes: flashHitNotes,
      errorNotes: flashErrorNotes,
    };
  }, [
    activeStepIndex,
    flashErrorNotes,
    flashHitNotes,
    isPlayingPiece,
    noteStatuses,
    playheadBeat,
    practiceNotes,
    practiceSettings.mode,
    practiceSettings.showKeyGuides,
    practiceSettings.transposeSemitones,
    steps,
  ]);

  const pieceHistory = useMemo(
    () => history.filter((h) => h.pieceId === activePiece.id),
    [activePiece.id, history]
  );

  const activeStepNoteIds = useMemo<Set<string>>(() => {
    const ids = new Set<string>();
    if (!isPracticing || practiceSettings.mode !== 'wait' || isPlayingPiece) return ids;
    const step = steps[activeStepIndex];
    if (!step) return ids;
    for (const n of step.notes) {
      if (noteStatuses[n.id] !== 'hit') {
        ids.add(n.id);
      }
    }
    return ids;
  }, [activeStepIndex, isPlayingPiece, isPracticing, noteStatuses, practiceSettings.mode, steps]);

  const liveStepFeedback = useMemo<LiveStepFeedback | null>(() => {
    if (!isPracticing || practiceSettings.mode !== 'wait' || isPlayingPiece) return null;
    const step = steps[activeStepIndex];
    if (!step) return null;
    const transpose = practiceSettings.transposeSemitones || 0;
    const matchedNotes: LiveStepFeedback['matchedNotes'] = [];
    const remainingNotes: LiveStepFeedback['remainingNotes'] = [];

    for (const n of step.notes) {
      const item = { id: n.id, midi: clampMidi(n.midi + transpose), hand: n.hand };
      if (noteStatuses[n.id] === 'hit') {
        matchedNotes.push(item);
      } else {
        remainingNotes.push(item);
      }
    }

    return {
      measure: step.measure,
      beat: step.beat,
      stepIndex: activeStepIndex,
      totalSteps: steps.length,
      totalNotesInStep: step.notes.length,
      matchedNotes,
      remainingNotes,
      wrongMidiOnStep,
      lastOutcome: lastStepOutcome,
    };
  }, [
    activeStepIndex,
    isPlayingPiece,
    isPracticing,
    lastStepOutcome,
    noteStatuses,
    practiceSettings.mode,
    practiceSettings.transposeSemitones,
    steps,
    wrongMidiOnStep,
  ]);

  const currentWaitStep =
    isPracticing && practiceSettings.mode === 'wait' && !isPlayingPiece
      ? steps[activeStepIndex] ?? null
      : null;

  const activeMeasure = currentWaitStep
    ? Math.max(1, Math.min(activePiece.totalMeasures, currentWaitStep.measure))
    : measureAtBeat(activePiece, playheadBeat);

  return {
    pieceStorage,
    historyStorage,
    backupScores,
    libraryEntries,
    saveLibraryEntry,
    updateLibraryMetadata,
    stageAttachmentRemoval,
    discardAttachment,
    getPracticePositions: () => new Map(positions.current),
    restorePracticePositions: (added: ReadonlyMap<string, number>) => restorePracticePositions(positions.current, added),
    history,
    libraryScores: libraryScores.map(applyScoreEdits),
    archiveScore,
    openLibraryScore,
    getResumeBeat: (id: string) => positions.current.get(id) ?? 0,
    pieces,
    userPieces,
    activePiece,
    practiceSettings,
    isPracticing,
    isPlayingPiece,
    countInBeat,
    playheadBeat,
    activeMeasure,
    activeStepIndex,
    activeStepNoteIds,
    totalSteps: steps.length,
    noteStatuses,
    liveErrors,
    liveStepFeedback,
    lastRunReport: lastRunReport && !clearedRuns.has(lastRunReport.id) ? lastRunReport : null,
    pieceHistory,
    pianoGuideState,
    selectPiece,
    deletePiece,
    discardPiece,
    updatePracticeSettings,
    updateNoteInActivePiece,
    setNoteFingering,
    deleteNoteInActivePiece,
    undoActiveScoreEdit,
    restoreActiveScore,
    updateActivePieceBpm,
    startListenPlayback,
    stopListenPlayback,
    startPractice,
    stopPractice,
    isPaused,
    startMarkerBeat,
    togglePause,
    pauseTransport,
    interruptPractice,
    restartPractice,
    fromBeginning,
    jumpToMeasure,
    loopProblemMeasures,
    applyGuidedPractice,
    exitGuidedPractice,
    clearHistoryForActivePiece,
    discardRuns,
    handlePlayedNote,
  };
}
