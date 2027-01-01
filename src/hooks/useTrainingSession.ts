import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  HandFilter,
  LiveStepFeedback,
  NoteGradeStatus,
  PianoGuideState,
  PracticeRunRecord,
  PracticeSettings,
  ScoreNote,
  StepOutcomeSummary,
  TrainingError,
  TrainingPiece,
} from '../types/training';
import { STARTER_TRAINING_PIECES } from '../utils/starterPieces';
import { deleteRawMusicXml } from '../utils/musicXmlCache';
import { loadPersistedJson, savePersistedJson } from '../utils/studioStorage';

const STORAGE_PIECES_KEY = 'concert_midi_studio_training_pieces_v1';
const STORAGE_HISTORY_KEY = 'concert_midi_studio_training_history_v1';
const IDB_PIECES_KEY = 'training_pieces_v1';
const IDB_HISTORY_KEY = 'training_history_v1';

function clampMidi(midi: number): number {
  return Math.max(21, Math.min(108, Math.round(midi)));
}

const CHORD_GROUP_TOLERANCE_BEATS = 0.08;
const TEMPO_HIT_WINDOW_MS = 150;
const TEMPO_TIMING_WINDOW_MS = 340;

interface UseTrainingSessionOptions {
  onPlayAccompanimentNote: (midi: number, velocity: number, durationMs: number) => void;
  onPlayMetronomeClick?: (isAccent: boolean) => void;
  onStopScheduledNotes: () => void;
  onNotify: (msg: string) => void;
}

interface ChordStep {
  startBeat: number;
  measure: number;
  beat: number;
  notes: ScoreNote[];
}

function loadUserPieces(): TrainingPiece[] {
  try {
    const raw = localStorage.getItem(STORAGE_PIECES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as TrainingPiece[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadPracticeHistory(): PracticeRunRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as PracticeRunRecord[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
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

export function buildSteps(notes: ScoreNote[]): ChordStep[] {
  const sorted = notes.toSorted((a, b) => a.startBeat - b.startBeat || a.midi - b.midi);
  const steps: ChordStep[] = [];
  for (const n of sorted) {
    const last = steps[steps.length - 1];
    if (last && Math.abs(n.startBeat - last.startBeat) <= CHORD_GROUP_TOLERANCE_BEATS) {
      last.notes.push(n);
    } else {
      steps.push({
        startBeat: n.startBeat,
        measure: n.measure,
        beat: n.beat,
        notes: [n],
      });
    }
  }
  return steps;
}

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
  onPlayAccompanimentNote,
  onPlayMetronomeClick,
  onStopScheduledNotes,
  onNotify,
}: UseTrainingSessionOptions) {
  const [userPieces, setUserPieces] = useState<TrainingPiece[]>(loadUserPieces);
  const [history, setHistory] = useState<PracticeRunRecord[]>(loadPracticeHistory);
  const piecesHydratedRef = useRef(false);
  const historyHydratedRef = useRef(false);
  const onNotifyRef = useRef(onNotify);
  useEffect(() => {
    onNotifyRef.current = onNotify;
  }, [onNotify]);

  useEffect(() => {
    let cancelled = false;
    void loadPersistedJson<TrainingPiece[]>(IDB_PIECES_KEY, STORAGE_PIECES_KEY, []).then(
      ({ status, value: stored }) => {
        if (cancelled) return;
        piecesHydratedRef.current = status === 'committed' || status === 'missing';
        if (!piecesHydratedRef.current) onNotifyRef.current('Unable to load saved sheet library');
        if (Array.isArray(stored) && stored.length > 0) {
          setUserPieces(stored);
          setSelectedPieceId((curr) =>
            curr === STARTER_TRAINING_PIECES[0].id ? stored[0].id : curr
          );
        }
      }
    );
    void loadPersistedJson<PracticeRunRecord[]>(IDB_HISTORY_KEY, STORAGE_HISTORY_KEY, []).then(
      ({ status, value: stored }) => {
        if (cancelled) return;
        historyHydratedRef.current = status === 'committed' || status === 'missing';
        if (!historyHydratedRef.current) onNotifyRef.current('Unable to load saved practice history');
        if (Array.isArray(stored) && stored.length > 0) {
          setHistory(stored);
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const pieces = useMemo<TrainingPiece[]>(
    () => [...userPieces, ...STARTER_TRAINING_PIECES],
    [userPieces]
  );

  const [selectedPieceId, setSelectedPieceId] = useState<string>(
    () => userPieces[0]?.id ?? STARTER_TRAINING_PIECES[0].id
  );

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
  const [playheadBeat, setPlayheadBeat] = useState<number>(0);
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
  const tempoStartTimeRef = useRef<number>(0);
  const tempoStartBeatRef = useRef<number>(0);
  const countInEndTimeRef = useRef<number>(0);
  const lastClickedCountInRef = useRef<number>(-1);
  const lastClickedBeatRef = useRef<number>(-1);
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
    pieceRef.current = activePiece;
  }, [activePiece]);

  // Persist user pieces to IndexedDB
  useEffect(() => {
    if (!piecesHydratedRef.current) return;
    void savePersistedJson(IDB_PIECES_KEY, userPieces.slice(0, 24)).then((status) => {
      if (status !== 'committed') onNotifyRef.current('Unable to save sheet library — browser storage is full or blocked');
    });
  }, [userPieces]);

  // Persist practice history to IndexedDB
  useEffect(() => {
    if (!historyHydratedRef.current) return;
    void savePersistedJson(IDB_HISTORY_KEY, history.slice(0, 50)).then((status) => {
      if (status !== 'committed') onNotifyRef.current('Unable to save practice history — browser storage is full or blocked');
    });
  }, [history]);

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

  const stopListenPlayback = useCallback(() => {
    if (isPlayingPieceRef.current) {
      stopRaf();
      setIsPlayingPiece(false);
      isPlayingPieceRef.current = false;
      onStopScheduledNotes();
    }
  }, [onStopScheduledNotes, stopRaf]);

  const finalizeRun = useCallback((shouldSave: boolean) => {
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

    if (!shouldSave) return;

    const p = pieceRef.current;
    const s = settingsRef.current;
    const range = measureRangeRef.current;
    const expectedList = practiceNotesRef.current;
    const statuses = noteStatusesRef.current;
    const errs = liveErrorsRef.current;

    const gradedCount = expectedList.filter((n) => statuses[n.id] && statuses[n.id] !== 'pending' && statuses[n.id] !== 'active').length;
    if (gradedCount === 0 && errs.length === 0) return;

    const correctNotes = expectedList.filter((n) => statuses[n.id] === 'hit').length;
    const timingErrors = expectedList.filter(
      (n) => statuses[n.id] === 'early' || statuses[n.id] === 'late'
    ).length;
    const missedNotes = expectedList.filter((n) => statuses[n.id] === 'missed').length;
    const wrongNotes = errs.filter((e) => e.kind === 'wrong-note').length;

    const totalExpected = Math.max(1, expectedList.length);
    // Score weights exact hits at 100%, early/late timing hits at 70%, penalized gently by wrong-note presses
    const rawScore = (correctNotes + timingErrors * 0.7) / (totalExpected + wrongNotes * 0.5);
    const accuracyPct = Math.max(0, Math.min(100, Math.round(rawScore * 100)));

    const record: PracticeRunRecord = {
      id: `run-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      pieceId: p.id,
      pieceTitle: p.title,
      completedAt: Date.now(),
      mode: s.mode,
      handFilter: s.handFilter,
      tempoScale: s.tempoScale,
      measureStart: range.start,
      measureEnd: range.end,
      totalExpectedNotes: expectedList.length,
      correctNotes,
      wrongNotes,
      missedNotes,
      timingErrors,
      accuracyPct,
      errors: [...errs],
    };

    setLastRunReport(record);
    setHistory((prev) => [record, ...prev].slice(0, 50));
  }, [clearFlowSettleTimer, onStopScheduledNotes, stopRaf]);

  const startTempoLoop = useCallback(
    (startBeat: number, withCountIn: boolean) => {
      stopRaf();
      const p = pieceRef.current;
      const s = settingsRef.current;
      const range = measureRangeRef.current;
      const msPerBeat = getMsPerScoreBeat(p, s.tempoScale);
      const countInBeats = withCountIn ? p.timeSignatureBeats : 0;
      const now = performance.now();

      tempoStartBeatRef.current = startBeat;
      countInEndTimeRef.current = now + countInBeats * msPerBeat;
      tempoStartTimeRef.current = countInEndTimeRef.current;
      lastClickedCountInRef.current = -1;
      lastClickedBeatRef.current = -1;
      playedAccompIdsRef.current = new Set();

      const endBeat = range.end * p.timeSignatureBeats;

      const tick = (frameNow: number) => {
        if (!isPracticingRef.current || settingsRef.current.mode !== 'tempo') return;

        if (frameNow < countInEndTimeRef.current) {
          const remainingMs = countInEndTimeRef.current - frameNow;
          const remainingBeats = Math.ceil(remainingMs / msPerBeat);
          setCountInBeat(remainingBeats);
          if (remainingBeats !== lastClickedCountInRef.current) {
            lastClickedCountInRef.current = remainingBeats;
            if (settingsRef.current.metronomeEnabled) {
              onPlayMetronomeClick?.(remainingBeats === p.timeSignatureBeats);
            }
          }
          setPlayheadBeat(startBeat);
          rafRef.current = requestAnimationFrame(tick);
          return;
        }

        setCountInBeat(0);
        const elapsedMs = frameNow - tempoStartTimeRef.current;
        const currentBeat = tempoStartBeatRef.current + elapsedMs / msPerBeat;
        setPlayheadBeat(currentBeat);

        const wholeBeat = Math.floor(currentBeat);
        if (wholeBeat !== lastClickedBeatRef.current && wholeBeat < endBeat) {
          lastClickedBeatRef.current = wholeBeat;
          if (settingsRef.current.metronomeEnabled) {
            const beatInMeasure = wholeBeat % Math.max(1, p.timeSignatureBeats);
            onPlayMetronomeClick?.(beatInMeasure === 0);
          }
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
                Math.max(140, accomp.durationBeats * msPerBeat * 0.9)
              );
            }
          }
        }

        // Flag missed notes whose late timing window has passed
        let statusesChanged = false;
        const nextStatuses = { ...noteStatusesRef.current };
        const newErrors: TrainingError[] = [];

        for (const n of practiceNotesRef.current) {
          if (n.startBeat < tempoStartBeatRef.current - 0.05) continue;
          const curr = nextStatuses[n.id];
          if (curr && curr !== 'pending' && curr !== 'active') continue;

          const noteTargetMs =
            tempoStartTimeRef.current + (n.startBeat - tempoStartBeatRef.current) * msPerBeat;

          if (frameNow > noteTargetMs + TEMPO_TIMING_WINDOW_MS) {
            nextStatuses[n.id] = 'missed';
            statusesChanged = true;
            newErrors.push({
              id: `err-miss-${n.id}-${Date.now()}`,
              kind: 'missed-note',
              measure: n.measure,
              beat: n.beat,
              expectedMidi: [clampMidi(n.midi + (settingsRef.current.transposeSemitones || 0))],
              hand: n.hand,
              timestampMs: Date.now(),
            });
          } else if (
            frameNow >= noteTargetMs - TEMPO_HIT_WINDOW_MS &&
            curr !== 'active'
          ) {
            nextStatuses[n.id] = 'active';
            statusesChanged = true;
          }
        }

        if (statusesChanged) {
          noteStatusesRef.current = nextStatuses;
          setNoteStatuses(nextStatuses);
        }
        if (newErrors.length > 0) {
          liveErrorsRef.current = [...liveErrorsRef.current, ...newErrors];
          setLiveErrors(liveErrorsRef.current);
        }

        // Check end of measure range
        if (currentBeat >= endBeat + 0.5) {
          if (settingsRef.current.loopEnabled) {
            // Reset statuses cleanly for next loop pass
            const freshStatuses: Record<string, NoteGradeStatus> = {};
            noteStatusesRef.current = freshStatuses;
            setNoteStatuses(freshStatuses);
            const loopBeat = (range.start - 1) * p.timeSignatureBeats;
            startTempoLoop(loopBeat, false);
            return;
          } else {
            finalizeRun(true);
            onNotify('Practice run complete — review your error breakdown below');
            return;
          }
        }

        rafRef.current = requestAnimationFrame(tick);
      };

      rafRef.current = requestAnimationFrame(tick);
    },
    [finalizeRun, onNotify, onPlayAccompanimentNote, onPlayMetronomeClick, stopRaf]
  );

  const runListenLoop = useCallback(
    (startBeat: number) => {
      stopRaf();
      tempoStartBeatRef.current = startBeat;
      playedListenIdsRef.current = new Set();

      let currentBeat = startBeat;
      let lastFrameNow = performance.now();

      const tick = (frameNow: number) => {
        if (!isPlayingPieceRef.current) return;

        const p = pieceRef.current;
        const s = settingsRef.current;
        const range = measureRangeRef.current;
        const msPerBeat = getMsPerScoreBeat(p, s.tempoScale);

        const deltaMs = Math.max(0, Math.min(120, frameNow - lastFrameNow));
        lastFrameNow = frameNow;
        currentBeat += deltaMs / msPerBeat;

        const sectionStartBeat = (range.start - 1) * p.timeSignatureBeats;
        const endBeat = range.end * p.timeSignatureBeats;

        // If user narrowed the section while playing and playhead is before the new start, jump in cleanly
        if (currentBeat < sectionStartBeat - 0.05) {
          currentBeat = sectionStartBeat;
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
            const durMs = Math.max(120, n.durationBeats * msPerBeat * 0.92);
            onPlayAccompanimentNote(clampMidi(n.midi + transpose), velocity, durMs);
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

      rafRef.current = requestAnimationFrame(tick);
    },
    [onPlayAccompanimentNote, onStopScheduledNotes, stopRaf]
  );

  const startListenPlayback = useCallback(
    (fromMeasure?: number) => {
      stopRaf();
      onStopScheduledNotes();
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

      const range = scope.range;
      const startM = fromMeasure
        ? Math.max(range.start, Math.min(range.end, fromMeasure))
        : range.start;
      const startBeat = (startM - 1) * p.timeSignatureBeats;

      if (scope.practiceNotes.length === 0) {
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
    [onNotify, onStopScheduledNotes, runListenLoop, stopRaf]
  );

  const startPractice = useCallback(
    (fromMeasure?: number) => {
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
      const startM = fromMeasure
        ? Math.max(range.start, Math.min(range.end, fromMeasure))
        : range.start;
      const startBeat = (startM - 1) * p.timeSignatureBeats;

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

      const foundIdx = scope.steps.findIndex(
        (st) => st.measure >= startM && st.startBeat >= startBeat - 0.05
      );
      const initialStepIdx = foundIdx >= 0 ? foundIdx : 0;
      activeStepIndexRef.current = initialStepIdx;
      setActiveStepIndex(initialStepIdx);

      setIsPracticing(true);
      isPracticingRef.current = true;

      if (s.mode === 'wait') {
        const firstStep = scope.steps[initialStepIdx];
        setPlayheadBeat(firstStep ? firstStep.startBeat : startBeat);
        setCountInBeat(0);
      } else {
        setPlayheadBeat(startBeat);
        startTempoLoop(startBeat, true);
      }
    },
    [clearFlowSettleTimer, onNotify, onStopScheduledNotes, startTempoLoop, stopRaf]
  );

  const stopPractice = useCallback(
    (saveReport = true) => {
      finalizeRun(saveReport);
    },
    [finalizeRun]
  );

  const resetPractice = useCallback(() => {
    stopRaf();
    clearFlowSettleTimer();
    onStopScheduledNotes();
    setIsPracticing(false);
    isPracticingRef.current = false;
    setIsPlayingPiece(false);
    isPlayingPieceRef.current = false;
    setCountInBeat(0);
    noteStatusesRef.current = {};
    setNoteStatuses({});
    liveErrorsRef.current = [];
    setLiveErrors([]);
    wrongMidiOnStepRef.current = [];
    setWrongMidiOnStep([]);
    setLastStepOutcome(null);
    matchedInStepRef.current = new Set();
    recentlyHitMidiInStepRef.current = new Map();
    lastAcceptedPitchAtRef.current = new Map();
    activeStepIndexRef.current = 0;
    setActiveStepIndex(0);
    const startBeat = (measureRangeRef.current.start - 1) * pieceRef.current.timeSignatureBeats;
    setPlayheadBeat(startBeat);
  }, [clearFlowSettleTimer, onStopScheduledNotes, stopRaf]);

  const jumpToMeasure = useCallback(
    (measure: number) => {
      const clamped = Math.max(1, Math.min(pieceRef.current.totalMeasures, measure));
      if (isPracticingRef.current) {
        startPractice(clamped);
      } else if (isPlayingPieceRef.current) {
        startListenPlayback(clamped);
      } else {
        const targetBeat = (clamped - 1) * pieceRef.current.timeSignatureBeats;
        setPlayheadBeat(targetBeat);
        const idx = stepsRef.current.findIndex((st) => st.measure >= clamped);
        if (idx >= 0) {
          activeStepIndexRef.current = idx;
          setActiveStepIndex(idx);
        }
      }
    },
    [startListenPlayback, startPractice]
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
          noteStatusesRef.current = {};
          setNoteStatuses({});
          setPlayheadBeat(stepList[0]?.startBeat ?? 0);
        } else {
          finalizeRun(true);
          onNotify('Practice run complete — review your error breakdown below');
        }
      } else {
        activeStepIndexRef.current = nextIdx;
        setActiveStepIndex(nextIdx);
        setPlayheadBeat(stepList[nextIdx].startBeat);
      }
    },
    [clearFlowSettleTimer, finalizeRun, onNotify, onPlayAccompanimentNote]
  );

  // Settles a beat in Flow-Through mode: keeps matched notes green ('hit'), marks unhit notes red ('missed'), and advances cleanly
  const settleFlowStep = useCallback(
    (expectedIdx: number) => {
      clearFlowSettleTimer();
      if (!isPracticingRef.current || settingsRef.current.mode !== 'wait') return;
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
    (midi: number) => {
      if (!isPracticingRef.current) return;
      const s = settingsRef.current;
      const p = pieceRef.current;

      // === WAIT MODE (Strict Wait & Flow-Through) ===
      if (s.mode === 'wait') {
        const nowMs = performance.now();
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

          // Match all unhit expected notes in the current chord step that share this pitch (handles RH+LH unisons cleanly)
          const matchingNotes = step.notes.filter(
            (n) => clampMidi(n.midi + transpose) === midi && !matchedInStepRef.current.has(n.id)
          );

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
      const now = performance.now();
      if (now < countInEndTimeRef.current - TEMPO_TIMING_WINDOW_MS) {
        // Still in count-in before beat 1
        return;
      }

      const msPerBeat = getMsPerScoreBeat(p, s.tempoScale);

      const transpose = s.transposeSemitones || 0;
      let bestNote: ScoreNote | null = null;
      let bestDeltaMs = Infinity;

      for (const n of practiceNotesRef.current) {
        if (clampMidi(n.midi + transpose) !== midi) continue;
        const currStatus = noteStatusesRef.current[n.id];
        if (currStatus && currStatus !== 'pending' && currStatus !== 'active') continue;

        const targetMs =
          tempoStartTimeRef.current + (n.startBeat - tempoStartBeatRef.current) * msPerBeat;
        const deltaMs = now - targetMs;

        if (
          Math.abs(deltaMs) <= TEMPO_TIMING_WINDOW_MS &&
          Math.abs(deltaMs) < Math.abs(bestDeltaMs)
        ) {
          bestNote = n;
          bestDeltaMs = deltaMs;
        }
      }

      if (bestNote) {
        const absDelta = Math.abs(bestDeltaMs);
        let nextStatus: NoteGradeStatus = 'hit';

        if (absDelta > TEMPO_HIT_WINDOW_MS) {
          nextStatus = bestDeltaMs < 0 ? 'early' : 'late';
          const timingErr: TrainingError = {
            id: `err-time-${bestNote.id}-${Date.now()}`,
            kind: nextStatus,
            measure: bestNote.measure,
            beat: bestNote.beat,
            expectedMidi: [clampMidi(bestNote.midi + transpose)],
            playedMidi: midi,
            timingDeltaMs: Math.round(bestDeltaMs),
            hand: bestNote.hand,
            timestampMs: Date.now(),
          };
          liveErrorsRef.current = [...liveErrorsRef.current, timingErr];
          setLiveErrors(liveErrorsRef.current);
        }

        noteStatusesRef.current = {
          ...noteStatusesRef.current,
          [bestNote.id]: nextStatus,
        };
        setNoteStatuses(noteStatusesRef.current);
        flashKey('hit', midi);
      } else {
        // Unmatched pitch in Tempo Mode -> wrong-note error
        flashKey('error', midi);
        const currentBeat = Math.max(
          0,
          tempoStartBeatRef.current + (now - tempoStartTimeRef.current) / msPerBeat
        );
        const approxMeasure = Math.max(
          1,
          Math.min(p.totalMeasures, Math.floor(currentBeat / p.timeSignatureBeats) + 1)
        );
        const approxBeat = Math.round(((currentBeat % p.timeSignatureBeats) + 1) * 4) / 4;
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
    (pieceId: string) => {
      stopRaf();
      clearFlowSettleTimer();
      onStopScheduledNotes();
      setIsPracticing(false);
      isPracticingRef.current = false;
      setIsPlayingPiece(false);
      isPlayingPieceRef.current = false;
      setCountInBeat(0);
      setSelectedPieceId(pieceId);
      const found = pieces.find((p) => p.id === pieceId);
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
    [clearFlowSettleTimer, onStopScheduledNotes, pieces, stopRaf]
  );

  const addPiece = useCallback(
    (piece: TrainingPiece) => {
      setUserPieces((prev) => [piece, ...prev.filter((p) => p.id !== piece.id)].slice(0, 24));
      setSelectedPieceId(piece.id);
      stopRaf();
      clearFlowSettleTimer();
      onStopScheduledNotes();
      setIsPracticing(false);
      isPracticingRef.current = false;
      setIsPlayingPiece(false);
      isPlayingPieceRef.current = false;
      setCountInBeat(0);
      const nextSettings: PracticeSettings = {
        ...settingsRef.current,
        transposeSemitones: 0,
        sectionEnabled: false,
        focusSectionOnly: false,
        loopEnabled: false,
        loopStartMeasure: 1,
        loopEndMeasure: piece.totalMeasures,
      };
      pieceRef.current = piece;
      settingsRef.current = nextSettings;
      const scope = computePracticeScope(piece, nextSettings);
      measureRangeRef.current = scope.range;
      practiceNotesRef.current = scope.practiceNotes;
      inactiveHandNotesRef.current = scope.inactiveHandNotes;
      stepsRef.current = scope.steps;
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
    [clearFlowSettleTimer, onStopScheduledNotes, stopRaf]
  );

  const deletePiece = useCallback(
    (pieceId: string) => {
      void deleteRawMusicXml(pieceId);
      setUserPieces((prev) => prev.filter((p) => p.id !== pieceId));
      setHistory((prev) => prev.filter((h) => h.pieceId !== pieceId));
      if (selectedPieceId === pieceId) {
        selectPiece(STARTER_TRAINING_PIECES[0].id);
      }
      onNotify('Removed sheet from library');
    },
    [onNotify, selectPiece, selectedPieceId]
  );

  // Quick-Fix inline editing (automatically clones a starter piece into userPieces if edited)
  const mutateActivePiece = useCallback(
    (updater: (piece: TrainingPiece) => TrainingPiece) => {
      const current = pieceRef.current;
      const isUserPiece = userPieces.some((p) => p.id === current.id);
      if (isUserPiece) {
        setUserPieces((prev) => prev.map((p) => (p.id === current.id ? updater(p) : p)));
      } else {
        const cloned = updater({
          ...current,
          id: `custom-${Date.now()}`,
          title: `${current.title} (Edited)`,
          sourceType: 'musicxml',
          hasRawMusicXml: false,
          createdAt: Date.now(),
        });
        setUserPieces((prev) => [cloned, ...prev]);
        setSelectedPieceId(cloned.id);
      }
    },
    [userPieces]
  );

  const updateNoteInActivePiece = useCallback(
    (noteId: string, partial: Partial<Pick<ScoreNote, 'midi' | 'hand' | 'durationBeats'>>) => {
      mutateActivePiece((p) => {
        if (p.hasRawMusicXml) {
          void deleteRawMusicXml(p.id);
        }
        return {
          ...p,
          hasRawMusicXml: false,
          notes: p.notes
            .map((n) =>
              n.id === noteId
                ? {
                    ...n,
                    ...partial,
                    midi:
                      partial.midi !== undefined
                        ? Math.max(21, Math.min(108, partial.midi))
                        : n.midi,
                  }
                : n
            )
            .sort((a, b) => a.startBeat - b.startBeat || a.midi - b.midi),
        };
      });
    },
    [mutateActivePiece]
  );

  const deleteNoteInActivePiece = useCallback(
    (noteId: string) => {
      mutateActivePiece((p) => {
        if (p.hasRawMusicXml) {
          void deleteRawMusicXml(p.id);
        }
        return {
          ...p,
          hasRawMusicXml: false,
          notes: p.notes.filter((n) => n.id !== noteId),
        };
      });
    },
    [mutateActivePiece]
  );

  const updateActivePieceBpm = useCallback(
    (bpm: number) => {
      const clamped = Math.max(36, Math.min(220, Math.round(bpm)));
      mutateActivePiece((p) => ({ ...p, bpm: clamped }));
    },
    [mutateActivePiece]
  );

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

      settingsRef.current = next;
      const scope = computePracticeScope(pieceRef.current, next);
      measureRangeRef.current = scope.range;
      practiceNotesRef.current = scope.practiceNotes;
      inactiveHandNotesRef.current = scope.inactiveHandNotes;
      stepsRef.current = scope.steps;
      setPracticeSettings(next);

      // Update playhead & step index cleanly when section or hand changes while idle
      if (
        !isPracticingRef.current &&
        !isPlayingPieceRef.current &&
        (partial.sectionEnabled !== undefined ||
          partial.loopStartMeasure !== undefined ||
          partial.loopEndMeasure !== undefined ||
          partial.handFilter !== undefined)
      ) {
        const targetMeasure = next.sectionEnabled ? next.loopStartMeasure : 1;
        const targetBeat = (targetMeasure - 1) * pieceRef.current.timeSignatureBeats;
        activeStepIndexRef.current = 0;
        setActiveStepIndex(0);
        setPlayheadBeat(targetBeat);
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

      // Reset active practice cleanly if mode or hand filter changes mid-run
      if (isPracticingRef.current && (partial.mode !== undefined || partial.handFilter !== undefined)) {
        stopRaf();
        clearFlowSettleTimer();
        onStopScheduledNotes();
        setIsPracticing(false);
        isPracticingRef.current = false;
        setCountInBeat(0);
        wrongMidiOnStepRef.current = [];
        setWrongMidiOnStep([]);
        matchedInStepRef.current = new Set();
        recentlyHitMidiInStepRef.current = new Map();
        lastAcceptedPitchAtRef.current = new Map();
        activeStepIndexRef.current = 0;
        setActiveStepIndex(0);
      }
    },
    [clearFlowSettleTimer, onStopScheduledNotes, stopRaf]
  );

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
    setHistory((prev) => prev.filter((h) => h.pieceId !== activePiece.id));
    setLastRunReport(null);
    onNotify('Cleared practice history for this piece');
  }, [activePiece.id, onNotify]);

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
    : Math.max(
        1,
        Math.min(
          activePiece.totalMeasures,
          Math.floor(playheadBeat / Math.max(1, activePiece.timeSignatureBeats)) + 1
        )
      );

  return {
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
    lastRunReport,
    pieceHistory,
    pianoGuideState,
    selectPiece,
    addPiece,
    deletePiece,
    updatePracticeSettings,
    updateNoteInActivePiece,
    deleteNoteInActivePiece,
    updateActivePieceBpm,
    startListenPlayback,
    stopListenPlayback,
    startPractice,
    stopPractice,
    resetPractice,
    jumpToMeasure,
    loopProblemMeasures,
    clearHistoryForActivePiece,
    handlePlayedNote,
  };
}
