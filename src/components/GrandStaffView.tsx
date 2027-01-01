import type { PracticeMeasureSummary } from '../types/training';
import { practiceMeasureAccuracy } from '../utils/practiceProgress';
import { StandInkLayer } from './StandInkLayer';
import type { StandInk } from '../hooks/useStandInk';
import { PracticeToolbar } from './PracticeToolbar';
import type { ReactNode, RefObject } from 'react';
import type { TurnDirection } from '../utils/standPageTurns';
import { beatInMeasure, measureAtBeat, measureTiming } from '../utils/scoreTimeline';
import { PracticeNavigationControls, type PracticeNavigationProps } from './PracticeNavigationControls';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Ellipsis,
  Focus,
  GalleryHorizontalEnd,
  Loader2,
  Maximize2,
  Minimize2,
  Pencil,
  Play,
  Repeat,
  Square,
  Trash2,
  Volume2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  OpenSheetMusicDisplay as OsmdInstance,
  GraphicalMeasure,
  GraphicalNote,
  VexFlowGraphicalNote,
} from 'opensheetmusicdisplay';
import type { ThemeMode } from '../types/midi';
import type {
  FingerNumber,
  HandFilter,
  HandId,
  LiveStepFeedback,
  NoteGradeStatus,
  PracticeMode,
  ScoreNote,
  TrainingPiece,
  WaitPolicy,
} from '../types/training';
import { midiToNoteName } from '../utils/midiProtocol';
import { getRawMusicXml } from '../utils/musicXmlCache';
import { trainingPieceToMusicXml } from '../utils/musicXmlSerializer';

type OsmdModule = typeof import('opensheetmusicdisplay');

let cachedOsmdModulePromise: Promise<OsmdModule> | null = null;
function loadOsmdModule(): Promise<OsmdModule> {
  if (!cachedOsmdModulePromise) {
    cachedOsmdModulePromise = import('opensheetmusicdisplay');
  }
  return cachedOsmdModulePromise;
}

export interface StandScoreReader {
  turn: (direction: TurnDirection) => void;
}

interface GrandStaffViewProps {
  standInk?: StandInk;
  heatmap?: PracticeMeasureSummary[];
  reviewMeasure?: number;
  reading?: {
    zoom: number;
    reader: RefObject<StandScoreReader | null>;
    onNextAvailable: (available: boolean) => void;
    followCursor: boolean;
  };
  piece: TrainingPiece;
  compactPractice: boolean;
  theme: ThemeMode;
  practiceMode: PracticeMode;
  waitPolicy: WaitPolicy;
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
  liveStepFeedback: LiveStepFeedback | null;
  tempoScale: number;
  transposeSemitones: number;
  sectionEnabled: boolean;
  focusSectionOnly: boolean;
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
  navigation: PracticeNavigationProps;
  onChangePracticeMode: (mode: PracticeMode) => void;
  onChangeWaitPolicy: (policy: WaitPolicy) => void;
  onChangeHandFilter: (hand: HandFilter) => void;
  onToggleLoop: () => void;
  onToggleFocusSectionOnly: () => void;
  onChangeTempoScale: (scale: number) => void;
  onChangeTranspose: (semitones: number) => void;
  onUpdateNote: (
    noteId: string,
    partial: Partial<Pick<ScoreNote, 'midi' | 'hand' | 'durationBeats'>>
  ) => void;
  onDeleteNote: (noteId: string) => void;
  onSetFingering: (noteId: string, finger: FingerNumber | null) => void;
  onUndoScoreEdit: () => void;
  onRestoreScore: () => void;
  onAuditionNote: (midi: number) => void;
}

type ScoreLayoutMode = 'page' | 'strip';

interface BeatAnchor {
  beatOffset: number;
  x: number;
}

interface IndexedMeasureBox {
  measureNum: number;
  left: number;
  top: number;
  width: number;
  height: number;
  anchors: BeatAnchor[];
  svgElements: SVGGElement[];
}

interface IndexedNoteEntry {
  noteId: string;
  svgGroups: SVGElement[];
}

interface RenderProgressState {
  rendered: number;
  total: number;
  done: boolean;
}

const INCREMENTAL_BATCH_MEASURES = 12;

function clampMidi(midi: number): number {
  return Math.max(21, Math.min(108, Math.round(midi)));
}

function getDefaultZoomForWidth(widthPx: number): number {
  if (widthPx < 440) return 0.72;
  if (widthPx < 680) return 0.84;
  if (widthPx < 960) return 0.94;
  return 1.0;
}

function interpolatePlayheadX(
  box: IndexedMeasureBox,
  beatOffsetInMeasure: number,
  timeBeats: number
): number {
  const safeLeft = box.left + Math.min(26, box.width * 0.14);
  const safeRight = box.left + box.width - Math.min(14, box.width * 0.08);
  const clampedBeat = Math.max(0, Math.min(timeBeats, beatOffsetInMeasure));

  if (box.anchors.length === 0) {
    const frac = timeBeats > 0 ? clampedBeat / timeBeats : 0;
    return safeLeft + frac * Math.max(8, safeRight - safeLeft);
  }

  const anchors = box.anchors;
  if (clampedBeat <= anchors[0].beatOffset) {
    return anchors[0].x;
  }

  for (let i = 0; i < anchors.length - 1; i++) {
    const a = anchors[i];
    const b = anchors[i + 1];
    if (clampedBeat >= a.beatOffset && clampedBeat <= b.beatOffset) {
      const span = b.beatOffset - a.beatOffset;
      if (span <= 0.0001) return a.x;
      const t = (clampedBeat - a.beatOffset) / span;
      return a.x + t * (b.x - a.x);
    }
  }

  const last = anchors[anchors.length - 1];
  const remainingBeats = Math.max(0.25, timeBeats - last.beatOffset);
  const frac = Math.max(0, Math.min(1, (clampedBeat - last.beatOffset) / remainingBeats));
  return last.x + frac * Math.max(0, safeRight - last.x);
}

/**
 * Applies color and opacity cleanly to a VexFlow-rendered note SVG group in < 1ms
 * with zero OSMD layout reflow.
 */
function styleVexFlowNoteGroup(
  group: SVGElement,
  color: string,
  opacity: number,
  isHighlighted: boolean
) {
  group.style.opacity = String(opacity);
  group.style.color = color;
  group.style.filter = isHighlighted ? `drop-shadow(0 0 3px ${color})` : '';

  const shapes = group.querySelectorAll<SVGElement>('path, ellipse, circle, rect, line, polygon, text');
  shapes.forEach((shape) => {
    const fill = shape.getAttribute('fill');
    const stroke = shape.getAttribute('stroke');
    if (fill !== 'none') {
      shape.style.fill = color;
    }
    if (stroke && stroke !== 'none') {
      shape.style.stroke = color;
    }
  });
}

const compactFullscreenQuery = '(max-width: 639px), (max-height: 500px) and (orientation: landscape)';

function FullscreenMore({ compactFullscreen, disclosure, children }: {
  compactFullscreen: boolean;
  disclosure: RefObject<HTMLDetailsElement | null>;
  children: ReactNode;
}) {
  if (!compactFullscreen) return children;
  return (
    <details ref={disclosure} className="ml-auto">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-xl border border-slate-300 px-3 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 dark:border-[#2a3347] [&::-webkit-details-marker]:hidden">
        <Ellipsis className="size-4" aria-hidden="true" />
        More
      </summary>
      <section
        aria-label="More fullscreen practice controls"
        className="absolute top-full right-0 mt-1 flex max-h-[calc(100dvh_-_5rem_-_env(safe-area-inset-top,0px)_-_env(safe-area-inset-bottom,0px))] w-[min(21rem,calc(100%_-_3rem))] flex-col items-start gap-3 overflow-y-auto overscroll-contain rounded-l-2xl border border-slate-200 bg-white p-3 shadow-lg dark:border-[#2a3347] dark:bg-[#11151e]"
      >
        {children}
      </section>
    </details>
  );
}

export function GrandStaffView({
  standInk,
  heatmap,
  reviewMeasure,
  reading,
  piece,
  compactPractice,
  theme,
  practiceMode,
  waitPolicy,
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
  liveStepFeedback,
  tempoScale,
  transposeSemitones,
  sectionEnabled,
  focusSectionOnly,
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
  navigation,
  onChangePracticeMode,
  onChangeWaitPolicy,
  onChangeHandFilter,
  onToggleLoop,
  onToggleFocusSectionOnly,
  onChangeTempoScale,
  onChangeTranspose,
  onUpdateNote,
  onDeleteNote,
  onSetFingering,
  onUndoScoreEdit,
  onRestoreScore,
  onAuditionNote,
}: GrandStaffViewProps) {
  const containerRef = useRef<HTMLElement | null>(null);
  const moreControlsRef = useRef<HTMLDetailsElement>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const osmdHostRef = useRef<HTMLDivElement | null>(null);
  const osmdInstanceRef = useRef<OsmdInstance | null>(null);
  const nativeFsActiveRef = useRef(false);

  const noteSvgMapRef = useRef<Map<string, IndexedNoteEntry>>(new Map());
  const measureBoxMapRef = useRef<Map<number, IndexedMeasureBox>>(new Map());
  const measureBoxesRef = useRef<IndexedMeasureBox[]>([]);
  const lastScrolledTopRef = useRef<number>(-1);
  const lastFollowBeatRef = useRef<number>(-1);
  const lastFollowLayoutRef = useRef<ScoreLayoutMode>('page');
  const renderGenerationRef = useRef<number>(0);

  const [isEditMode, setIsEditMode] = useState(false);
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [selectedNoteBox, setSelectedNoteBox] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
  } | null>(null);
  const [layoutMode, setLayoutMode] = useState<ScoreLayoutMode>('page');
  const [isFullScreen, setIsFullScreen] = useState(false);
  const [compactFullscreen, setCompactFullscreen] = useState(() => matchMedia(compactFullscreenQuery).matches);
  const [zoomScale, setZoomScale] = useState<number>(() =>
    typeof window !== 'undefined' ? getDefaultZoomForWidth(window.innerWidth) : 0.95
  );
  const [containerWidth, setContainerWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? Math.max(320, window.innerWidth - 40) : 920
  );
  const [isLoadingScore, setIsLoadingScore] = useState<boolean>(true);
  const [renderNotice, setRenderNotice] = useState<string | null>(null);
  const [measureBoxes, setMeasureBoxes] = useState<IndexedMeasureBox[]>([]);
  const [renderProgress, setRenderProgress] = useState<RenderProgressState>({
    rendered: 0,
    total: piece.totalMeasures,
    done: false,
  });

  const handleToggleEditMode = useCallback(() => {
    setIsEditMode((prev) => {
      const next = !prev;
      if (!next) {
        setSelectedNoteId(null);
        setSelectedNoteBox(null);
      }
      return next;
    });
  }, []);

  // Reset selected note when piece changes or edit mode is turned off
  useEffect(() => {
    setSelectedNoteId(null);
    setSelectedNoteBox(null);
  }, [piece.id]);

  useEffect(() => {
    if (!isEditMode) {
      setSelectedNoteId(null);
      setSelectedNoteBox(null);
    }
  }, [isEditMode]);

  // Auto-disarm edit mode when picking an A–B section or starting live play/practice
  useEffect(() => {
    if (pickingSectionStep !== null) {
      setIsEditMode(false);
      setSelectedNoteId(null);
      setSelectedNoteBox(null);
    }
  }, [pickingSectionStep]);

  useEffect(() => {
    if (isPracticingActive || isPlayingPiece) {
      setIsEditMode(false);
      setSelectedNoteId(null);
      setSelectedNoteBox(null);
    }
  }, [isPracticingActive, isPlayingPiece]);

  // Debounced ResizeObserver for responsive OSMD re-layout
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let timer: number | null = null;
    const handleResize = () => {
      const nextW = Math.max(300, Math.round(el.clientWidth));
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        setContainerWidth((prev) => (Math.abs(prev - nextW) >= 18 ? nextW : prev));
      }, 180);
    };
    handleResize();
    const ro = new ResizeObserver(handleResize);
    ro.observe(el);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      ro.disconnect();
    };
  }, [isFullScreen]);

  useEffect(() => {
    const query = matchMedia(compactFullscreenQuery);
    const update = () => setCompactFullscreen(query.matches);
    query.addEventListener('change', update);
    update();
    return () => query.removeEventListener('change', update);
  }, []);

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
          nativeFsActiveRef.current = false;
        });
    }
  }, []);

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

  useEffect(() => {
    if (!isFullScreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const more = moreControlsRef.current;
      if (more?.open) {
        e.preventDefault();
        more.open = false;
        more.querySelector('summary')?.focus();
      } else {
        exitFullScreen();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [exitFullScreen, isFullScreen]);

  const [fingeringPins, setFingeringPins] = useState<Array<{ note: ScoreNote; left: number; top: number }>>([]);
  useLayoutEffect(() => {
    const host = osmdHostRef.current;
    if (!host || isLoadingScore) {
      setFingeringPins([]);
      return;
    }
    const origin = host.getBoundingClientRect();
    const pins = piece.notes.flatMap(note => {
      if (!note.finger) return [];
      const group = noteSvgMapRef.current.get(note.id)?.svgGroups.find(element => element.isConnected);
      const head = group?.querySelector('.vf-notehead') ?? group;
      const rect = head?.getBoundingClientRect();
      if (!rect?.width || !rect.height) return [];
      return [{ note, left: rect.right - origin.left + 5, top: rect.top - origin.top + rect.height / 2 }];
    }).sort((a, b) => a.top - b.top || a.left - b.left);
    for (let index = 1; index < pins.length; index++) {
      const current = pins[index];
      const neighbors = [];
      for (let previous = index - 1; previous >= 0 && current.top - pins[previous].top < 10; previous--) {
        neighbors.push(pins[previous].left);
      }
      while (neighbors.some(left => Math.abs(current.left - left) < 12)) current.left += 12;
    }
    setFingeringPins(pins);
  }, [piece.notes, isLoadingScore, measureBoxes]);

  const selectedNote = useMemo(
    () => piece.notes.find((n) => n.id === selectedNoteId) ?? null,
    [piece.notes, selectedNoteId]
  );

  // Stable content signature so Quick-Fix note edits trigger a clean re-engrave
  const pieceRenderSignature = useMemo(() => {
    let hash = piece.notes.length * 31 + piece.bpm * 7 + piece.totalMeasures * 13;
    for (let i = 0; i < piece.notes.length; i++) {
      const n = piece.notes[i];
      hash = (hash * 33 + n.midi + (n.hand === 'rh' ? 1 : 2) * 19 + Math.round(n.startBeat * 8) + Math.round(n.durationBeats * 1024)) >>> 0;
    }
    return `${piece.id}|${piece.hasRawMusicXml ? 'raw' : 'gen'}|${piece.title}|${hash}`;
  }, [piece]);

  // Keep latest live-styling state in refs so OSMD's OnRender callback always applies fresh colors
  const liveStylePropsRef = useRef({
    piece,
    theme,
    handFilter,
    sectionEnabled,
    loopStartMeasure,
    loopEndMeasure,
    noteStatuses,
    activeExpectedIds,
    selectedNoteId,
    isEditMode,
  });
  liveStylePropsRef.current = {
    piece,
    theme,
    handFilter,
    sectionEnabled,
    loopStartMeasure,
    loopEndMeasure,
    noteStatuses,
    activeExpectedIds,
    selectedNoteId,
    isEditMode,
  };

  /**
   * Direct zero-reflow SVG DOM coloring pass (< 1ms).
   * Colors hits green, missed red, early/late amber, active targets sky/violet,
   * and dims inactive hands or out-of-section measures.
   */
  const applyLiveNoteStyles = useCallback(() => {
    const {
      piece: curPiece,
      theme: curTheme,
      handFilter: curHand,
      sectionEnabled: curSection,
      loopStartMeasure: curStart,
      loopEndMeasure: curEnd,
      noteStatuses: curStatuses,
      activeExpectedIds: curActive,
      selectedNoteId: curSelected,
      isEditMode: curEditMode,
    } = liveStylePropsRef.current;

    const isDark = curTheme === 'dark';
    const defaultInk = isDark ? '#eef2f7' : '#0f172a';
    const inactiveInk = isDark ? '#64748b' : '#94a3b8';
    const map = noteSvgMapRef.current;
    if (map.size === 0) return;

    const noteById = new Map<string, ScoreNote>();
    for (const n of curPiece.notes) noteById.set(n.id, n);

    let nextSelectedRect: { left: number; top: number; width: number; height: number } | null = null;
    const hostRect = osmdHostRef.current?.getBoundingClientRect() ?? null;

    map.forEach((entry, noteId) => {
      const note = noteById.get(noteId);
      if (!note) return;

      const isPracticeHand = curHand === 'both' || note.hand === curHand;
      const isInSection = !curSection || (note.measure >= curStart && note.measure <= curEnd);
      const status = curStatuses[noteId];
      const isTarget = curActive.has(noteId) || status === 'active';
      const isSelected = curEditMode && curSelected === noteId;

      let color = defaultInk;
      let opacity = 1;
      let glow = false;

      if (isSelected) {
        color = '#f59e0b';
        opacity = 1;
        glow = true;
      } else if (!isPracticeHand || !isInSection) {
        color = inactiveInk;
        opacity = !isPracticeHand && !isInSection ? 0.2 : 0.28;
      } else if (status === 'hit') {
        color = isDark ? '#34d399' : '#059669';
        opacity = 1;
      } else if (status === 'missed' || status === 'wrong') {
        color = isDark ? '#fb7185' : '#dc2626';
        opacity = 0.96;
      } else if (status === 'early' || status === 'late') {
        color = isDark ? '#fbbf24' : '#d97706';
        opacity = 1;
      } else if (isTarget) {
        color =
          note.hand === 'rh'
            ? isDark
              ? '#38bdf8'
              : '#0284c7'
            : isDark
              ? '#a78bfa'
              : '#7c3aed';
        opacity = 1;
        glow = true;
      }

      for (const svgGroup of entry.svgGroups) {
        if (!svgGroup.isConnected) continue;
        svgGroup.style.cursor = curEditMode ? 'pointer' : '';
        styleVexFlowNoteGroup(svgGroup, color, opacity, glow);
      }

      if (isSelected && hostRect && entry.svgGroups[0]?.isConnected) {
        const nr = entry.svgGroups[0].getBoundingClientRect();
        if (nr.width > 0 && nr.height > 0) {
          nextSelectedRect = {
            left: nr.left - hostRect.left - 5,
            top: nr.top - hostRect.top - 5,
            width: nr.width + 10,
            height: nr.height + 10,
          };
        }
      }
    });

    setSelectedNoteBox(nextSelectedRect);
  }, []);

  /**
   * Scans OSMD's rendered GraphicSheet.MeasureList after each render / incremental batch
   * to index pixel-accurate measure bounds, beat-to-X anchors, and ScoreNote ↔ SVGGElement links.
   *
   * CRITICAL for OSMD v3 incremental rendering:
   * On batch 2+, `renderAppendGrowing` recalculates `MeasureList` while only redrawing the newly
   * appended systems (leaving earlier systems' SVG nodes intact in the DOM, while their new
   * `GraphicalMeasure` objects have `getSVGGElement() === undefined`). We therefore preserve
   * still-connected earlier measure boxes & note SVGs and merge newly drawn batches on top.
   */
  const rebuildDomIndex = useCallback(() => {
    const osmd = osmdInstanceRef.current;
    const host = osmdHostRef.current;
    if (!osmd || !host || !osmd.GraphicSheet?.MeasureList) return;

    const curPiece = liveStylePropsRef.current.piece;
    const hostRect = host.getBoundingClientRect();
    if (hostRect.width <= 0) return;

    const timeBeatType = curPiece.timeSignatureBeatType || 4;
    const notesByMeasure = new Map<number, ScoreNote[]>();
    for (const n of curPiece.notes) {
      const list = notesByMeasure.get(n.measure);
      if (list) list.push(n);
      else notesByMeasure.set(n.measure, [n]);
    }

    // 1. Preserve previously indexed measure boxes & note SVGs whose DOM nodes are still connected
    const nextBoxMap = new Map<number, IndexedMeasureBox>();
    measureBoxMapRef.current.forEach((existing, mNum) => {
      const connectedEls = existing.svgElements.filter((el) => el.isConnected);
      if (connectedEls.length === 0) return;

      let minLeft = Infinity;
      let minTop = Infinity;
      let maxRight = -Infinity;
      let maxBottom = -Infinity;
      for (const el of connectedEls) {
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) continue;
        minLeft = Math.min(minLeft, rect.left - hostRect.left);
        minTop = Math.min(minTop, rect.top - hostRect.top);
        maxRight = Math.max(maxRight, rect.right - hostRect.left);
        maxBottom = Math.max(maxBottom, rect.bottom - hostRect.top);
      }

      if (Number.isFinite(minLeft) && maxRight > minLeft && maxBottom > minTop) {
        const dx = minLeft - existing.left;
        const shiftedAnchors =
          Math.abs(dx) > 0.5
            ? existing.anchors.map((a) => ({ beatOffset: a.beatOffset, x: a.x + dx }))
            : existing.anchors;
        nextBoxMap.set(mNum, {
          measureNum: mNum,
          left: minLeft,
          top: minTop,
          width: maxRight - minLeft,
          height: maxBottom - minTop,
          anchors: shiftedAnchors,
          svgElements: connectedEls,
        });
      }
    });

    const nextNoteMap = new Map<string, IndexedNoteEntry>();
    noteSvgMapRef.current.forEach((entry, noteId) => {
      const connectedGroups = entry.svgGroups.filter((g) => g.isConnected);
      if (connectedGroups.length > 0) {
        nextNoteMap.set(noteId, { noteId, svgGroups: connectedGroups });
      }
    });

    const claimedNoteIds = new Set<string>();
    const measureList: GraphicalMeasure[][] = osmd.GraphicSheet.MeasureList;

    const sourceIndexes = new Map(osmd.Sheet.SourceMeasures.map((source, index) => [source, index + 1]));
    // 2. Index every measure newly drawn in this render pass (and overwrite stale entries if redrawn)
    for (let mIdx = 0; mIdx < measureList.length; mIdx++) {
      const staffMeasures = measureList[mIdx];
      if (!staffMeasures || staffMeasures.length === 0) continue;

      let measureNum = mIdx + 1;
      let minLeft = Infinity;
      let minTop = Infinity;
      let maxRight = -Infinity;
      let maxBottom = -Infinity;
      const anchorBuckets = new Map<number, number[]>();
      const measureSvgElements: SVGGElement[] = [];

      for (let staffIdx = 0; staffIdx < staffMeasures.length; staffIdx++) {
        const gm = staffMeasures[staffIdx];
        if (!gm) continue;
        measureNum = sourceIndexes.get(gm.parentSourceMeasure) ?? mIdx + 1;

        const gmSvg = gm.getSVGGElement?.();
        if (!gmSvg || !gmSvg.isConnected) continue;

        const rect = gmSvg.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) continue;

        measureSvgElements.push(gmSvg);
        minLeft = Math.min(minLeft, rect.left - hostRect.left);
        minTop = Math.min(minTop, rect.top - hostRect.top);
        maxRight = Math.max(maxRight, rect.right - hostRect.left);
        maxBottom = Math.max(maxBottom, rect.bottom - hostRect.top);

        const measureCandidates = notesByMeasure.get(measureNum) ?? [];
        const staffHand: HandId =
          staffMeasures.length >= 2 ? (staffIdx === 0 ? 'rh' : 'lh') : 'rh';

        const staffEntries = gm.staffEntries ?? [];
        for (let eIdx = 0; eIdx < staffEntries.length; eIdx++) {
          const entry = staffEntries[eIdx];
          const relWhole = entry.relInMeasureTimestamp?.RealValue ?? 0;
          const beatOffset = Math.max(0, relWhole * timeBeatType);
          const bucketKey = Math.round(beatOffset * 16) / 16;

          const voiceEntries = entry.graphicalVoiceEntries ?? [];
          for (let vIdx = 0; vIdx < voiceEntries.length; vIdx++) {
            const gNotes: GraphicalNote[] = voiceEntries[vIdx].notes ?? [];
            for (let nIdx = 0; nIdx < gNotes.length; nIdx++) {
              const gNote = gNotes[nIdx] as VexFlowGraphicalNote;
              const srcNote = gNote.sourceNote;
              if (!srcNote || srcNote.isRest()) continue;

              // VexFlow shares one group across a chord, with a notehead for each pitch.
              const heads = gNote.getNoteheadSVGs?.();
              const head = heads?.[gNote.vfnoteIndex];
              const svgGroup =
                heads && heads.length > 1 && head instanceof SVGElement
                  ? head
                  : gNote.getSVGGElement?.();
              if (!svgGroup || !svgGroup.isConnected) continue;

              const noteRect = svgGroup.getBoundingClientRect();
              if (noteRect.width > 0) {
                const centerX = noteRect.left - hostRect.left + noteRect.width * 0.5;
                const arr = anchorBuckets.get(bucketKey);
                if (arr) arr.push(centerX);
                else anchorBuckets.set(bucketKey, [centerX]);
              }

              // Compute untransposed MIDI pitch directly from OSMD source Pitch (C4 halfTone 48 -> MIDI 60)
              const untransposedHalfTone =
                srcNote.Pitch?.getHalfTone?.() ?? srcNote.halfTone;
              const rawMidi = Math.round(untransposedHalfTone + 12);
              const inferredHand: HandId =
                staffMeasures.length >= 2 ? staffHand : rawMidi < 60 ? 'lh' : 'rh';
              const targetBeat = measureTiming(curPiece, measureNum).startBeat + beatOffset;

              // Find best matching ScoreNote in this measure (preferring unclaimed exact pitch + hand + closest beat)
              let bestMatch: ScoreNote | null = null;
              let bestScore = Infinity;

              for (const cand of measureCandidates) {
                if (cand.midi !== rawMidi) continue;
                const handPenalty = cand.hand === inferredHand ? 0 : 1.5;
                const beatDiff = Math.abs(cand.startBeat - targetBeat);
                const claimedPenalty = claimedNoteIds.has(cand.id) ? 0.85 : 0;
                const score = beatDiff + handPenalty + claimedPenalty;
                if (score < bestScore && beatDiff <= 0.125) {
                  bestScore = score;
                  bestMatch = cand;
                }
              }

              if (bestMatch) {
                claimedNoteIds.add(bestMatch.id);
                svgGroup.dataset.scoreNoteId = bestMatch.id;
                svgGroup.style.cursor = liveStylePropsRef.current.isEditMode ? 'pointer' : '';
                const existing = nextNoteMap.get(bestMatch.id);
                if (existing) {
                  if (!existing.svgGroups.includes(svgGroup)) {
                    existing.svgGroups.push(svgGroup);
                  }
                } else {
                  nextNoteMap.set(bestMatch.id, {
                    noteId: bestMatch.id,
                    svgGroups: [svgGroup],
                  });
                }
              }
            }
          }
        }
      }

      if (
        measureSvgElements.length > 0 &&
        Number.isFinite(minLeft) &&
        maxRight > minLeft &&
        maxBottom > minTop
      ) {
        const anchors: BeatAnchor[] = Array.from(anchorBuckets.entries())
          .sort((a, b) => a[0] - b[0])
          .map(([beatOffset, xs]) => ({
            beatOffset,
            x: xs.reduce((s, v) => s + v, 0) / xs.length,
          }));

        nextBoxMap.set(measureNum, {
          measureNum,
          left: minLeft,
          top: minTop,
          width: maxRight - minLeft,
          height: maxBottom - minTop,
          anchors,
          svgElements: measureSvgElements,
        });
      }
    }

    const nextMeasureBoxes = Array.from(nextBoxMap.values()).sort(
      (a, b) => a.measureNum - b.measureNum
    );
    measureBoxMapRef.current = nextBoxMap;
    measureBoxesRef.current = nextMeasureBoxes;
    noteSvgMapRef.current = nextNoteMap;
    setMeasureBoxes(nextMeasureBoxes);

    // Sync incremental render progress snapshot
    const progress = osmd.IncrementalRenderProgress;
    const totalMeasuresCount =
      focusSectionOnly && sectionEnabled
        ? Math.max(1, loopEndMeasure - loopStartMeasure + 1)
        : curPiece.totalMeasures;
    const renderedCount = nextMeasureBoxes.length;
    const isDone =
      osmd.IncrementalRenderingComplete ||
      !osmd.IncrementalRenderingActive ||
      (progress?.done ?? false) ||
      renderedCount >= totalMeasuresCount;

    setRenderProgress({
      rendered: Math.min(totalMeasuresCount, renderedCount),
      total: totalMeasuresCount,
      done: isDone,
    });

    applyLiveNoteStyles();
  }, [applyLiveNoteStyles, focusSectionOnly, loopEndMeasure, loopStartMeasure, sectionEnabled]);

  // Effective zoom (slightly larger in Full Screen music stand for stage legibility)
  const effectiveZoom = reading?.zoom ?? (isFullScreen
    ? Math.min(1.45, Math.max(0.72, Number((zoomScale * 1.12).toFixed(2))))
    : zoomScale);

  const isCompactViewport = containerWidth < 600;
  const hideEngravedTitle = isFullScreen && compactFullscreen;
  const sliceFromMeasure = sectionEnabled && focusSectionOnly ? loopStartMeasure : 0;
  const sliceUpToMeasure = sectionEnabled && focusSectionOnly ? loopEndMeasure : Number.MAX_VALUE;

  // Primary OSMD v3 load + incremental render lifecycle
  useEffect(() => {
    const host = osmdHostRef.current;
    if (!host) return;

    const myGen = ++renderGenerationRef.current;
    setIsLoadingScore(true);
    setRenderNotice(null);

    const runLoadAndRender = async () => {
      try {
        const osmdMod = await loadOsmdModule();
        if (renderGenerationRef.current !== myGen) return;

        // Clean up previous OSMD instance & cached DOM indexes cleanly before re-creating
        if (osmdInstanceRef.current) {
          try {
            osmdInstanceRef.current.disableIncrementalRenderingOnScroll();
            osmdInstanceRef.current.dispose();
          } catch {
            // Ignore disposal errors
          }
          osmdInstanceRef.current = null;
        }
        measureBoxMapRef.current.clear();
        measureBoxesRef.current = [];
        noteSvgMapRef.current.clear();
        setMeasureBoxes([]);
        lastScrolledTopRef.current = -1;
        lastFollowBeatRef.current = -1;
        host.replaceChildren();

        const isDark = theme === 'dark';
        const paperBg = isDark ? '#0b0e15' : '#fffefa';
        const inkColor = isDark ? '#eef2f7' : '#0f172a';

        const osmd = new osmdMod.OpenSheetMusicDisplay(host, {
          backend: 'svg',
          autoResize: false,
          autoBeam: true,
          alignRests: 2,
          coloringEnabled: true,
          darkMode: isDark,
          defaultColorMusic: inkColor,
          defaultColorTitle: inkColor,
          defaultColorLabel: inkColor,
          pageBackgroundColor: paperBg,
          drawingParameters: isCompactViewport ? 'compacttight' : 'default',
          drawTitle: layoutMode === 'page' && !hideEngravedTitle,
          drawSubtitle: false,
          drawComposer: layoutMode === 'page' && !isCompactViewport,
          drawPartNames: false,
          drawPartAbbreviations: false,
          drawMeasureNumbers: true,
          measureNumberInterval: isCompactViewport ? 2 : 1,
          drawRestOnlyMeasuresAsWholeMeasureRest: true,
          autoGenerateMultipleRestMeasuresFromRestMeasures: false,
          renderSingleHorizontalStaffline: layoutMode === 'strip',
          drawFromMeasureNumber: sliceFromMeasure,
          drawUpToMeasureNumber: sliceUpToMeasure,
          disableCursor: true,
          spacingFactorSoftmax: isCompactViewport ? 8 : 14,
          onRender: () => {
            if (renderGenerationRef.current !== myGen) return;
            requestAnimationFrame(() => {
              if (renderGenerationRef.current === myGen) {
                rebuildDomIndex();
              }
            });
          },
        });

        osmd.TransposeCalculator = new osmdMod.IntervalTransposeCalculator();
        osmdInstanceRef.current = osmd;

        // Resolve raw MusicXML from IndexedDB if unmodified MusicXML upload, otherwise serialize cleanly
        let xmlToLoad: string | null = null;
        let usedRawXml = false;
        if (piece.hasRawMusicXml) {
          try {
            xmlToLoad = await getRawMusicXml(piece.id);
          } catch {
            if (renderGenerationRef.current === myGen) {
              setRenderNotice('Original MusicXML is unavailable — showing the parsed score.');
            }
          }
          usedRawXml = Boolean(xmlToLoad);
        }
        if (!xmlToLoad) {
          xmlToLoad = trainingPieceToMusicXml(piece);
        }
        if (renderGenerationRef.current !== myGen) return;

        try {
          await osmd.load(xmlToLoad, piece.title);
        } catch {
          if (usedRawXml) {
            // Fallback gracefully to our generated MusicXML if original file has non-standard XML
            const fallbackXml = trainingPieceToMusicXml(piece);
            await osmd.load(fallbackXml, piece.title);
            setRenderNotice(
              'Original MusicXML had non-standard tags — engraved cleanly from parsed notes.'
            );
          } else {
            throw new Error('Could not engrave this score with OpenSheetMusicDisplay.');
          }
        }

        if (renderGenerationRef.current !== myGen) return;

        // Apply transposition & zoom before first incremental batch
        if (osmd.Sheet) {
          osmd.Sheet.Transpose = transposeSemitones;
        }
        osmd.Zoom = effectiveZoom;

        // OSMD v3 Native Incremental Rendering: instant first paint + scroll-driven batches!
        const firstBatchCount =
          layoutMode === 'strip'
            ? 14
            : Math.min(
                INCREMENTAL_BATCH_MEASURES,
                sliceUpToMeasure < Number.MAX_VALUE
                  ? Math.max(4, sliceUpToMeasure - Math.max(1, sliceFromMeasure) + 1)
                  : INCREMENTAL_BATCH_MEASURES
              );

        osmd.renderNext({ measures: firstBatchCount });
        rebuildDomIndex();

        if (!osmd.IncrementalRenderingComplete && scrollRef.current) {
          osmd.enableIncrementalRenderingOnScroll({
            measures: INCREMENTAL_BATCH_MEASURES,
            scrollElement: scrollRef.current,
          });
        }

        setIsLoadingScore(false);
      } catch (err) {
        if (renderGenerationRef.current !== myGen) return;
        setIsLoadingScore(false);
        setRenderNotice(
          err instanceof Error ? err.message : 'Unable to render this sheet music.'
        );
      }
    };

    void runLoadAndRender();

    return () => {
      if (osmdInstanceRef.current) {
        try {
          osmdInstanceRef.current.disableIncrementalRenderingOnScroll();
          osmdInstanceRef.current.dispose();
        } catch {
          // Ignore cleanup errors
        }
        osmdInstanceRef.current = null;
      }
    };
  }, [
    containerWidth,
    effectiveZoom,
    hideEngravedTitle,
    isCompactViewport,
    layoutMode,
    pieceRenderSignature,
    rebuildDomIndex,
    sliceFromMeasure,
    sliceUpToMeasure,
    theme,
    transposeSemitones,
    // Note: `piece` is captured cleanly via `pieceRenderSignature`
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ]);

  // Apply zero-reflow grading colors whenever live statuses, hand filter, section, edit mode, or selection change
  useEffect(() => {
    applyLiveNoteStyles();
  }, [
    activeExpectedIds,
    applyLiveNoteStyles,
    handFilter,
    isEditMode,
    loopEndMeasure,
    loopStartMeasure,
    noteStatuses,
    sectionEnabled,
    selectedNoteId,
    theme,
  ]);

  // Playhead & measure-jump lookahead: ensure measures ahead of activeMeasure are rendered!
  useEffect(() => {
    const osmd = osmdInstanceRef.current;
    if (!osmd || isLoadingScore || osmd.IncrementalRenderingComplete) return;

    const boxes = measureBoxesRef.current;
    if (boxes.length === 0) return;

    const maxRenderedMeasure = boxes[boxes.length - 1].measureNum;
    const lookaheadTarget = Math.min(piece.totalMeasures, activeMeasure + 4);

    if (lookaheadTarget > maxRenderedMeasure) {
      let guard = 0;
      while (!osmd.IncrementalRenderingComplete && guard < 10) {
        const res = osmd.renderNext({ measures: INCREMENTAL_BATCH_MEASURES });
        guard++;
        if (res.done) break;
        const lastGm = res.lastRenderedMeasure?.[0];
        const latestMeasure =
          lastGm ? osmd.Sheet.SourceMeasures.indexOf(lastGm.parentSourceMeasure) + 1
            : maxRenderedMeasure + guard * INCREMENTAL_BATCH_MEASURES;
        if (latestMeasure >= lookaheadTarget) break;
      }
      rebuildDomIndex();
    }
  }, [activeMeasure, isLoadingScore, piece.totalMeasures, rebuildDomIndex]);

  useEffect(() => {
    if (!reading) return;
    const reader = reading.reader;
    reader.current = {
      turn(direction) {
        const boxes = measureBoxesRef.current;
        const current = boxes.find((box) => box.measureNum === activeMeasure);
        if (!current) return;
        if (direction < 0) {
          const previousRow = boxes.findLast((box) => box.top < current.top - 28);
          const previousStart = previousRow && boxes.find((box) => Math.abs(box.top - previousRow.top) < 28);
          if (previousStart) onJumpToMeasure(previousStart.measureNum);
          else if (activeMeasure > 1) onJumpToMeasure(1);
          return;
        }
        let next = boxes.find((box) => box.top > current.top + 28);
        const osmd = osmdInstanceRef.current;
        if (!next && osmd && !osmd.IncrementalRenderingComplete) {
          osmd.renderNext({ measures: INCREMENTAL_BATCH_MEASURES });
          rebuildDomIndex();
          next = measureBoxesRef.current.find((box) => box.top > current.top + 28);
        }
        if (next) onJumpToMeasure(next.measureNum);
      },
    };
    return () => { reader.current = null; };
  }, [activeMeasure, onJumpToMeasure, reading, rebuildDomIndex]);

  useEffect(() => {
    if (!reading) return;
    const current = measureBoxes.find((box) => box.measureNum === activeMeasure);
    reading.onNextAvailable(Boolean(current && (
      !renderProgress.done || measureBoxes.some((box) => box.top > current.top + 28)
    )));
  }, [activeMeasure, measureBoxes, reading, renderProgress.done]);

  // Compute exact pixel coordinates for the live playhead column
  const playheadRect = useMemo(() => {
    if (measureBoxes.length === 0) return null;
    const clampedBeat = Math.max(0, playheadBeat);
    const mNum = activeMeasure > 0 ? activeMeasure : measureAtBeat(piece, clampedBeat);
    const timing = measureTiming(piece, mNum);
    const timeBeats = timing.endBeat - timing.startBeat;
    const beatOffsetInMeasure = Math.max(0, Math.min(timeBeats, clampedBeat - timing.startBeat));

    // Match the exact measure box; never jump ahead to the last rendered measure if mNum isn't ready yet
    const box = measureBoxes.find((b) => b.measureNum === mNum) ?? null;
    if (!box) return null;

    const x = interpolatePlayheadX(box, beatOffsetInMeasure, timeBeats);
    return {
      x,
      top: Math.max(0, box.top - 8),
      height: box.height + 16,
      measureNum: box.measureNum,
    };
  }, [activeMeasure, measureBoxes, piece, playheadBeat]);

  // Smooth auto-follow scrolling in Page Mode (vertical) and Strip Mode (horizontal)
  useEffect(() => {
    const container = scrollRef.current;
    if (!container || !playheadRect) return;
    if (reading) {
      container.scrollTo({ top: Math.max(0, playheadRect.top - 8), behavior: 'instant' });
      return;
    }
    const animate = !compactPractice && !matchMedia('(prefers-reduced-motion: reduce)').matches;

    const beatChanged =
      Math.abs(lastFollowBeatRef.current - playheadBeat) > 0.001 ||
      lastFollowLayoutRef.current !== layoutMode;
    if (!beatChanged && !compactPractice) return;
    lastFollowBeatRef.current = playheadBeat;
    lastFollowLayoutRef.current = layoutMode;

    if (layoutMode === 'strip') {
      const viewW = container.clientWidth;
      const currentLeft = container.scrollLeft;
      const leadRatio = isFullScreen ? 0.26 : 0.3;
      const targetLeft = Math.max(0, playheadRect.x - viewW * leadRatio);

      if (continuousFollow) {
        if (playheadRect.x > viewW * leadRatio || currentLeft > 0) {
          container.scrollLeft = targetLeft;
        }
        return;
      }

      if (playheadRect.x < currentLeft + 44 || playheadRect.x > currentLeft + viewW * 0.72) {
        container.scrollTo({
          left: targetLeft,
          behavior: animate && isPracticing ? 'smooth' : 'instant',
        });
      }
      return;
    }

    // Page mode vertical follow
    const sysTop = playheadRect.top;
    const sysBottom = playheadRect.top + playheadRect.height;
    const viewTop = container.scrollTop;
    const viewBottom = viewTop + container.clientHeight;

    const outOfComfortZone = sysTop < viewTop + 28 || sysBottom > viewBottom - 28;
    const systemRowChanged = Math.abs(lastScrolledTopRef.current - sysTop) > 24;

    if (outOfComfortZone || (systemRowChanged && (isPracticing || isPlayingPiece))) {
      if (outOfComfortZone) {
        const targetTop = Math.max(
          0,
          sysTop - Math.max(24, (container.clientHeight - playheadRect.height) * 0.32)
        );
        container.scrollTo({
          top: targetTop,
          behavior: animate && (isPracticing || isPlayingPiece) ? 'smooth' : 'instant',
        });
      }
      lastScrolledTopRef.current = sysTop;
    }
  }, [
    compactPractice,
    continuousFollow,
    isFullScreen,
    isPlayingPiece,
    isPracticing,
    layoutMode,
    playheadBeat,
    playheadRect,
    reading,
  ]);

  // Delegated click handler on OSMD SVG:
  // 1) Pick on Staff mode -> select section start/end measure
  // 2) Edit Sheet mode -> tap individual notehead to audition & edit (empty space clears selection)
  // 3) Default mode -> tap anywhere on a measure bar to jump the playhead there
  const handleOsmdClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as Element | null;
      if (!target) return;

      const findHitMeasureBox = (): IndexedMeasureBox | null => {
        const host = osmdHostRef.current;
        if (!host) return null;
        const rect = host.getBoundingClientRect();
        const clickX = e.clientX - rect.left;
        const clickY = e.clientY - rect.top;

        // Direct hit within measure bounds (with touch-friendly padding)
        let bestBox: IndexedMeasureBox | null = null;
        let bestDist = Infinity;
        for (const b of measureBoxesRef.current) {
          if (
            clickX >= b.left - 8 &&
            clickX <= b.left + b.width + 8 &&
            clickY >= b.top - 18 &&
            clickY <= b.top + b.height + 18
          ) {
            const centerX = b.left + b.width / 2;
            const dist = Math.abs(clickX - centerX);
            if (dist < bestDist) {
              bestDist = dist;
              bestBox = b;
            }
          }
        }
        if (bestBox) return bestBox;

        // Generous fallback: nearest bar on the same staff row within 28px horizontally
        for (const b of measureBoxesRef.current) {
          if (clickY >= b.top - 24 && clickY <= b.top + b.height + 24) {
            const dx =
              clickX < b.left
                ? b.left - clickX
                : clickX > b.left + b.width
                  ? clickX - (b.left + b.width)
                  : 0;
            if (dx <= 28 && dx < bestDist) {
              bestDist = dx;
              bestBox = b;
            }
          }
        }
        return bestBox;
      };

      // 1. Pick on Staff mode
      if (pickingSectionStep) {
        const hitBox = findHitMeasureBox();
        if (hitBox) {
          onPickSectionMeasure(hitBox.measureNum);
        }
        return;
      }

      // 2. Edit Sheet mode: tap individual noteheads to audition/edit
      if (isEditMode) {
        const noteEl = target.closest<SVGElement>('[data-score-note-id]');
        if (noteEl?.dataset.scoreNoteId) {
          const noteId = noteEl.dataset.scoreNoteId;
          const found = piece.notes.find((n) => n.id === noteId);
          if (found) {
            setSelectedNoteId((curr) => (curr === noteId ? null : noteId));
            onAuditionNote(clampMidi(found.midi + transposeSemitones));
            return;
          }
        }
        setSelectedNoteId(null);
        setSelectedNoteBox(null);
        return;
      }

      // 3. Default mode: tap anywhere on a bar to jump there
      const hitBox = findHitMeasureBox();
      if (hitBox) {
        onJumpToMeasure(hitBox.measureNum);
      }
    },
    [
      isEditMode,
      onAuditionNote,
      onJumpToMeasure,
      onPickSectionMeasure,
      pickingSectionStep,
      piece.notes,
      transposeSemitones,
    ]
  );

  const handleRenderRemaining = useCallback(() => {
    const osmd = osmdInstanceRef.current;
    if (!osmd || osmd.IncrementalRenderingComplete) return;
    osmd.renderRemaining();
  }, []);

  const heatmapByMeasure = useMemo(() => new Map(heatmap?.map(row => [row.measure, row])), [heatmap]);
  const isDark = theme === 'dark';
  const effectiveBpm = Math.round(piece.bpm * tempoScale);

  // Group section-highlighted measures into continuous horizontal bands per system row
  const sectionBands = useMemo(() => {
    if (!sectionEnabled || measureBoxes.length === 0) return [];
    const inSection = measureBoxes.filter(
      (b) => b.measureNum >= loopStartMeasure && b.measureNum <= loopEndMeasure
    );
    if (inSection.length === 0) return [];

    const bands: Array<{
      key: string;
      left: number;
      top: number;
      width: number;
      height: number;
      isFirst: boolean;
    }> = [];

    for (const box of inSection) {
      const prev = bands[bands.length - 1];
      const sameRow = prev && Math.abs(prev.top - box.top) < 38 && box.left >= prev.left;
      if (sameRow && prev) {
        const right = Math.max(prev.left + prev.width, box.left + box.width);
        const top = Math.min(prev.top, box.top);
        const bottom = Math.max(prev.top + prev.height, box.top + box.height);
        prev.width = right - prev.left;
        prev.top = top;
        prev.height = bottom - top;
      } else {
        bands.push({
          key: `band-${box.measureNum}`,
          left: box.left,
          top: box.top,
          width: box.width,
          height: box.height,
          isFirst: bands.length === 0,
        });
      }
    }
    return bands;
  }, [loopEndMeasure, loopStartMeasure, measureBoxes, sectionEnabled]);

  const renderEditSheetSwitch = (isFullScreenBar: boolean) => (
    <button
      type="button"
      role="switch"
      aria-checked={isEditMode}
      onClick={handleToggleEditMode}
      title={
        isEditMode
          ? 'Sheet editing is on — tap notes to edit pitch, octave, hand, or delete'
          : 'Turn on sheet editing to adjust note pitch, octave, hand, or delete notes'
      }
      className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500/60 ${
        isFullScreenBar ? 'min-h-[40px]' : 'min-h-[36px]'
      } ${
        isEditMode
          ? 'border-amber-400 bg-amber-50 text-amber-900 hover:bg-amber-100/80 dark:border-amber-400/70 dark:bg-amber-500/15 dark:text-amber-200 dark:hover:bg-amber-500/25'
          : 'border-slate-300 bg-white text-slate-700 hover:border-slate-400 hover:text-slate-950 dark:border-[#2a3347] dark:bg-[#151b28] dark:text-slate-200 dark:hover:border-slate-500 dark:hover:text-white'
      }`}
    >
      <Pencil className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>Edit Sheet</span>
      <span
        aria-hidden="true"
        className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition-colors duration-150 ${
          isEditMode ? 'bg-amber-500 dark:bg-amber-400' : 'bg-slate-300 dark:bg-slate-600'
        }`}
      >
        <span
          className={`h-3 w-3 rounded-full shadow-xs transition-transform duration-150 ${
            isEditMode
              ? 'translate-x-3 bg-white dark:bg-slate-950'
              : 'translate-x-0 bg-white'
          }`}
        />
      </span>
    </button>
  );

  const renderLiveFeedbackBar = (isFullScreenBar: boolean) => {
    if (!liveStepFeedback) return null;
    const {
      measure,
      beat,
      totalNotesInStep,
      matchedNotes,
      remainingNotes,
      wrongMidiOnStep,
      lastOutcome,
    } = liveStepFeedback;
    const beatDisplay = Number.isInteger(beat) ? String(beat) : beat.toFixed(1);
    const matchedUniqueNames = Array.from(new Set(matchedNotes.map((n) => n.midi))).map(
      midiToNoteName
    );
    const remainingUnique = Array.from(
      new Map(remainingNotes.map((n) => [n.midi, n])).values()
    );
    const wrongNames = wrongMidiOnStep.map(midiToNoteName);

    const lastBeatDisplay = lastOutcome
      ? Number.isInteger(lastOutcome.beat)
        ? String(lastOutcome.beat)
        : lastOutcome.beat.toFixed(1)
      : '';

    return (
      <div
        role="status"
        aria-live="polite"
        aria-label="Live chord progress and note feedback"
        className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5 text-xs ${
          isFullScreenBar
            ? 'border-b border-slate-200 bg-slate-50/95 px-3 py-2 sm:px-5 dark:border-[#1f2636] dark:bg-[#0d111a]'
            : 'mb-2.5 rounded-xl border border-slate-200 bg-slate-50/90 px-3.5 py-2 dark:border-[#232b3d] dark:bg-[#0d1017]'
        }`}
      >
        {/* Active Beat: Position, Matched Notes (Green), Remaining Expected (Sky/Violet), Wrong Notes (Red) */}
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
          <span className="font-mono font-semibold tabular-nums text-slate-700 dark:text-slate-200">
            M{measure} · B{beatDisplay}
            {totalNotesInStep > 1 ? ` (${matchedNotes.length}/${totalNotesInStep})` : ''}
          </span>

          {matchedUniqueNames.length > 0 && (
            <>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                ·
              </span>
              <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                ✓ {matchedUniqueNames.join(' ')}
              </span>
            </>
          )}

          {remainingUnique.length > 0 && (
            <>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                ·
              </span>
              <span className="inline-flex flex-wrap items-center gap-1.5 font-mono">
                <span className="font-sans font-medium text-slate-500 dark:text-slate-400">
                  Next:
                </span>
                {remainingUnique.map((n) => (
                  <span
                    key={n.id}
                    className={`font-semibold ${
                      n.hand === 'rh'
                        ? 'text-sky-700 dark:text-sky-300'
                        : 'text-violet-700 dark:text-violet-300'
                    }`}
                  >
                    {midiToNoteName(n.midi)}
                  </span>
                ))}
              </span>
            </>
          )}

          {wrongNames.length > 0 && (
            <>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                ·
              </span>
              <span className="font-mono font-semibold text-rose-700 dark:text-rose-400">
                ✗ Wrong: {wrongNames.join(' ')}
              </span>
            </>
          )}
        </div>

        {/* Last Settled Beat Summary (Partial Green/Red Feedback for Flow-Through & Completed Chords) */}
        {lastOutcome && (
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] tabular-nums">
            <span className="font-sans font-medium text-slate-500 dark:text-slate-400">
              Prev M{lastOutcome.measure}·B{lastBeatDisplay}:
            </span>
            {lastOutcome.matchedMidi.length > 0 && (
              <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                ✓ {lastOutcome.matchedMidi.map(midiToNoteName).join(' ')}
              </span>
            )}
            {lastOutcome.missedMidi.length > 0 && (
              <span className="font-semibold text-rose-700 dark:text-rose-400">
                ✗ Missed {lastOutcome.missedMidi.map(midiToNoteName).join(' ')}
              </span>
            )}
            {lastOutcome.wrongMidi.length > 0 && (
              <span className="text-rose-600 dark:text-rose-300">
                (played {lastOutcome.wrongMidi.map(midiToNoteName).join(' ')})
              </span>
            )}
          </div>
        )}
      </div>
    );
  };

  const FullscreenScoreOptions = compactFullscreen ? 'div' : 'details';
  const exitFullscreenButton = (
    <button
      type="button"
      onClick={exitFullScreen}
      className="inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 transition-colors hover:border-slate-400 hover:bg-slate-50 sm:pointer-fine:min-h-10 dark:border-[#2a3347] dark:bg-[#151b28] dark:text-slate-100 dark:hover:bg-[#1c2436]"
    >
      <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
      {compactFullscreen ? 'Exit full screen' : 'Exit'}
    </button>
  );

  return (
    <section
      ref={containerRef}
      aria-label={reading ? 'Engraved sheet music' : 'Live interactive engraved grand staff sheet music'}
      className={
        isFullScreen
          ? 'fixed inset-0 z-50 flex flex-col bg-[#f8f7f2] pr-[env(safe-area-inset-right,0px)] pb-[env(safe-area-inset-bottom,0px)] pl-[env(safe-area-inset-left,0px)] dark:bg-[#0b0e15]'
          : reading ? 'flex h-full min-h-0 min-w-0 flex-col'
          : 'rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs sm:p-4 dark:border-[#232b3d] dark:bg-[#11151e] dark:shadow-none'
      }
    >
      {!reading && (isFullScreen ? (
        <header className="relative z-20 flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white/95 px-3 pt-[max(0.5rem,env(safe-area-inset-top,0px))] pb-2 backdrop-blur-sm sm:px-5 dark:border-[#1f2636] dark:bg-[#11151e]/95">
          {!compactFullscreen && (
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
              <h2 className="truncate text-sm font-semibold text-slate-900 sm:text-base dark:text-slate-100">
                {piece.title}
              </h2>
              <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                {piece.keySignatureLabel}
                {transposeSemitones !== 0
                  ? ` (${transposeSemitones > 0 ? '+' : ''}${transposeSemitones} st)`
                  : ''}{' '}
                · {piece.timeSignatureBeats}/{piece.timeSignatureBeatType} · M{activeMeasure}/
                {piece.totalMeasures}
                {isPracticingActive && practiceMode === 'tempo' && countInBeat === 0
                  ? ` · Beat ${Math.floor(beatInMeasure(piece, playheadBeat) + 1e-7)}` : ''}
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
          )}

          <div className={compactFullscreen ? 'flex w-full items-center gap-1.5' : 'flex flex-wrap items-center gap-1.5 sm:gap-2'}>
            <button
              type="button"
              onClick={onTogglePractice}
              className={`inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors sm:pointer-fine:min-h-10 ${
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
              className={`inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors sm:pointer-fine:min-h-10 ${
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
                  {compactFullscreen ? 'Play' : playPieceLabel}
                </>
              )}
            </button>

            <FullscreenMore compactFullscreen={compactFullscreen} disclosure={moreControlsRef}>
              {compactFullscreen && (
                <div className="flex w-full min-w-0 items-center justify-between gap-2">
                  <h2 className="line-clamp-2 text-sm font-semibold">{piece.title}</h2>
                  {exitFullscreenButton}
                </div>
              )}
              <PracticeNavigationControls
                {...navigation}
                showMeasureJump={!compactFullscreen}
                active={isPracticingActive || isPlayingPiece}
                activeMeasure={activeMeasure}
                totalMeasures={sectionEnabled ? loopEndMeasure : piece.totalMeasures}
                piece={piece}
                onJumpToMeasure={onJumpToMeasure}
              />

              <PracticeToolbar mode={practiceMode} onChangeMode={onChangePracticeMode} />

              {/* Quick Wait Policy Switcher in Full-Screen */}
              {practiceMode === 'wait' && (
                <div
                  role="group"
                  aria-label="Wait mode error behavior"
                  className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-0.5 dark:border-[#232b3d] dark:bg-[#0d1017]"
                >
                  {(
                    [
                      ['flow', 'Flow'],
                      ['strict', 'Strict'],
                    ] as Array<[WaitPolicy, string]>
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={waitPolicy === id}
                      onClick={() => onChangeWaitPolicy(id)}
                      className={`min-h-[34px] whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                        waitPolicy === id
                          ? id === 'flow'
                            ? 'bg-white text-emerald-700 shadow-xs dark:bg-emerald-500/20 dark:text-emerald-200 dark:shadow-none'
                            : 'bg-white text-amber-700 shadow-xs dark:bg-amber-500/20 dark:text-amber-200 dark:shadow-none'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}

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
                className={`inline-flex min-h-[40px] items-center gap-1 whitespace-nowrap rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                  loopEnabled
                    ? 'border-sky-500 bg-sky-50 text-sky-800 dark:border-sky-400 dark:bg-sky-500/20 dark:text-sky-200'
                    : 'border-slate-300 bg-white text-slate-600 hover:text-slate-900 dark:border-[#2a3347] dark:bg-[#151b28] dark:text-slate-400'
                }`}
              >
                <Repeat className="h-3.5 w-3.5" aria-hidden="true" />
                Loop
              </button>

              <div className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1 dark:border-[#232b3d] dark:bg-[#0d1017]">
                <input
                  type="range"
                  aria-label="Full screen tempo speed"
                  min={0.4}
                  max={1.25}
                  step={0.05}
                  value={tempoScale}
                  onChange={(e) => onChangeTempoScale(parseFloat(e.target.value))}
                  className="studio-slider w-20"
                />
                <span className="font-mono text-[11px] font-semibold tabular-nums text-sky-700 dark:text-sky-300">
                  {Math.round(tempoScale * 100)}% ({effectiveBpm})
                </span>
              </div>

              <FullscreenScoreOptions className={compactFullscreen ? 'w-full' : 'relative z-10'}>
                {!compactFullscreen && (
                  <summary className="min-h-10 cursor-pointer rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold dark:border-[#2a3347]">
                    Score options
                  </summary>
                )}
                <div className={compactFullscreen
                  ? 'flex flex-wrap items-center gap-2'
                  : 'absolute right-0 top-full flex w-40 flex-col items-start gap-2 rounded-xl border border-slate-300 bg-white p-2 shadow-md dark:border-[#2a3347] dark:bg-[#11151e]'}>
                  {/* Page / Strip Toggle */}
                  <div
                    role="group"
                    aria-label="Score layout mode"
                    className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-0.5 dark:border-[#232b3d] dark:bg-[#0d1017]"
                  >
                    <button
                      type="button"
                      aria-pressed={layoutMode === 'page'}
                      onClick={() => setLayoutMode('page')}
                      className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                        layoutMode === 'page'
                          ? 'bg-white text-slate-950 shadow-xs dark:bg-[#1c2436] dark:text-slate-100 dark:shadow-none'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                      }`}
                    >
                      <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                      Page
                    </button>
                    <button
                      type="button"
                      aria-pressed={layoutMode === 'strip'}
                      onClick={() => setLayoutMode('strip')}
                      className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                        layoutMode === 'strip'
                          ? 'bg-white text-slate-950 shadow-xs dark:bg-[#1c2436] dark:text-slate-100 dark:shadow-none'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                      }`}
                    >
                      <GalleryHorizontalEnd className="h-3.5 w-3.5" aria-hidden="true" />
                      Strip
                    </button>
                  </div>
                  {/* Zoom Controls */}
                  <div className="inline-flex items-center rounded-xl border border-slate-200 bg-white dark:border-[#2a3347] dark:bg-[#151b28]">
                    <button
                      type="button"
                      onClick={() => setZoomScale((z) => Math.max(0.55, Number((z - 0.1).toFixed(2))))}
                      aria-label="Zoom out sheet music"
                      className="inline-flex min-h-[38px] min-w-[36px] items-center justify-center text-slate-600 hover:text-slate-950 dark:text-slate-300 dark:hover:text-white"
                    >
                      <ZoomOut className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <span className="px-1 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                      {Math.round(effectiveZoom * 100)}%
                    </span>
                    <button
                      type="button"
                      onClick={() => setZoomScale((z) => Math.min(1.35, Number((z + 0.1).toFixed(2))))}
                      aria-label="Zoom in sheet music"
                      className="inline-flex min-h-[38px] min-w-[36px] items-center justify-center text-slate-600 hover:text-slate-950 dark:text-slate-300 dark:hover:text-white"
                    >
                      <ZoomIn className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>

                  {renderEditSheetSwitch(true)}
                </div>
              </FullscreenScoreOptions>

              {!compactFullscreen && exitFullscreenButton}
            </FullscreenMore>
          </div>
          {compactFullscreen && countInBeat > 0 && (
            <span className="font-mono text-xs font-bold text-amber-700 dark:text-amber-400">
              Count-in: {countInBeat}
            </span>
          )}
        </header>
      ) : (
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Engraved Grand Staff
            </h2>
            <p
              hidden={compactPractice}
              className={`text-xs ${
                isEditMode
                  ? 'font-medium text-amber-700 dark:text-amber-300'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              {pickingSectionStep === 'start'
                ? 'Tap the first measure of your section on the sheet below.'
                : pickingSectionStep === 'end'
                  ? `Start set to M${loopStartMeasure} — tap the ending measure on the sheet.`
                  : isEditMode
                    ? 'Edit mode active — tap any notehead to audition or fine-tune'
                    : 'Tap anywhere on a bar to jump · Turn on Edit Sheet to fine-tune notes'}
            </p>
          </div>

          <div className={`flex flex-wrap items-center gap-2 ${compactPractice ? '[&>*:not(:last-child)]:hidden' : ''}`}>
            {/* Page vs Strip (Both powered natively by OSMD v3) */}
            <div
              role="group"
              aria-label="Score view layout"
              className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-0.5 dark:border-[#232b3d] dark:bg-[#0d1017]"
            >
              <button
                type="button"
                aria-pressed={layoutMode === 'page'}
                onClick={() => setLayoutMode('page')}
                className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                  layoutMode === 'page'
                    ? 'bg-white text-slate-950 shadow-xs dark:bg-[#1c2436] dark:text-slate-100 dark:shadow-none'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                Page
              </button>
              <button
                type="button"
                aria-pressed={layoutMode === 'strip'}
                onClick={() => setLayoutMode('strip')}
                className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                  layoutMode === 'strip'
                    ? 'bg-white text-slate-950 shadow-xs dark:bg-[#1c2436] dark:text-slate-100 dark:shadow-none'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                <GalleryHorizontalEnd className="h-3.5 w-3.5" aria-hidden="true" />
                Strip
              </button>
            </div>

            {renderEditSheetSwitch(false)}

            {/* Section Slice Focus toggle (uses OSMD drawFromMeasureNumber / drawUpToMeasureNumber) */}
            {sectionEnabled && (
              <button
                type="button"
                aria-pressed={focusSectionOnly}
                onClick={onToggleFocusSectionOnly}
                title="Show only the selected section measures in OSMD"
                className={`inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-xl border px-2.5 py-1 text-xs font-semibold transition-colors ${
                  focusSectionOnly
                    ? 'border-sky-500 bg-sky-50 text-sky-800 dark:border-sky-400 dark:bg-sky-500/20 dark:text-sky-200'
                    : 'border-slate-300 bg-white text-slate-700 hover:border-slate-400 dark:border-[#2a3347] dark:bg-[#151b28] dark:text-slate-300'
                }`}
              >
                <Focus className="h-3.5 w-3.5" aria-hidden="true" />
                Focus M{loopStartMeasure}–M{loopEndMeasure}
              </button>
            )}

            {/* Transpose (-6 to +6 semitones via OSMD IntervalTransposeCalculator) */}
            <div className="inline-flex items-center rounded-xl border border-slate-200 bg-white dark:border-[#2a3347] dark:bg-[#151b28]">
              <button
                type="button"
                onClick={() => onChangeTranspose(Math.max(-6, transposeSemitones - 1))}
                disabled={transposeSemitones <= -6}
                aria-label="Transpose down one semitone"
                className="inline-flex min-h-[36px] min-w-[30px] items-center justify-center text-xs font-semibold text-slate-600 hover:text-slate-950 disabled:opacity-35 dark:text-slate-300 dark:hover:text-white"
              >
                −
              </button>
              <button
                type="button"
                onClick={() => onChangeTranspose(0)}
                title="Click to reset transposition to original key"
                className="px-1.5 font-mono text-[11px] font-medium tabular-nums text-slate-600 hover:text-sky-700 dark:text-slate-300 dark:hover:text-sky-300"
              >
                {transposeSemitones === 0
                  ? 'Key 0'
                  : `Key ${transposeSemitones > 0 ? '+' : ''}${transposeSemitones}`}
              </button>
              <button
                type="button"
                onClick={() => onChangeTranspose(Math.min(6, transposeSemitones + 1))}
                disabled={transposeSemitones >= 6}
                aria-label="Transpose up one semitone"
                className="inline-flex min-h-[36px] min-w-[30px] items-center justify-center text-xs font-semibold text-slate-600 hover:text-slate-950 disabled:opacity-35 dark:text-slate-300 dark:hover:text-white"
              >
                +
              </button>
            </div>

            {/* Zoom */}
            <div className="inline-flex items-center rounded-xl border border-slate-200 bg-white dark:border-[#2a3347] dark:bg-[#151b28]">
              <button
                type="button"
                onClick={() => setZoomScale((z) => Math.max(0.55, Number((z - 0.1).toFixed(2))))}
                aria-label="Zoom out sheet music"
                className="inline-flex min-h-[36px] min-w-[34px] items-center justify-center text-slate-600 hover:text-slate-950 dark:text-slate-300 dark:hover:text-white"
              >
                <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <span className="px-1 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                {Math.round(zoomScale * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoomScale((z) => Math.min(1.4, Number((z + 0.1).toFixed(2))))}
                aria-label="Zoom in sheet music"
                className="inline-flex min-h-[36px] min-w-[34px] items-center justify-center text-slate-600 hover:text-slate-950 dark:text-slate-300 dark:hover:text-white"
              >
                <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            {/* Dual-Coded Semantic Legend */}
            <div className="hidden items-center gap-2.5 text-xs text-slate-500 xl:flex dark:text-slate-400">
              <span className="font-medium text-emerald-700 dark:text-emerald-400">✓ Hit</span>
              <span aria-hidden="true">·</span>
              <span className="font-medium text-amber-700 dark:text-amber-400">◂▸ Timing</span>
              <span aria-hidden="true">·</span>
              <span className="font-medium text-rose-700 dark:text-rose-400">− Missed</span>
            </div>

            <button
              type="button"
              onClick={enterFullScreen}
              className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:border-sky-500 hover:text-sky-700 dark:border-[#2a3347] dark:bg-[#151b28] dark:text-slate-200 dark:hover:border-sky-400 dark:hover:text-sky-300"
              title="Expand engraved sheet music to full screen"
            >
              <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
              Full Screen
            </button>
          </div>
        </div>
      ))}

      {!reading && !isFullScreen && !compactPractice && isPracticingActive && practiceMode === 'tempo' && (
        <p className="mb-2 text-sm font-semibold text-slate-700 dark:text-slate-200">
          {countInBeat > 0
            ? `Count-in: ${countInBeat}`
            : `Measure ${activeMeasure} · Beat ${Math.floor(beatInMeasure(piece, playheadBeat) + 1e-7)}`}
        </p>
      )}
      {!reading && renderLiveFeedbackBar(isFullScreen)}

      {/* Non-blocking Engraving Notice (e.g. fallback from malformed XML) */}
      {renderNotice && (
        <div className="mb-2.5 flex items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
          <span>{renderNotice}</span>
          <button
            type="button"
            onClick={() => setRenderNotice(null)}
            aria-label="Dismiss notice"
            className="shrink-0 text-amber-700 hover:text-amber-950 dark:text-amber-300"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Scrollable OSMD Engraved Sheet Paper Container */}
      <div
        ref={scrollRef}
        onClickCapture={() => {
          if (moreControlsRef.current?.open) moreControlsRef.current.open = false;
        }}
        className={
          reading ? 'studio-scroll relative min-h-0 flex-1 overflow-auto bg-[#fffefa] dark:bg-[#0b0e15]'
          : isFullScreen
            ? `studio-scroll relative min-h-0 flex-1 bg-[#fffefa] px-2 py-3 sm:px-6 dark:bg-[#0b0e15] ${
                isEditMode ? 'border-t-2 border-t-amber-400/80 dark:border-t-amber-500/60' : ''
              } ${
                layoutMode === 'page' ? 'overflow-y-auto overflow-x-hidden' : 'overflow-x-auto overflow-y-auto'
              }`
            : `studio-scroll relative rounded-xl border bg-[#fffefa] px-1.5 py-3 shadow-inner transition-colors sm:px-3 dark:bg-[#0b0e15] dark:shadow-none ${
                isEditMode
                  ? 'border-amber-400/80 dark:border-amber-500/50'
                  : 'border-slate-200 dark:border-[#1f2636]'
              } ${
                layoutMode === 'page'
                  ? `${compactPractice ? 'max-h-[225px]' : 'max-h-[560px]'} overflow-y-auto overflow-x-hidden`
                  : `${compactPractice ? 'max-h-[225px]' : 'max-h-[420px]'} overflow-x-auto overflow-y-auto`
              }`
        }
      >
        {/* Lightweight Loading State */}
        {isLoadingScore && (
          <div className="flex min-h-[260px] items-center justify-center gap-2.5 text-xs font-medium text-slate-500 dark:text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin text-sky-600 dark:text-sky-400" aria-hidden="true" />
            <span>Engraving sheet music…</span>
          </div>
        )}

        {/* OSMD SVG Canvas + Aligned Interactive Overlay Layer */}
        <div
          className={`relative ${layoutMode === 'strip' ? 'w-max min-w-full' : 'w-full'} ${
            pickingSectionStep ? 'cursor-crosshair' : !isEditMode ? 'cursor-pointer' : ''
          }`}
          onClick={standInk?.editing ? undefined : handleOsmdClick}
        >
          {/* OSMD Target Mount */}
          <div
            ref={osmdHostRef}
            className={`osmd-engraved-host select-none ${isLoadingScore ? 'opacity-0' : 'opacity-100 transition-opacity duration-150'}`}
          />

          {standInk?.visible && !isLoadingScore && measureBoxes
            .filter(box => standInk.editing || standInk.strokes.some(stroke =>
              stroke.anchor.kind === 'measure' && stroke.anchor.number === box.measureNum))
            .map(box => (
              <div
                key={box.measureNum}
                className={`absolute ${standInk.editing ? '' : 'pointer-events-none'}`}
                style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
              >
                <StandInkLayer ink={standInk} anchor={{ kind: 'measure', number: box.measureNum }} />
              </div>
            ))}

          {!reading && !isLoadingScore && measureBoxes.map(box => {
            const row = heatmapByMeasure.get(box.measureNum);
            const selected = box.measureNum === reviewMeasure;
            if (!row && !selected) return null;
            const accuracy = row ? practiceMeasureAccuracy(row) : undefined;
            return (
              <div key={box.measureNum}
                aria-hidden="true"
                data-heatmap-measure={box.measureNum}
                data-heatmap-selected={selected || undefined}
                data-heatmap-accuracy={accuracy}
                className={`pointer-events-none absolute rounded-md border-2 ${selected ? 'border-sky-600' : 'border-transparent'} ${accuracy === undefined
                  ? '' : accuracy < 65 ? 'bg-rose-500/20' : accuracy < 90 ? 'bg-amber-500/15' : 'bg-emerald-500/15'}`}
                style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
              />
            );
          })}

          {fingeringPins.map(({ note, left, top }) => (
            <span
              key={note.id}
              data-fingering-note={note.id}
              aria-label={`${midiToNoteName(note.midi)} · Finger ${note.finger}`}
              className="pointer-events-none absolute z-10 -translate-y-1/2 rounded bg-white/85 px-0.5 font-mono text-xs font-bold leading-none text-indigo-800 dark:bg-[#0b0e15]/90 dark:text-indigo-200"
              style={{ left, top }}
            >
              {note.finger}
            </span>
          ))}

          {/* 1. Active A–B Section Highlight Bands */}
          {!isLoadingScore &&
            sectionBands.map((band) => (
              <div
                key={band.key}
                aria-hidden="true"
                className="pointer-events-none absolute rounded-lg"
                style={{
                  left: Math.max(0, band.left - 3),
                  top: Math.max(0, band.top - 10),
                  width: band.width + 6,
                  height: band.height + 20,
                  backgroundColor: isDark
                    ? 'rgba(56, 189, 248, 0.09)'
                    : 'rgba(2, 132, 199, 0.07)',
                  border: `1px ${loopEnabled ? 'dashed' : 'solid'} ${
                    isDark ? 'rgba(56, 189, 248, 0.45)' : 'rgba(2, 132, 199, 0.38)'
                  }`,
                }}
              >
                {band.isFirst && (
                  <span
                    className="absolute -top-4 left-2 font-mono text-[10px] font-bold tracking-wide"
                    style={{ color: isDark ? '#38bdf8' : '#0284c7' }}
                  >
                    {loopEnabled ? 'LOOP' : 'SECTION'} M{loopStartMeasure}
                    {loopEndMeasure > loopStartMeasure ? `–M${loopEndMeasure}` : ''}
                  </span>
                )}
              </div>
            ))}

          {/* 2. Live 60fps Playhead Column */}
          {(!reading || reading.followCursor) && !isLoadingScore && playheadRect && (
            <div
              data-playhead-measure={playheadRect.measureNum}
              aria-hidden="true"
              className="pointer-events-none absolute"
              style={{
                left: playheadRect.x - 10,
                top: playheadRect.top,
                width: 20,
                height: playheadRect.height,
              }}
            >
              <div
                className="h-full w-full rounded-sm"
                style={{
                  backgroundColor: isDark
                    ? 'rgba(56, 189, 248, 0.16)'
                    : 'rgba(2, 132, 199, 0.13)',
                }}
              />
              <div
                className="absolute top-0 bottom-0 left-1/2 w-[2px] -translate-x-1/2"
                style={{
                  backgroundColor: isDark ? '#38bdf8' : '#0284c7',
                }}
              />
            </div>
          )}

          {/* 3. Amber Focus Ring around Tapped Notehead (Edit Sheet mode only) */}
          {!isLoadingScore && isEditMode && selectedNoteBox && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute rounded-full border-2 border-amber-500"
              style={{
                left: selectedNoteBox.left,
                top: selectedNoteBox.top,
                width: selectedNoteBox.width,
                height: selectedNoteBox.height,
              }}
            />
          )}

          {/* 4. Interactive Measure Top Strips (Jump to Measure / Pick A–B Section) */}
          {!reading && !isLoadingScore &&
            measureBoxes.map((box) => {
              const isInSection =
                sectionEnabled &&
                box.measureNum >= loopStartMeasure &&
                box.measureNum <= loopEndMeasure;
              const isStartMarker =
                box.measureNum === measureAtBeat(piece, navigation.startMarkerBeat);
              return (
                <button
                  key={`m-hit-${box.measureNum}`}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (pickingSectionStep) {
                      onPickSectionMeasure(box.measureNum);
                    } else {
                      onJumpToMeasure(box.measureNum);
                    }
                  }}
                  aria-label={
                    pickingSectionStep
                      ? `Select measure ${box.measureNum} as section ${pickingSectionStep}`
                      : `Jump to measure ${box.measureNum}`
                  }
                  aria-current={isStartMarker ? 'location' : undefined}
                  title={
                    pickingSectionStep
                      ? `Tap to set M${box.measureNum} as section ${pickingSectionStep}`
                      : `Jump to measure M${box.measureNum}`
                  }
                  className={`absolute flex items-start justify-start rounded transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-600 ${
                    pickingSectionStep
                      ? 'cursor-crosshair border border-sky-400/50 bg-sky-500/10 hover:bg-sky-500/20'
                      : 'cursor-pointer hover:bg-sky-500/10'
                  }`}
                  style={{
                    left: box.left,
                    top: Math.max(0, box.top - 18),
                    width: Math.max(24, box.width),
                    height: pickingSectionStep ? box.height + 22 : 20,
                  }}
                >
                  <span
                    className={`px-1 font-mono text-[9px] leading-none font-semibold ${
                      isInSection || pickingSectionStep || isStartMarker
                        ? 'text-sky-700 dark:text-sky-300'
                        : 'text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    {isStartMarker ? `Start M${box.measureNum}` : `M${box.measureNum}`}
                  </span>
                </button>
              );
            })}
        </div>

        {/* Incremental Rendering Status Footer (Only visible while tail measures remain unrendered) */}
        {!isLoadingScore && !renderProgress.done && renderProgress.total > renderProgress.rendered && (
          <div className="mt-3 flex flex-wrap items-center justify-center gap-3 border-t border-slate-200/70 pt-2.5 text-xs text-slate-500 dark:border-[#1f2636] dark:text-slate-400">
            <span className="font-mono tabular-nums">
              Engraved {renderProgress.rendered} of {renderProgress.total} bars · Scroll to load more
            </span>
            <button
              type="button"
              onClick={handleRenderRemaining}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 transition-colors hover:border-sky-500 hover:text-sky-700 dark:border-[#2a3347] dark:bg-[#151b28] dark:text-slate-200 dark:hover:border-sky-400 dark:hover:text-sky-300"
            >
              Load All Bars
            </button>
          </div>
        )}
      </div>

      {!reading && Boolean(piece.scoreEdits?.length) && (
        <div className="flex flex-wrap items-center gap-2 px-3 py-1.5">
          <button
            type="button"
            onClick={onUndoScoreEdit}
            className="min-h-11 rounded-xl border border-slate-300 px-3 text-xs font-semibold dark:border-slate-600"
          >
            Undo edit
          </button>
          {piece.scoreEdits?.at(-1)?.kind !== 'restore' && (
            <button
              type="button"
              onClick={onRestoreScore}
              className="min-h-11 rounded-xl border border-slate-300 px-3 text-xs font-semibold dark:border-slate-600"
            >
              Restore original
            </button>
          )}
        </div>
      )}

      {isEditMode && !isLoadingScore && (
        <label className="flex min-h-11 flex-wrap items-center gap-2 px-2 text-sm">
          Select a note in measure {activeMeasure}
          <select className="min-h-11 rounded-lg border border-slate-300 bg-white px-2 dark:border-slate-700 dark:bg-[#11151e]"
            value={selectedNote?.measure === activeMeasure ? selectedNote.id : ''}
            onChange={(event) => setSelectedNoteId(event.target.value || null)}>
            <option value="">Choose a note</option>
            {piece.notes.filter(note => note.measure === activeMeasure).map(note => (
              <option key={note.id} value={note.id}>{midiToNoteName(note.midi)} · Beat {note.beat} · {note.hand === 'rh' ? 'Right' : 'Left'}</option>
            ))}
          </select>
        </label>
      )}

      {/* Edit Sheet Mode Prompt (when Edit Sheet is on and no notehead is selected yet) */}
      {isEditMode && !selectedNote && !isLoadingScore && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2 border border-amber-300/80 bg-amber-50/75 px-3.5 py-2 text-xs text-amber-950 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-100 ${
            isFullScreen ? 'mx-3 my-2 rounded-xl sm:mx-6' : 'mt-3 rounded-xl'
          }`}
        >
          <span className="inline-flex items-center gap-1.5">
            <Pencil className="h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
            <span>
              <strong>Sheet Editing On</strong> — tap a notehead to add fingering or edit the note.
            </span>
          </span>
          <button
            type="button"
            onClick={handleToggleEditMode}
            className="inline-flex min-h-[32px] items-center rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-xs font-semibold text-amber-900 transition-colors hover:border-amber-500 dark:border-amber-500/40 dark:bg-[#151b28] dark:text-amber-200"
          >
            Done
          </button>
        </div>
      )}

      {/* Inline Quick-Fix Note Editor Bar (shown when Edit Sheet is on and user taps a notehead) */}
      {isEditMode && selectedNote && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2.5 border border-amber-300 bg-amber-50/90 px-3.5 py-2.5 text-xs dark:border-amber-500/40 dark:bg-amber-500/10 ${
            isFullScreen ? 'mx-3 my-2 rounded-xl sm:mx-6' : 'mt-3 rounded-xl'
          }`}
        >
          <div className="flex flex-wrap items-center gap-2 text-amber-950 dark:text-amber-100">
            <span className="font-semibold">Quick-Fix Note:</span>
            <span className="font-mono font-bold">
              {midiToNoteName(selectedNote.midi)}
            </span>
            {transposeSemitones !== 0 && (
              <span className="font-mono text-amber-800 dark:text-amber-200">
                (sounds {midiToNoteName(clampMidi(selectedNote.midi + transposeSemitones))})
              </span>
            )}
            <span aria-hidden="true">·</span>
            <span className="font-mono">
              M{selectedNote.measure}, beat {selectedNote.beat}
            </span>
            <span aria-hidden="true">·</span>
            <span>{selectedNote.hand === 'rh' ? 'Right Hand' : 'Left Hand'}</span>
          </div>

          <label className="flex min-h-11 items-center gap-2">
            Finger number
            <select
              aria-label="Finger number"
              value={selectedNote.finger ?? ''}
              onChange={(event) => onSetFingering(selectedNote.id, event.target.value ? Number(event.target.value) as FingerNumber : null)}
              className="min-h-11 rounded-lg border border-amber-300 bg-white px-2 dark:border-amber-600 dark:bg-[#11151e]"
            >
              <option value="">None</option>
              {[1, 2, 3, 4, 5].map(finger => <option key={finger} value={finger}>{finger}</option>)}
            </select>
          </label>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                const nextMidi = clampMidi(selectedNote.midi - 1);
                onUpdateNote(selectedNote.id, { midi: nextMidi });
                onAuditionNote(clampMidi(nextMidi + transposeSemitones));
              }}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1 font-medium text-slate-800 hover:border-amber-500 dark:border-amber-500/40 dark:bg-[#151b28] dark:text-slate-100"
            >
              <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
              -1 st
            </button>
            <button
              type="button"
              onClick={() => {
                const nextMidi = clampMidi(selectedNote.midi + 1);
                onUpdateNote(selectedNote.id, { midi: nextMidi });
                onAuditionNote(clampMidi(nextMidi + transposeSemitones));
              }}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-amber-300 bg-white px-2.5 py-1 font-medium text-slate-800 hover:border-amber-500 dark:border-amber-500/40 dark:bg-[#151b28] dark:text-slate-100"
            >
              <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
              +1 st
            </button>
            <button
              type="button"
              onClick={() => {
                const nextMidi = clampMidi(selectedNote.midi - 12);
                onUpdateNote(selectedNote.id, { midi: nextMidi });
                onAuditionNote(clampMidi(nextMidi + transposeSemitones));
              }}
              className="inline-flex min-h-[36px] items-center rounded-lg border border-amber-300 bg-white px-2.5 py-1 font-medium text-slate-800 hover:border-amber-500 dark:border-amber-500/40 dark:bg-[#151b28] dark:text-slate-100"
            >
              -1 Oct
            </button>
            <button
              type="button"
              onClick={() => {
                const nextMidi = clampMidi(selectedNote.midi + 12);
                onUpdateNote(selectedNote.id, { midi: nextMidi });
                onAuditionNote(clampMidi(nextMidi + transposeSemitones));
              }}
              className="inline-flex min-h-[36px] items-center rounded-lg border border-amber-300 bg-white px-2.5 py-1 font-medium text-slate-800 hover:border-amber-500 dark:border-amber-500/40 dark:bg-[#151b28] dark:text-slate-100"
            >
              +1 Oct
            </button>
            <button
              type="button"
              onClick={() =>
                onUpdateNote(selectedNote.id, {
                  hand: selectedNote.hand === 'rh' ? 'lh' : 'rh',
                })
              }
              className="inline-flex min-h-[36px] items-center rounded-lg border border-amber-300 bg-white px-2.5 py-1 font-medium text-slate-800 hover:border-amber-500 dark:border-amber-500/40 dark:bg-[#151b28] dark:text-slate-100"
            >
              Move to {selectedNote.hand === 'rh' ? 'LH' : 'RH'}
            </button>
            <button
              type="button"
              onClick={() => {
                onDeleteNote(selectedNote.id);
                setSelectedNoteId(null);
              }}
              className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-rose-300 bg-white px-2.5 py-1 font-medium text-rose-700 hover:bg-rose-50 dark:border-rose-500/40 dark:bg-[#151b28] dark:text-rose-300"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Delete
            </button>
            <button
              type="button"
              onClick={() => setSelectedNoteId(null)}
              aria-label="Close note editor"
              className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg text-amber-800 hover:bg-amber-200/60 dark:text-amber-200 dark:hover:bg-amber-500/20"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
