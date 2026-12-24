import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Maximize2,
  Minimize2,
  Play,
  Repeat,
  RotateCcw,
  Square,
  Trash2,
  Volume2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type { ThemeMode } from '../types/midi';
import type {
  HandFilter,
  NoteGradeStatus,
  ScoreNote,
  TrainingPiece,
} from '../types/training';
import { midiToNoteName } from '../utils/midiProtocol';

interface GrandStaffViewProps {
  piece: TrainingPiece;
  theme: ThemeMode;
  handFilter: HandFilter;
  playheadBeat: number;
  activeMeasure: number;
  isPracticing: boolean;
  isPracticingActive: boolean;
  isPlayingPiece: boolean;
  continuousFollow: boolean;
  playPieceLabel: string;
  countInBeat: number;
  liveErrorCount: number;
  tempoScale: number;
  sectionEnabled: boolean;
  loopEnabled: boolean;
  loopStartMeasure: number;
  loopEndMeasure: number;
  pickingSectionStep: 'start' | 'end' | null;
  noteStatuses: Record<string, NoteGradeStatus>;
  activeExpectedIds: Set<string>;
  onJumpToMeasure: (measure: number) => void;
  onPickSectionMeasure: (measure: number) => void;
  onTogglePractice: () => void;
  onToggleListenPlayback: () => void;
  onResetPractice: () => void;
  onChangeHandFilter: (hand: HandFilter) => void;
  onToggleLoop: () => void;
  onChangeTempoScale: (scale: number) => void;
  onUpdateNote: (
    noteId: string,
    partial: Partial<Pick<ScoreNote, 'midi' | 'hand' | 'durationBeats'>>
  ) => void;
  onDeleteNote: (noteId: string) => void;
  onAuditionNote: (midi: number) => void;
}

// Diatonic step lookup from pitch class (0..11) for sharp keys vs flat keys
// C=0, D=1, E=2, F=3, G=4, A=5, B=6
const SHARP_PITCH_MAP: Array<{ step: number; acc: 'sharp' | null }> = [
  { step: 0, acc: null },
  { step: 0, acc: 'sharp' },
  { step: 1, acc: null },
  { step: 1, acc: 'sharp' },
  { step: 2, acc: null },
  { step: 3, acc: null },
  { step: 3, acc: 'sharp' },
  { step: 4, acc: null },
  { step: 4, acc: 'sharp' },
  { step: 5, acc: null },
  { step: 5, acc: 'sharp' },
  { step: 6, acc: null },
];

const FLAT_PITCH_MAP: Array<{ step: number; acc: 'flat' | null }> = [
  { step: 0, acc: null },
  { step: 1, acc: 'flat' },
  { step: 1, acc: null },
  { step: 2, acc: 'flat' },
  { step: 2, acc: null },
  { step: 3, acc: null },
  { step: 4, acc: 'flat' },
  { step: 4, acc: null },
  { step: 5, acc: 'flat' },
  { step: 5, acc: null },
  { step: 6, acc: 'flat' },
  { step: 6, acc: null },
];

// Order of diatonic steps affected by key signature fifths
const SHARP_ORDER_STEPS = [3, 0, 4, 1, 5, 2, 6]; // F C G D A E B
const FLAT_ORDER_STEPS = [6, 2, 5, 1, 4, 0, 3]; // B E A D G C F

// Treble & bass key signature vertical positions (diatonic step relative to C0)
const TREBLE_SHARP_DIATONIC = [38, 35, 39, 36, 33, 37, 34]; // F5 C5 G5 D5 A4 E5 B4
const TREBLE_FLAT_DIATONIC = [34, 37, 33, 36, 32, 35, 31]; // B4 E5 A4 D5 G4 C5 F4
const BASS_SHARP_DIATONIC = [24, 21, 25, 22, 19, 23, 20]; // F3 C3 G3 D3 A2 E3 B2
const BASS_FLAT_DIATONIC = [20, 23, 19, 22, 18, 21, 17]; // B2 E3 A2 D3 G2 C3 F2

const LINE_SPACING = 10; // px between staff lines
const HALF_STEP_Y = LINE_SPACING / 2; // 5px per diatonic step
const TREBLE_TOP_Y = 46; // F5 (diatonic 38)
const TREBLE_BOTTOM_Y = TREBLE_TOP_Y + LINE_SPACING * 4; // E4 (diatonic 30) = 86
const BASS_TOP_Y = 148; // A3 (diatonic 26)
const BASS_BOTTOM_Y = BASS_TOP_Y + LINE_SPACING * 4; // G2 (diatonic 18) = 188
const SVG_HEIGHT = 236;

function midiToDiatonic(
  midi: number,
  keyFifths: number
): { diatonic: number; displayedAccidental: '♯' | '♭' | '♮' | null } {
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  const useFlats = keyFifths < 0;
  const mapped = useFlats ? FLAT_PITCH_MAP[pc] : SHARP_PITCH_MAP[pc];
  const diatonic = octave * 7 + mapped.step;

  const keySharps = new Set(
    keyFifths > 0 ? SHARP_ORDER_STEPS.slice(0, Math.min(7, keyFifths)) : []
  );
  const keyFlats = new Set(
    keyFifths < 0 ? FLAT_ORDER_STEPS.slice(0, Math.min(7, Math.abs(keyFifths))) : []
  );

  let displayedAccidental: '♯' | '♭' | '♮' | null = null;
  if (mapped.acc === 'sharp' && !keySharps.has(mapped.step)) {
    displayedAccidental = '♯';
  } else if (mapped.acc === 'flat' && !keyFlats.has(mapped.step)) {
    displayedAccidental = '♭';
  } else if (mapped.acc === null && (keySharps.has(mapped.step) || keyFlats.has(mapped.step))) {
    displayedAccidental = '♮';
  }

  return { diatonic, displayedAccidental };
}

function diatonicToY(diatonic: number, hand: 'rh' | 'lh'): number {
  if (hand === 'rh') {
    // E4 (diatonic 30) sits on TREBLE_BOTTOM_Y
    return TREBLE_BOTTOM_Y - (diatonic - 30) * HALF_STEP_Y;
  }
  // G2 (diatonic 18) sits on BASS_BOTTOM_Y
  return BASS_BOTTOM_Y - (diatonic - 18) * HALF_STEP_Y;
}

function getLedgerLinesY(diatonic: number, hand: 'rh' | 'lh'): number[] {
  const ys: number[] = [];
  if (hand === 'rh') {
    // Staff covers 30 (E4) to 38 (F5)
    for (let d = 28; d >= diatonic; d -= 2) ys.push(diatonicToY(d, 'rh'));
    for (let d = 40; d <= diatonic; d += 2) ys.push(diatonicToY(d, 'rh'));
  } else {
    // Staff covers 18 (G2) to 26 (A3)
    for (let d = 16; d >= diatonic; d -= 2) ys.push(diatonicToY(d, 'lh'));
    for (let d = 28; d <= diatonic; d += 2) ys.push(diatonicToY(d, 'lh'));
  }
  return ys;
}

export function GrandStaffView({
  piece,
  theme,
  handFilter,
  playheadBeat,
  activeMeasure,
  isPracticing,
  isPracticingActive,
  isPlayingPiece,
  continuousFollow,
  playPieceLabel,
  countInBeat,
  liveErrorCount,
  tempoScale,
  sectionEnabled,
  loopEnabled,
  loopStartMeasure,
  loopEndMeasure,
  pickingSectionStep,
  noteStatuses,
  activeExpectedIds,
  onJumpToMeasure,
  onPickSectionMeasure,
  onTogglePractice,
  onToggleListenPlayback,
  onResetPractice,
  onChangeHandFilter,
  onToggleLoop,
  onChangeTempoScale,
  onUpdateNote,
  onDeleteNote,
  onAuditionNote,
}: GrandStaffViewProps) {
  const containerRef = useRef<HTMLElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const nativeFsActiveRef = useRef(false);
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [isFullScreen, setIsFullScreen] = useState(false);
  const [fullScreenZoom, setFullScreenZoom] = useState<number>(1.45);

  const exitFullScreen = useCallback(() => {
    setIsFullScreen(false);
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {
        // Ignore exit errors in restricted iframes
      });
    }
  }, []);

  const enterFullScreen = useCallback(() => {
    setIsFullScreen(true);
    const el = containerRef.current;
    if (el && typeof el.requestFullscreen === 'function') {
      el.requestFullscreen()
        .then(() => {
          nativeFsActiveRef.current = true;
        })
        .catch(() => {
          // Fallback gracefully to fixed full-viewport music stand overlay (iOS / iframe)
          nativeFsActiveRef.current = false;
        });
    }
  }, []);

  // Sync native browser fullscreen exit (e.g. Esc or system gesture)
  useEffect(() => {
    const handleFsChange = () => {
      const isNativeFs = Boolean(document.fullscreenElement);
      if (nativeFsActiveRef.current && !isNativeFs) {
        nativeFsActiveRef.current = false;
        setIsFullScreen(false);
      }
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  // Escape key & body scroll lock while full-screen music stand is open
  useEffect(() => {
    if (!isFullScreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        exitFullScreen();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [exitFullScreen, isFullScreen]);

  const selectedNote = useMemo(
    () => piece.notes.find((n) => n.id === selectedNoteId) ?? null,
    [piece.notes, selectedNoteId]
  );

  // Horizontal spacing calibrated for legible reading on mobile, tablet, and desktop
  const keySigWidth = Math.abs(piece.keySignatureFifths) * 9;
  const headerWidth = 86 + keySigWidth;
  const beatWidth = 56;
  const measureWidth = Math.max(150, piece.timeSignatureBeats * beatWidth);
  const totalWidth = headerWidth + piece.totalMeasures * measureWidth + 32;

  const staffScale = isFullScreen ? fullScreenZoom : 1;
  const renderedWidth = Math.round(totalWidth * staffScale);
  const renderedHeight = Math.round(SVG_HEIGHT * staffScale);

  const beatToX = (globalBeat: number): number => {
    const measureIdx = Math.floor(globalBeat / piece.timeSignatureBeats);
    const beatInMeasure = globalBeat - measureIdx * piece.timeSignatureBeats;
    return (
      headerWidth +
      measureIdx * measureWidth +
      22 +
      (beatInMeasure / piece.timeSignatureBeats) * (measureWidth - 30)
    );
  };

  const playheadX = beatToX(Math.max(0, playheadBeat));
  const scaledPlayheadX = playheadX * staffScale;

  // Live-following auto-scroll: continuous 60fps glide during Play Piece / Tempo Mode, smooth step in Wait Mode
  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    const viewW = container.clientWidth;
    const currentLeft = container.scrollLeft;
    const leadRatio = isFullScreen ? 0.28 : 0.32;
    const targetLeft = Math.max(0, scaledPlayheadX - viewW * leadRatio);

    if (continuousFollow) {
      // Smooth 60fps teleprompter-style tracking once playhead passes the lead point
      if (scaledPlayheadX > viewW * leadRatio || currentLeft > 0) {
        container.scrollLeft = targetLeft;
      }
      return;
    }

    if (scaledPlayheadX < currentLeft + 48 || scaledPlayheadX > currentLeft + viewW * 0.72) {
      container.scrollTo({
        left: targetLeft,
        behavior: isPracticing ? 'smooth' : 'auto',
      });
    }
  }, [continuousFollow, isFullScreen, isPracticing, scaledPlayheadX]);

  // Re-center playhead immediately when entering full screen or changing zoom
  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    const viewW = container.clientWidth;
    const leadRatio = isFullScreen ? 0.28 : 0.32;
    container.scrollLeft = Math.max(0, scaledPlayheadX - viewW * leadRatio);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFullScreen, fullScreenZoom]);

  // Dual-theme palette tokens for crisp music-stand contrast
  const isDark = theme === 'dark';
  const staffLineColor = isDark ? '#334155' : '#94a3b8';
  const barlineColor = isDark ? '#475569' : '#64748b';
  const clefColor = isDark ? '#cbd5e1' : '#1e293b';
  const measureLabelColor = isDark ? '#94a3b8' : '#64748b';
  const defaultNoteColor = isDark ? '#e2e8f0' : '#0f172a';
  const inactiveNoteColor = isDark ? '#475569' : '#94a3b8';

  const getNoteVisual = (note: ScoreNote) => {
    const isPracticeHand = handFilter === 'both' || note.hand === handFilter;
    const isInSection =
      !sectionEnabled ||
      (note.measure >= loopStartMeasure && note.measure <= loopEndMeasure);
    const status = noteStatuses[note.id];
    const isTarget = activeExpectedIds.has(note.id);

    if (!isPracticeHand || !isInSection) {
      return {
        color: inactiveNoteColor,
        opacity: !isPracticeHand && !isInSection ? 0.2 : 0.32,
        badge: null as string | null,
        halo: false,
      };
    }

    if (status === 'hit') {
      return {
        color: isDark ? '#34d399' : '#059669',
        opacity: 1,
        badge: '✓',
        halo: false,
      };
    }
    if (status === 'missed') {
      return {
        color: isDark ? '#fb7185' : '#dc2626',
        opacity: 0.95,
        badge: '−',
        halo: false,
      };
    }
    if (status === 'early') {
      return {
        color: isDark ? '#fbbf24' : '#d97706',
        opacity: 1,
        badge: '◂',
        halo: false,
      };
    }
    if (status === 'late') {
      return {
        color: isDark ? '#fbbf24' : '#d97706',
        opacity: 1,
        badge: '▸',
        halo: false,
      };
    }
    if (isTarget || status === 'active') {
      return {
        color:
          note.hand === 'rh'
            ? isDark
              ? '#38bdf8'
              : '#0284c7'
            : isDark
              ? '#a78bfa'
              : '#7c3aed',
        opacity: 1,
        badge: null,
        halo: true,
      };
    }

    return {
      color: defaultNoteColor,
      opacity: 1,
      badge: null,
      halo: false,
    };
  };

  const effectiveBpm = Math.round(piece.bpm * tempoScale);

  return (
    <section
      ref={containerRef}
      aria-label="Live interactive grand staff sheet music"
      className={
        isFullScreen
          ? 'fixed inset-0 z-50 flex flex-col bg-[#fcfdff] dark:bg-[#0b0e15]'
          : 'rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs sm:p-4 dark:border-[#232b3d] dark:bg-[#11151e] dark:shadow-none'
      }
    >
      {/* Full-Screen Music Stand Top Transport Bar */}
      {isFullScreen ? (
        <header className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 bg-white/95 px-3 py-2.5 backdrop-blur-sm sm:px-5 dark:border-[#1f2636] dark:bg-[#11151e]/95">
          {/* Piece & Live Measure Readout */}
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
            <h2 className="truncate text-sm font-semibold text-slate-900 sm:text-base dark:text-slate-100">
              {piece.title}
            </h2>
            <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
              {piece.keySignatureLabel} · {piece.timeSignatureBeats}/{piece.timeSignatureBeatType} · M
              {activeMeasure}/{piece.totalMeasures}
            </span>
            {countInBeat > 0 ? (
              <span className="font-mono text-xs font-bold text-amber-600 dark:text-amber-400">
                Count-in: {countInBeat}
              </span>
            ) : isPlayingPiece ? (
              <span className="font-mono text-xs font-semibold text-sky-700 dark:text-sky-300">
                Playing
              </span>
            ) : isPracticingActive ? (
              <span
                className={`font-mono text-xs font-semibold ${
                  liveErrorCount > 0
                    ? 'text-rose-700 dark:text-rose-400'
                    : 'text-emerald-700 dark:text-emerald-400'
                }`}
              >
                {liveErrorCount} {liveErrorCount === 1 ? 'error' : 'errors'}
              </span>
            ) : null}
          </div>

          {/* Inline Full-Screen Transport, Hand, Speed, Zoom & Exit Controls */}
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={onTogglePractice}
              className={`inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                isPracticingActive
                  ? 'border-rose-500 bg-rose-600 text-white hover:bg-rose-500'
                  : 'border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-500'
              }`}
            >
              {isPracticingActive ? (
                <>
                  <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  Stop &amp; Grade
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  Practice
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onToggleListenPlayback}
              className={`inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                isPlayingPiece
                  ? 'border-sky-500 bg-sky-600 text-white hover:bg-sky-500'
                  : 'border-sky-400/60 bg-sky-50 text-sky-800 hover:bg-sky-100 dark:border-sky-500/50 dark:bg-sky-500/15 dark:text-sky-200 dark:hover:bg-sky-500/25'
              }`}
            >
              {isPlayingPiece ? (
                <>
                  <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  Stop
                </>
              ) : (
                <>
                  <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {playPieceLabel}
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onResetPractice}
              aria-label="Reset playhead"
              title="Reset to start"
              className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-700 transition-colors hover:border-slate-400 hover:text-slate-950 dark:border-[#2a3347] dark:bg-[#151b28] dark:text-slate-200"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
            </button>

            {/* Quick Hand Switcher */}
            <div
              role="group"
              aria-label="Hand filter"
              className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-0.5 dark:border-[#232b3d] dark:bg-[#0d1017]"
            >
              {(
                [
                  ['both', 'Both'],
                  ['rh', 'RH'],
                  ['lh', 'LH'],
                ] as Array<[HandFilter, string]>
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={handFilter === id}
                  onClick={() => onChangeHandFilter(id)}
                  className={`min-h-[34px] rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                    handFilter === id
                      ? id === 'rh'
                        ? 'bg-white text-sky-700 shadow-xs dark:bg-sky-500/20 dark:text-sky-200 dark:shadow-none'
                        : id === 'lh'
                          ? 'bg-white text-violet-700 shadow-xs dark:bg-violet-500/20 dark:text-violet-200 dark:shadow-none'
                          : 'bg-white text-slate-950 shadow-xs dark:bg-[#1c2436] dark:text-slate-100 dark:shadow-none'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <button
              type="button"
              aria-pressed={loopEnabled}
              onClick={onToggleLoop}
              title="Toggle loop repeat"
              className={`inline-flex min-h-[40px] items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                loopEnabled
                  ? 'border-sky-500/50 bg-sky-50 text-sky-800 dark:bg-sky-500/15 dark:text-sky-200'
                  : 'border-slate-300 bg-white text-slate-600 hover:text-slate-900 dark:border-[#2a3347] dark:bg-[#151b28] dark:text-slate-300'
              }`}
            >
              <Repeat className="h-3.5 w-3.5" aria-hidden="true" />
              Loop
            </button>

            {/* Quick Speed Adjustment */}
            <div className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-100 p-0.5 dark:border-[#232b3d] dark:bg-[#0d1017]">
              <button
                type="button"
                aria-label="Decrease playback speed"
                onClick={() => onChangeTempoScale(Math.max(0.4, Math.round((tempoScale - 0.1) * 100) / 100))}
                className="min-h-[34px] min-w-[30px] rounded-lg px-1.5 text-xs font-bold text-slate-700 hover:bg-white dark:text-slate-200 dark:hover:bg-[#1a2234]"
              >
                −
              </button>
              <button
                type="button"
                onClick={() => onChangeTempoScale(1.0)}
                title="Reset speed to 100%"
                className="min-h-[34px] px-1.5 font-mono text-[11px] font-semibold tabular-nums text-sky-700 dark:text-sky-300"
              >
                {Math.round(tempoScale * 100)}% ({effectiveBpm})
              </button>
              <button
                type="button"
                aria-label="Increase playback speed"
                onClick={() => onChangeTempoScale(Math.min(1.25, Math.round((tempoScale + 0.1) * 100) / 100))}
                className="min-h-[34px] min-w-[30px] rounded-lg px-1.5 text-xs font-bold text-slate-700 hover:bg-white dark:text-slate-200 dark:hover:bg-[#1a2234]"
              >
                +
              </button>
            </div>

            {/* Crisp Vector Staff Zoom */}
            <div className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-100 p-0.5 dark:border-[#232b3d] dark:bg-[#0d1017]">
              <button
                type="button"
                aria-label="Zoom out sheet music"
                onClick={() => setFullScreenZoom((z) => Math.max(0.95, Math.round((z - 0.15) * 100) / 100))}
                className="inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-lg text-slate-700 hover:bg-white dark:text-slate-200 dark:hover:bg-[#1a2234]"
              >
                <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <span className="px-1.5 font-mono text-[11px] font-semibold tabular-nums text-slate-600 dark:text-slate-300">
                {Math.round(fullScreenZoom * 100)}%
              </span>
              <button
                type="button"
                aria-label="Zoom in sheet music"
                onClick={() => setFullScreenZoom((z) => Math.min(2.2, Math.round((z + 0.15) * 100) / 100))}
                className="inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-lg text-slate-700 hover:bg-white dark:text-slate-200 dark:hover:bg-[#1a2234]"
              >
                <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <button
              type="button"
              onClick={exitFullScreen}
              className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 transition-colors hover:border-slate-400 hover:bg-slate-50 dark:border-[#2a3347] dark:bg-[#151b28] dark:text-slate-100 dark:hover:border-slate-500"
            >
              <Minimize2 className="h-4 w-4" aria-hidden="true" />
              Exit
            </button>
          </div>
        </header>
      ) : (
        /* Normal Embedded Header + Legend + Full Screen Trigger */
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Live Grand Staff
            </h2>
            {pickingSectionStep ? (
              <span className="text-xs font-semibold text-sky-700 dark:text-sky-300">
                {pickingSectionStep === 'start'
                  ? 'Tap any measure header below to set section start (A)'
                  : `Start set at M${loopStartMeasure} — now tap end measure (B)`}
              </span>
            ) : (
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Tap any measure to jump · Tap a note to fine-tune
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-400">
            <span className="inline-flex items-center gap-1 text-sky-700 dark:text-sky-300">
              ● RH Next
            </span>
            <span className="inline-flex items-center gap-1 text-violet-700 dark:text-violet-300">
              ● LH Next
            </span>
            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
              ✓ Hit
            </span>
            <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400">
              ◂/▸ Timing
            </span>
            <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-400">
              − Missed
            </span>

            <button
              type="button"
              onClick={enterFullScreen}
              className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-800 transition-colors hover:border-sky-400 hover:text-sky-700 dark:border-[#2a3347] dark:bg-[#151b28] dark:text-slate-100 dark:hover:border-sky-500/60 dark:hover:text-sky-300"
              title="Open full-screen live-following music stand"
            >
              <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
              Full Screen
            </button>
          </div>
        </div>
      )}

      {/* Scrollable Grand Staff Canvas (Centered & Full-Bleed in Full Screen) */}
      <div
        className={
          isFullScreen
            ? 'flex flex-1 flex-col justify-center overflow-hidden px-3 py-4 sm:px-6'
            : ''
        }
      >
        <div
          ref={scrollRef}
          className={
            isFullScreen
              ? 'studio-scroll w-full overflow-x-auto rounded-2xl border border-slate-200 bg-[#fcfdff] py-4 shadow-sm dark:border-[#1f2636] dark:bg-[#0b0e15] dark:shadow-none'
              : 'studio-scroll overflow-x-auto rounded-xl border border-slate-200 bg-[#fcfdff] dark:border-[#1f2636] dark:bg-[#0b0e15]'
          }
        >
          <svg
            width={renderedWidth}
            height={renderedHeight}
            viewBox={`0 0 ${totalWidth} ${SVG_HEIGHT}`}
            role="img"
            aria-label={`Grand staff notation for ${piece.title}`}
            className="block select-none"
          >
          {/* Active Section / A-B Loop Highlight Band */}
          {sectionEnabled && (
            <g>
              <rect
                x={headerWidth + (loopStartMeasure - 1) * measureWidth}
                y={14}
                width={(loopEndMeasure - loopStartMeasure + 1) * measureWidth}
                height={SVG_HEIGHT - 24}
                rx={6}
                fill={isDark ? 'rgba(56, 189, 248, 0.08)' : 'rgba(2, 132, 199, 0.07)'}
                stroke={isDark ? 'rgba(56, 189, 248, 0.42)' : 'rgba(2, 132, 199, 0.38)'}
                strokeDasharray={loopEnabled ? '4 4' : undefined}
              />
              <text
                x={headerWidth + (loopStartMeasure - 1) * measureWidth + 38}
                y={20}
                fontSize={9.5}
                fontFamily="var(--font-mono)"
                fontWeight={700}
                fill={isDark ? '#38bdf8' : '#0284c7'}
                letterSpacing="0.06em"
              >
                {loopEnabled ? 'LOOP' : 'SECTION'} M{loopStartMeasure}
                {loopEndMeasure > loopStartMeasure ? `–M${loopEndMeasure}` : ''}
              </text>
            </g>
          )}

          {/* Active Playhead Column */}
          <rect
            x={playheadX - 11}
            y={22}
            width={22}
            height={SVG_HEIGHT - 36}
            rx={4}
            fill={isDark ? 'rgba(56, 189, 248, 0.14)' : 'rgba(2, 132, 199, 0.11)'}
          />
          <line
            x1={playheadX}
            y1={20}
            x2={playheadX}
            y2={SVG_HEIGHT - 14}
            stroke={isDark ? '#38bdf8' : '#0284c7'}
            strokeWidth={1.75}
            opacity={0.85}
          />

          {/* Grand Staff Left Brace & Barline */}
          <line
            x1={12}
            y1={TREBLE_TOP_Y}
            x2={12}
            y2={BASS_BOTTOM_Y}
            stroke={clefColor}
            strokeWidth={2.5}
          />
          <line
            x1={16}
            y1={TREBLE_TOP_Y}
            x2={16}
            y2={BASS_BOTTOM_Y}
            stroke={barlineColor}
            strokeWidth={1}
          />

          {/* Treble 5 Staff Lines */}
          {[0, 1, 2, 3, 4].map((lineIdx) => (
            <line
              key={`treble-line-${lineIdx}`}
              x1={12}
              y1={TREBLE_TOP_Y + lineIdx * LINE_SPACING}
              x2={totalWidth - 16}
              y2={TREBLE_TOP_Y + lineIdx * LINE_SPACING}
              stroke={staffLineColor}
              strokeWidth={1}
            />
          ))}

          {/* Bass 5 Staff Lines */}
          {[0, 1, 2, 3, 4].map((lineIdx) => (
            <line
              key={`bass-line-${lineIdx}`}
              x1={12}
              y1={BASS_TOP_Y + lineIdx * LINE_SPACING}
              x2={totalWidth - 16}
              y2={BASS_TOP_Y + lineIdx * LINE_SPACING}
              stroke={staffLineColor}
              strokeWidth={1}
            />
          ))}

          {/* Clef Symbols */}
          <text
            x={21}
            y={TREBLE_BOTTOM_Y - 2}
            fontSize={46}
            fill={clefColor}
            fontFamily="serif"
          >
            𝄞
          </text>
          <text
            x={22}
            y={BASS_TOP_Y + 34}
            fontSize={36}
            fill={clefColor}
            fontFamily="serif"
          >
            𝄢
          </text>

          {/* Key Signature Accidentals */}
          {piece.keySignatureFifths !== 0 &&
            Array.from({ length: Math.min(7, Math.abs(piece.keySignatureFifths)) }).map((_, i) => {
              const isSharp = piece.keySignatureFifths > 0;
              const sym = isSharp ? '♯' : '♭';
              const xPos = 54 + i * 9;
              const trebleD = isSharp ? TREBLE_SHARP_DIATONIC[i] : TREBLE_FLAT_DIATONIC[i];
              const bassD = isSharp ? BASS_SHARP_DIATONIC[i] : BASS_FLAT_DIATONIC[i];
              return (
                <g key={`ks-${i}`} fill={clefColor} fontSize={14} fontWeight={600}>
                  <text x={xPos} y={diatonicToY(trebleD, 'rh') + 5}>
                    {sym}
                  </text>
                  <text x={xPos} y={diatonicToY(bassD, 'lh') + 5}>
                    {sym}
                  </text>
                </g>
              );
            })}

          {/* Time Signature */}
          <g
            fill={clefColor}
            fontSize={16}
            fontWeight={700}
            fontFamily="var(--font-mono)"
            textAnchor="middle"
          >
            <text x={66 + keySigWidth} y={TREBLE_TOP_Y + 17}>
              {piece.timeSignatureBeats}
            </text>
            <text x={66 + keySigWidth} y={TREBLE_TOP_Y + 36}>
              {piece.timeSignatureBeatType}
            </text>
            <text x={66 + keySigWidth} y={BASS_TOP_Y + 17}>
              {piece.timeSignatureBeats}
            </text>
            <text x={66 + keySigWidth} y={BASS_TOP_Y + 36}>
              {piece.timeSignatureBeatType}
            </text>
          </g>

          {/* Measure Headers, Barlines & Click-to-Jump Targets */}
          {Array.from({ length: piece.totalMeasures }).map((_, mIdx) => {
            const measureNum = mIdx + 1;
            const xStart = headerWidth + mIdx * measureWidth;
            const xEnd = xStart + measureWidth;
            const isInSection =
              sectionEnabled && measureNum >= loopStartMeasure && measureNum <= loopEndMeasure;

            return (
              <g key={`measure-${measureNum}`}>
                <g
                  onClick={() =>
                    pickingSectionStep
                      ? onPickSectionMeasure(measureNum)
                      : onJumpToMeasure(measureNum)
                  }
                  className="cursor-pointer"
                  role="button"
                  tabIndex={0}
                  aria-label={
                    pickingSectionStep
                      ? `Select measure ${measureNum} as section ${pickingSectionStep}`
                      : `Jump to measure ${measureNum}`
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      if (pickingSectionStep) {
                        onPickSectionMeasure(measureNum);
                      } else {
                        onJumpToMeasure(measureNum);
                      }
                    }
                  }}
                >
                  <rect
                    x={xStart + 2}
                    y={4}
                    width={measureWidth - 4}
                    height={26}
                    rx={4}
                    fill={
                      pickingSectionStep
                        ? isDark
                          ? 'rgba(56, 189, 248, 0.08)'
                          : 'rgba(2, 132, 199, 0.07)'
                        : 'transparent'
                    }
                  />
                  <text
                    x={xStart + 8}
                    y={20}
                    fontSize={11}
                    fontFamily="var(--font-mono)"
                    fontWeight={isInSection || pickingSectionStep ? 700 : 500}
                    fill={
                      isInSection || pickingSectionStep
                        ? isDark
                          ? '#38bdf8'
                          : '#0284c7'
                        : measureLabelColor
                    }
                  >
                    M{measureNum}
                  </text>
                </g>

                <line
                  x1={xEnd}
                  y1={TREBLE_TOP_Y}
                  x2={xEnd}
                  y2={BASS_BOTTOM_Y}
                  stroke={barlineColor}
                  strokeWidth={measureNum === piece.totalMeasures ? 2.2 : 1}
                />
              </g>
            );
          })}

          {/* Musical Notes */}
          {piece.notes.map((note) => {
            const { diatonic, displayedAccidental } = midiToDiatonic(
              note.midi,
              piece.keySignatureFifths
            );
            const cx = beatToX(note.startBeat);
            const cy = diatonicToY(diatonic, note.hand);
            const ledgers = getLedgerLinesY(diatonic, note.hand);
            const visual = getNoteVisual(note);
            const isSelected = selectedNoteId === note.id;
            const isHollow = note.durationBeats >= 2;
            const hasStem = note.durationBeats < 4;
            const hasFlag = note.durationBeats <= 0.5;
            const stemUp = note.hand === 'rh' ? diatonic < 34 : diatonic < 22;
            const stemX = stemUp ? cx + 5.2 : cx - 5.2;
            const stemEndY = stemUp ? cy - 28 : cy + 28;

            return (
              <g
                key={note.id}
                opacity={visual.opacity}
                className="cursor-pointer"
                onClick={() => {
                  setSelectedNoteId((curr) => (curr === note.id ? null : note.id));
                  onAuditionNote(note.midi);
                }}
              >
                {/* Ledger lines */}
                {ledgers.map((ly, idx) => (
                  <line
                    key={`${note.id}-led-${idx}`}
                    x1={cx - 10}
                    y1={ly}
                    x2={cx + 10}
                    y2={ly}
                    stroke={staffLineColor}
                    strokeWidth={1.1}
                  />
                ))}

                {/* Active or Selected Halo */}
                {(visual.halo || isSelected) && (
                  <circle
                    cx={cx}
                    cy={cy}
                    r={isSelected ? 10.5 : 9}
                    fill="none"
                    stroke={isSelected ? '#f59e0b' : visual.color}
                    strokeWidth={isSelected ? 2 : 1.5}
                    opacity={isSelected ? 0.95 : 0.55}
                  />
                )}

                {/* Accidental */}
                {displayedAccidental && (
                  <text
                    x={cx - 14}
                    y={cy + 4}
                    fontSize={12}
                    fontWeight={700}
                    fill={visual.color}
                  >
                    {displayedAccidental}
                  </text>
                )}

                {/* Notehead */}
                <ellipse
                  cx={cx}
                  cy={cy}
                  rx={5.8}
                  ry={4.2}
                  transform={`rotate(-18 ${cx} ${cy})`}
                  fill={isHollow ? (isDark ? '#0b0e15' : '#fcfdff') : visual.color}
                  stroke={visual.color}
                  strokeWidth={isHollow ? 1.9 : 1}
                />

                {/* Stem & Flag */}
                {hasStem && (
                  <>
                    <line
                      x1={stemX}
                      y1={cy}
                      x2={stemX}
                      y2={stemEndY}
                      stroke={visual.color}
                      strokeWidth={1.35}
                    />
                    {hasFlag && (
                      <path
                        d={
                          stemUp
                            ? `M ${stemX} ${stemEndY} q 7 5 5 12`
                            : `M ${stemX} ${stemEndY} q 7 -5 5 -12`
                        }
                        fill="none"
                        stroke={visual.color}
                        strokeWidth={1.45}
                        strokeLinecap="round"
                      />
                    )}
                  </>
                )}

                {/* Dual-Coded Semantic Glyph (Check / Missed / Early / Late) */}
                {visual.badge && (
                  <text
                    x={cx}
                    y={note.hand === 'rh' ? Math.min(cy - 12, TREBLE_TOP_Y - 7) : Math.max(cy + 20, BASS_BOTTOM_Y + 16)}
                    textAnchor="middle"
                    fontSize={11}
                    fontWeight={700}
                    fill={visual.color}
                  >
                    {visual.badge}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
        </div>
      </div>

      {/* Inline Quick-Fix Note Editor Bar (when a note is tapped) */}
      {selectedNote && (
        <div
          role="region"
          aria-label="Quick-fix selected note"
          className={`flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-amber-300/70 bg-amber-50/70 px-3.5 py-2.5 dark:border-amber-500/40 dark:bg-amber-500/10 ${
            isFullScreen ? 'mx-4 mb-3 sm:mx-6' : 'mt-3'
          }`}
        >
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs">
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              Quick-Fix Note:
            </span>
            <span className="font-mono font-bold text-amber-800 dark:text-amber-300">
              {midiToNoteName(selectedNote.midi)}
            </span>
            <span className="text-slate-400" aria-hidden="true">
              ·
            </span>
            <span className="font-mono text-slate-600 dark:text-slate-300">
              M{selectedNote.measure} · Beat {selectedNote.beat} ·{' '}
              {selectedNote.hand === 'rh' ? 'Right Hand' : 'Left Hand'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                const nextMidi = Math.max(21, selectedNote.midi - 1);
                onUpdateNote(selectedNote.id, { midi: nextMidi });
                onAuditionNote(nextMidi);
              }}
              className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 hover:border-sky-400 dark:border-[#2a3347] dark:bg-[#11151e] dark:text-slate-200"
              title="Lower note by 1 semitone"
            >
              <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
              -1 st
            </button>

            <button
              type="button"
              onClick={() => {
                const nextMidi = Math.min(108, selectedNote.midi + 1);
                onUpdateNote(selectedNote.id, { midi: nextMidi });
                onAuditionNote(nextMidi);
              }}
              className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 hover:border-sky-400 dark:border-[#2a3347] dark:bg-[#11151e] dark:text-slate-200"
              title="Raise note by 1 semitone"
            >
              <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
              +1 st
            </button>

            <button
              type="button"
              onClick={() =>
                onUpdateNote(selectedNote.id, {
                  hand: selectedNote.hand === 'rh' ? 'lh' : 'rh',
                })
              }
              className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-violet-400 dark:border-[#2a3347] dark:bg-[#11151e] dark:text-slate-200"
              title="Move note between Right Hand and Left Hand staff"
            >
              <Repeat className="h-3.5 w-3.5" aria-hidden="true" />
              Move to {selectedNote.hand === 'rh' ? 'LH' : 'RH'}
            </button>

            <button
              type="button"
              onClick={() => onAuditionNote(selectedNote.midi)}
              className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-sky-700 hover:border-sky-400 dark:border-[#2a3347] dark:bg-[#11151e] dark:text-sky-300"
              title="Hear this note"
            >
              <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
              Hear
            </button>

            <button
              type="button"
              onClick={() => {
                onDeleteNote(selectedNote.id);
                setSelectedNoteId(null);
              }}
              className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-100 dark:border-rose-500/40 dark:bg-rose-500/15 dark:text-rose-200"
              title="Remove this note from the score"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Delete
            </button>

            <button
              type="button"
              onClick={() => setSelectedNoteId(null)}
              aria-label="Close note editor"
              className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-500 hover:text-slate-900 dark:border-[#2a3347] dark:bg-[#11151e] dark:text-slate-400 dark:hover:text-white"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* Full-Screen Bottom Legend Strip */}
      {isFullScreen && (
        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-white/95 px-4 py-2 text-[11px] font-medium text-slate-500 sm:px-6 dark:border-[#1f2636] dark:bg-[#11151e]/95 dark:text-slate-400">
          <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
            <span className="text-sky-700 dark:text-sky-300">● RH Next</span>
            <span className="text-violet-700 dark:text-violet-300">● LH Next</span>
            <span className="text-emerald-700 dark:text-emerald-400">✓ Hit</span>
            <span className="text-amber-700 dark:text-amber-400">◂/▸ Timing</span>
            <span className="text-rose-700 dark:text-rose-400">− Missed</span>
          </div>
          <span>Tap any measure to jump · Tap a note to fine-tune · Press Esc to exit</span>
        </footer>
      )}
    </section>
  );
}
