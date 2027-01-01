import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut } from 'lucide-react';
import type { KeyboardVisualState, KeyboardZoomMode, ThemeMode } from '../types/midi';
import type { PianoGuideState } from '../types/training';
import { midiToNoteName } from '../utils/midiProtocol';

interface PianoRollProps {
  keyboardState: KeyboardVisualState;
  compact?: boolean;
  showWaterfall: boolean;
  keyboardZoom: KeyboardZoomMode;
  theme: ThemeMode;
  guideState?: PianoGuideState;
  onToggleWaterfall: () => void;
  onToggleKeyboardZoom: () => void;
  onNoteOn: (midi: number, velocity?: number) => void;
  onNoteOff: (midi: number) => void;
}

const BLACK_NOTE_OFFSETS = new Set([1, 3, 6, 8, 10]);

interface KeyGeometry {
  midi: number;
  isBlack: boolean;
  leftPct: number;
  widthPct: number;
  label?: string;
}

interface RollColumn {
  leftPct: number;
  widthPct: number;
  isBlack: boolean;
}

export function PianoRoll({
  keyboardState,
  compact = false,
  showWaterfall,
  keyboardZoom,
  theme,
  guideState,
  onToggleWaterfall,
  onToggleKeyboardZoom,
  onNoteOn,
  onNoteOff,
}: PianoRollProps) {
  const sectionRef = useRef<HTMLElement | null>(null);
  const activePointersRef = useRef<Map<number, number>>(new Map());
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef(keyboardState);
  const themeRef = useRef(theme);

  useEffect(() => {
    stateRef.current = keyboardState;
  }, [keyboardState]);

  useEffect(() => {
    themeRef.current = theme;
  }, [theme]);

  const { keys, columnMap } = useMemo(() => {
    const whiteKeys: number[] = [];
    for (let m = 21; m <= 108; m++) {
      if (!BLACK_NOTE_OFFSETS.has(m % 12)) {
        whiteKeys.push(m);
      }
    }
    const whiteWidth = 100 / whiteKeys.length;
    const blackWidth = whiteWidth * 0.64;

    const list: KeyGeometry[] = [];
    const map = new Map<number, RollColumn>();
    let whiteIdx = 0;

    for (let m = 21; m <= 108; m++) {
      const isBlack = BLACK_NOTE_OFFSETS.has(m % 12);
      if (!isBlack) {
        const isC = m % 12 === 0;
        const leftPct = whiteIdx * whiteWidth;
        list.push({
          midi: m,
          isBlack: false,
          leftPct,
          widthPct: whiteWidth,
          label: isC ? midiToNoteName(m) : m === 21 ? 'A0' : undefined,
        });
        map.set(m, { leftPct, widthPct: whiteWidth, isBlack: false });
        whiteIdx++;
      } else {
        const leftPct = whiteIdx * whiteWidth - blackWidth * 0.52;
        list.push({
          midi: m,
          isBlack: true,
          leftPct,
          widthPct: blackWidth,
        });
        map.set(m, { leftPct, widthPct: blackWidth, isBlack: true });
      }
    }
    return { keys: list, columnMap: map };
  }, []);

  const centerOnMiddleC = useCallback(
    (behavior: ScrollBehavior) => {
      const el = scrollContainerRef.current;
      const c4Col = columnMap.get(60);
      if (!el || !c4Col) return;
      const c4CenterX = ((c4Col.leftPct + c4Col.widthPct / 2) / 100) * el.scrollWidth;
      const targetLeft = Math.max(0, c4CenterX - el.clientWidth / 2);
      el.scrollTo({ left: targetLeft, behavior });
    },
    [columnMap]
  );

  const shiftOctave = useCallback((direction: -1 | 1) => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const octavePx = (el.scrollWidth / 52) * 7;
    const animate = !compact && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollBy({ left: direction * octavePx, behavior: animate ? 'smooth' : 'instant' });
  }, [compact]);

  // Center on Middle C (C4) on initial mount and whenever Touch Zoom toggles
  useEffect(() => {
    if (compact) return;
    const frame = requestAnimationFrame(() => {
      centerOnMiddleC('auto');
    });
    return () => cancelAnimationFrame(frame);
  }, [centerOnMiddleC, compact, keyboardZoom]);

  useLayoutEffect(() => {
    const el = scrollContainerRef.current;
    if (!compact || !el || activePointersRef.current.size > 0) return;
    const midis = [...(guideState?.expectedRh ?? []), ...(guideState?.expectedLh ?? [])];
    if (midis.length === 0) return;
    const first = columnMap.get(Math.min(...midis));
    const last = columnMap.get(Math.max(...midis));
    if (!first || !last) return;
    const left = first.leftPct / 100 * el.scrollWidth;
    const right = (last.leftPct + last.widthPct) / 100 * el.scrollWidth;
    if (left < el.scrollLeft || right > el.scrollLeft + el.clientWidth) {
      el.scrollLeft = right - left >= el.clientWidth
        ? left
        : (left + right - el.clientWidth) / 2;
    }
  }, [columnMap, compact, guideState, keyboardState.activeNotes]);

  // Real-time upward scrolling live piano roll canvas aligned directly above the 88 keys
  useEffect(() => {
    if (!showWaterfall) return;
    const canvas = canvasRef.current;
    const sectionEl = sectionRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    let rafId = 0;
    let isDocumentHidden = document.hidden;
    let isOffscreen = false;
    const scrollPx = 1.6;
    const bgHex = theme === 'dark' ? '#07090e' : '#edf2f7';
    const gridColor =
      theme === 'dark' ? 'rgba(51, 65, 85, 0.38)' : 'rgba(148, 163, 184, 0.48)';

    const draw = () => {
      if (isDocumentHidden || isOffscreen) {
        rafId = 0;
        return;
      }

      const w = canvas.width;
      const h = canvas.height;
      const isDark = themeRef.current === 'dark';

      // Shift previous frame upward cleanly
      ctx.globalCompositeOperation = 'copy';
      ctx.drawImage(canvas, 0, -scrollPx);
      ctx.globalCompositeOperation = 'source-over';

      // Clear newly exposed bottom strip
      ctx.fillStyle = isDark ? '#07090e' : '#edf2f7';
      ctx.fillRect(0, h - Math.ceil(scrollPx) - 1, w, Math.ceil(scrollPx) + 1);

      // Subtle octave reference lines at every C
      ctx.fillStyle = isDark ? 'rgba(51, 65, 85, 0.38)' : 'rgba(148, 163, 184, 0.48)';
      for (let c = 24; c <= 108; c += 12) {
        const col = columnMap.get(c);
        if (col) {
          const x = Math.round((col.leftPct / 100) * w);
          ctx.fillRect(x, h - Math.ceil(scrollPx) - 1, 1, Math.ceil(scrollPx) + 1);
        }
      }

      const { activeNotes, sostenutoNotes, sustainNotes } = stateRef.current;
      const stripY = h - Math.ceil(scrollPx) - 1;
      const stripH = Math.ceil(scrollPx) + 2;

      const paintSet = (notes: Set<number>, color: string) => {
        ctx.fillStyle = color;
        for (const midi of notes) {
          const col = columnMap.get(midi);
          if (!col) continue;
          const x = (col.leftPct / 100) * w + 0.5;
          const barW = Math.max(2, (col.widthPct / 100) * w - 1);
          ctx.fillRect(x, stripY, barW, stripH);
        }
      };

      paintSet(sustainNotes, isDark ? 'rgba(167, 139, 250, 0.72)' : 'rgba(124, 58, 237, 0.75)');
      paintSet(sostenutoNotes, isDark ? 'rgba(245, 158, 11, 0.88)' : 'rgba(217, 119, 6, 0.90)');
      paintSet(activeNotes, isDark ? 'rgba(56, 189, 248, 0.96)' : 'rgba(2, 132, 199, 0.95)');

      rafId = requestAnimationFrame(draw);
    };

    const startLoop = () => {
      if (rafId === 0 && !isDocumentHidden && !isOffscreen) {
        rafId = requestAnimationFrame(draw);
      }
    };

    const stopLoop = () => {
      if (rafId !== 0) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const handleVisibilityChange = () => {
      isDocumentHidden = document.hidden;
      if (isDocumentHidden) stopLoop();
      else startLoop();
    };

    const handleAutoStateChange = (event: Event) => {
      isOffscreen = Boolean((event as Event & { skipped?: boolean }).skipped);
      if (isOffscreen) stopLoop();
      else startLoop();
    };

    ctx.fillStyle = bgHex;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    // Pre-draw subtle octave gridlines so the initial canvas immediately looks calibrated
    ctx.fillStyle = gridColor;
    for (let c = 24; c <= 108; c += 12) {
      const col = columnMap.get(c);
      if (col) {
        const x = Math.round((col.leftPct / 100) * canvas.width);
        ctx.fillRect(x, 0, 1, canvas.height);
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityChange);
    let observer: IntersectionObserver | null = null;
    const supportsContentVisibility =
      typeof document !== 'undefined' && 'contentVisibility' in document.documentElement.style;

    if (sectionEl && supportsContentVisibility) {
      sectionEl.addEventListener('contentvisibilityautostatechange', handleAutoStateChange);
    } else if (sectionEl && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        (entries) => {
          const entry = entries[0];
          if (!entry) return;
          isOffscreen = !entry.isIntersecting;
          if (isOffscreen) stopLoop();
          else startLoop();
        },
        { rootMargin: '200px' }
      );
      observer.observe(sectionEl);
    }

    startLoop();

    return () => {
      stopLoop();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (sectionEl && supportsContentVisibility) {
        sectionEl.removeEventListener('contentvisibilityautostatechange', handleAutoStateChange);
      }
      observer?.disconnect();
    };
  }, [columnMap, showWaterfall, theme]);

  const activeNames = useMemo(() => {
    const combined = Array.from(keyboardState.activeNotes).sort((a, b) => a - b);
    if (combined.length === 0) return 'Idle';
    return combined.slice(0, 6).map(midiToNoteName).join(' ');
  }, [keyboardState.activeNotes]);

  const isNoteHeldByAnyPointer = useCallback((midi: number): boolean => {
    for (const held of activePointersRef.current.values()) {
      if (held === midi) return true;
    }
    return false;
  }, []);

  const releasePointer = useCallback(
    (pointerId: number) => {
      const prevMidi = activePointersRef.current.get(pointerId);
      if (prevMidi === undefined) return;
      activePointersRef.current.delete(pointerId);
      if (!isNoteHeldByAnyPointer(prevMidi)) {
        onNoteOff(prevMidi);
      }
    },
    [isNoteHeldByAnyPointer, onNoteOff]
  );

  useEffect(() => {
    const pointers = activePointersRef.current;
    return () => {
      const uniqueHeld = new Set<number>(pointers.values());
      pointers.clear();
      for (const midi of uniqueHeld) {
        onNoteOff(midi);
      }
    };
  }, [onNoteOff]);

  const handlePointerDown = (midi: number, e: React.PointerEvent) => {
    e.preventDefault();
    (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
    if (activePointersRef.current.has(e.pointerId)) {
      releasePointer(e.pointerId);
    }
    activePointersRef.current.set(e.pointerId, midi);
    onNoteOn(midi, 94);
  };

  const handleKeyboardPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const prevMidi = activePointersRef.current.get(e.pointerId);
    if (prevMidi === undefined) return;
    const hitEl = document
      .elementFromPoint(e.clientX, e.clientY)
      ?.closest<HTMLElement>('[data-midi]');
    const nextMidi = hitEl ? Number(hitEl.dataset.midi) : NaN;
    if (!Number.isFinite(nextMidi) || nextMidi === prevMidi) return;
    activePointersRef.current.set(e.pointerId, nextMidi);
    if (!isNoteHeldByAnyPointer(prevMidi)) {
      onNoteOff(prevMidi);
    }
    onNoteOn(nextMidi, 86);
  };

  const whiteKeys = keys.filter((k) => !k.isBlack);
  const blackKeys = keys.filter((k) => k.isBlack);
  const isTouchZoom = compact || keyboardZoom === 'touch';

  return (
    <section
      ref={sectionRef}
      id="piano-roll"
      aria-label="88-key piano roll and interactive concert keyboard"
      className={`piano-roll-stage min-w-0 rounded-2xl border border-slate-200 bg-white shadow-xs sm:p-5 dark:border-[#232b3d] dark:bg-[#11151e] dark:shadow-none ${compact ? 'p-2' : 'p-4'}`}
    >
      {/* Top Toolbar: Title, Live Note Readout, Octave Navigation & Touch Zoom */}
      <div className={`flex sm:items-center sm:justify-between ${compact ? 'mb-1.5 flex-wrap items-center justify-between gap-1' : 'mb-3 flex-col gap-2.5 sm:flex-row'}`}>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {compact ? 'Touch Keyboard' : 'Piano Roll & Keyboard'}
          </h2>
          <span hidden={compact} className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
            Active:{' '}
            <strong className="font-semibold text-sky-700 dark:text-sky-300">{activeNames}</strong>
          </span>
          <span hidden={compact} aria-hidden="true" className="text-slate-300 dark:text-slate-600">
            ·
          </span>
          <span hidden={compact} className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
            Voices:{' '}
            <strong className="font-semibold text-slate-800 dark:text-slate-200">
              {keyboardState.voiceCount}
            </strong>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Octave Jump Controls */}
          <div
            role="group"
            aria-label="Keyboard octave navigation"
            className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-[#2a3347] dark:bg-[#0d1017]"
          >
            <button
              type="button"
              onClick={() => shiftOctave(-1)}
              aria-label="Scroll keyboard left one octave"
              title="Scroll left one octave"
              className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-md text-slate-600 transition-colors hover:bg-white hover:text-slate-900 dark:text-slate-300 dark:hover:bg-[#1a2233] dark:hover:text-white"
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => centerOnMiddleC(compact || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth')}
              title="Center keyboard on Middle C (C4)"
              className="min-h-[36px] whitespace-nowrap rounded-md px-2.5 font-mono text-xs font-semibold text-slate-700 transition-colors hover:bg-white hover:text-sky-700 dark:text-slate-200 dark:hover:bg-[#1a2233] dark:hover:text-sky-300"
            >
              C4
            </button>
            <button
              type="button"
              onClick={() => shiftOctave(1)}
              aria-label="Scroll keyboard right one octave"
              title="Scroll right one octave"
              className="inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-md text-slate-600 transition-colors hover:bg-white hover:text-slate-900 dark:text-slate-300 dark:hover:bg-[#1a2233] dark:hover:text-white"
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {!compact && <button
            type="button"
            onClick={onToggleKeyboardZoom}
            className={`inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
              isTouchZoom
                ? 'border-sky-300 bg-sky-50 text-sky-800 dark:border-sky-500/50 dark:bg-sky-500/15 dark:text-sky-200'
                : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300 dark:border-[#2a3347] dark:bg-[#0d1017] dark:text-slate-300 dark:hover:border-slate-500'
            }`}
            title="Switch between wide touch-friendly keys and full 88-key overview"
          >
            {isTouchZoom ? (
              <ZoomOut className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ZoomIn className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {isTouchZoom ? 'Full 88' : 'Touch Zoom'}
          </button>}

          {!compact && <button
            type="button"
            onClick={onToggleWaterfall}
            className="min-h-[38px] whitespace-nowrap rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-slate-300 hover:text-slate-900 dark:border-[#2a3347] dark:bg-[#0d1017] dark:text-slate-300 dark:hover:border-slate-500 dark:hover:text-white"
          >
            {showWaterfall ? 'Hide Roll' : 'Show Roll'}
          </button>}
        </div>
      </div>

      {/* Aligned Scrollable Stage: Live Piano Roll Canvas + 88-Key Keyboard */}
      <div
        ref={scrollContainerRef}
        className="studio-scroll overflow-x-auto pb-1.5"
        onPointerUp={(e) => releasePointer(e.pointerId)}
        onPointerCancel={(e) => releasePointer(e.pointerId)}
        onPointerLeave={(e) => {
          if (e.pointerType === 'mouse') {
            releasePointer(e.pointerId);
          }
        }}
      >
        <div
          className={`w-full overflow-hidden rounded-xl border border-slate-300 bg-[#edf2f7] dark:border-[#2a3347] dark:bg-[#07090e] ${
            isTouchZoom ? 'min-w-[2184px]' : 'min-w-[820px]'
          }`}
        >
          {showWaterfall && (
            <canvas
              ref={canvasRef}
              width={isTouchZoom ? 2184 : 1160}
              height={76}
              aria-hidden="true"
              className="block h-[64px] w-full border-b border-slate-300 sm:h-[76px] dark:border-[#1d2433]"
            />
          )}

          <div
            onPointerMove={handleKeyboardPointerMove}
            className={`relative w-full touch-none select-none ${
              compact ? 'h-24' : isTouchZoom ? 'h-[132px] sm:h-[144px]' : 'h-[108px] sm:h-[124px]'
            }`}
          >
            {whiteKeys.map((k) => {
              const isActive = keyboardState.activeNotes.has(k.midi);
              const isSost = keyboardState.sostenutoNotes.has(k.midi);
              const isSust = keyboardState.sustainNotes.has(k.midi);
              const isGuideRh = guideState?.expectedRh.has(k.midi) ?? false;
              const isGuideLh = guideState?.expectedLh.has(k.midi) ?? false;
              const isGuideMatched = guideState?.matchedNotes?.has(k.midi) ?? false;
              const isGuideHit = guideState?.hitNotes.has(k.midi) ?? false;
              const isGuideError = guideState?.errorNotes.has(k.midi) ?? false;
              const isMiddleC = k.midi === 60;

              let bgClass =
                'bg-gradient-to-b from-slate-100 to-white hover:from-slate-50 dark:from-slate-200 dark:to-white dark:hover:from-slate-100';
              if (isGuideError) bgClass = 'bg-rose-400';
              else if (isGuideMatched) bgClass = 'bg-emerald-300 ring-2 ring-inset ring-emerald-600';
              else if (isGuideHit) bgClass = 'bg-emerald-400';
              else if (isActive) bgClass = 'bg-sky-400';
              else if (isGuideRh) bgClass = 'bg-sky-200 ring-2 ring-inset ring-sky-500';
              else if (isGuideLh) bgClass = 'bg-violet-200 ring-2 ring-inset ring-violet-500';
              else if (isSost) bgClass = 'bg-amber-400';
              else if (isSust) bgClass = 'bg-violet-400';

              return (
                <button
                  key={k.midi}
                  type="button"
                  data-midi={k.midi}
                  aria-label={midiToNoteName(k.midi)}
                  onPointerDown={(e) => handlePointerDown(k.midi, e)}
                  onPointerUp={(e) => releasePointer(e.pointerId)}
                  onPointerCancel={(e) => releasePointer(e.pointerId)}
                  style={{ left: `${k.leftPct}%`, width: `${k.widthPct}%` }}
                  className={`absolute top-0 bottom-0 z-10 flex items-end justify-center rounded-b-[4px] border-r border-slate-300 pb-2 transition-colors duration-75 ${bgClass}`}
                >
                  {isGuideMatched && !isGuideError && (
                    <span
                      aria-hidden="true"
                      className="pointer-events-none absolute top-1.5 font-sans text-[10px] font-bold leading-none text-emerald-950"
                    >
                      ✓
                    </span>
                  )}
                  {(isGuideRh || isGuideLh) && !isActive && !isGuideMatched && !isGuideHit && !isGuideError && (
                    <span
                      aria-hidden="true"
                      className={`pointer-events-none absolute top-2 h-2 w-2 rounded-full ${
                        isGuideRh ? 'bg-sky-600' : 'bg-violet-600'
                      }`}
                    />
                  )}
                  {k.label && (
                    <span
                      className={`pointer-events-none font-mono font-semibold ${
                        isTouchZoom ? 'text-[11px]' : 'text-[9px]'
                      } ${
                        isActive || isSost || isSust || isGuideMatched || isGuideHit || isGuideError
                          ? 'text-slate-950'
                          : isMiddleC
                            ? 'text-sky-700'
                            : 'text-slate-500'
                      }`}
                    >
                      {k.label}
                    </span>
                  )}
                </button>
              );
            })}

            {blackKeys.map((k) => {
              const isActive = keyboardState.activeNotes.has(k.midi);
              const isSost = keyboardState.sostenutoNotes.has(k.midi);
              const isSust = keyboardState.sustainNotes.has(k.midi);
              const isGuideRh = guideState?.expectedRh.has(k.midi) ?? false;
              const isGuideLh = guideState?.expectedLh.has(k.midi) ?? false;
              const isGuideMatched = guideState?.matchedNotes?.has(k.midi) ?? false;
              const isGuideHit = guideState?.hitNotes.has(k.midi) ?? false;
              const isGuideError = guideState?.errorNotes.has(k.midi) ?? false;

              let bgClass =
                'bg-gradient-to-b from-slate-700 to-slate-950 hover:from-slate-600 dark:from-slate-800 dark:to-[#090d16] dark:hover:from-slate-700';
              if (isGuideError) bgClass = 'bg-rose-500 border-rose-300';
              else if (isGuideMatched) bgClass = 'bg-emerald-500 border-emerald-200';
              else if (isGuideHit) bgClass = 'bg-emerald-500 border-emerald-300';
              else if (isActive) bgClass = 'bg-sky-400 border-sky-300';
              else if (isGuideRh) bgClass = 'bg-sky-500 border-sky-200';
              else if (isGuideLh) bgClass = 'bg-violet-500 border-violet-200';
              else if (isSost) bgClass = 'bg-amber-400 border-amber-300';
              else if (isSust) bgClass = 'bg-violet-400 border-violet-300';

              return (
                <button
                  key={k.midi}
                  type="button"
                  data-midi={k.midi}
                  aria-label={midiToNoteName(k.midi)}
                  onPointerDown={(e) => handlePointerDown(k.midi, e)}
                  onPointerUp={(e) => releasePointer(e.pointerId)}
                  onPointerCancel={(e) => releasePointer(e.pointerId)}
                  style={{ left: `${k.leftPct}%`, width: `${k.widthPct}%` }}
                  className={`absolute top-0 z-20 h-[60%] rounded-b-[4px] border border-slate-950 shadow-sm transition-colors duration-75 ${bgClass}`}
                />
              );
            })}
          </div>
        </div>
      </div>

      {/* Quiet Color Legend */}
      <div className={`mt-2.5 flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-slate-600 dark:text-slate-400 ${compact ? 'hidden' : 'flex'}`}>
        {guideState ? (
          <>
            <span className="inline-flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-[3px] bg-sky-500 dark:bg-sky-400" aria-hidden="true" />
              Next Right Hand
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-[3px] bg-violet-500 dark:bg-violet-400" aria-hidden="true" />
              Next Left Hand
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-[3px] bg-emerald-500 dark:bg-emerald-400" aria-hidden="true" />
              Matched / Correct Hit
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-[3px] bg-rose-500 dark:bg-rose-400" aria-hidden="true" />
              Wrong Note
            </span>
          </>
        ) : (
          <>
            <span className="inline-flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-[3px] bg-sky-500 dark:bg-sky-400" aria-hidden="true" />
              Pressed Key
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-[3px] bg-amber-500 dark:bg-amber-400" aria-hidden="true" />
              Sostenuto (CC 66)
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-[3px] bg-violet-500 dark:bg-violet-400" aria-hidden="true" />
              Half-Damper / Sustain (CC 64)
            </span>
          </>
        )}
      </div>
    </section>
  );
}
