import { useEffect, useMemo, useRef } from 'react';
import type { KeyboardVisualState } from '../types/midi';
import { midiToNoteName } from '../utils/midiProtocol';

interface PianoRollProps {
  keyboardState: KeyboardVisualState;
  showWaterfall: boolean;
  onToggleWaterfall: () => void;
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
  showWaterfall,
  onToggleWaterfall,
  onNoteOn,
  onNoteOff,
}: PianoRollProps) {
  const activePointerNoteRef = useRef<number | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const stateRef = useRef(keyboardState);

  useEffect(() => {
    stateRef.current = keyboardState;
  }, [keyboardState]);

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

  // Real-time upward scrolling live piano roll canvas aligned directly above the 88 keys
  useEffect(() => {
    if (!showWaterfall) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    let rafId = 0;
    const scrollPx = 1.6;

    const draw = () => {
      const w = canvas.width;
      const h = canvas.height;

      // Shift previous frame upward cleanly
      ctx.globalCompositeOperation = 'copy';
      ctx.drawImage(canvas, 0, -scrollPx);
      ctx.globalCompositeOperation = 'source-over';

      // Clear newly exposed bottom strip
      ctx.fillStyle = '#07090e';
      ctx.fillRect(0, h - Math.ceil(scrollPx) - 1, w, Math.ceil(scrollPx) + 1);

      // Subtle octave reference lines at every C
      ctx.fillStyle = 'rgba(51, 65, 85, 0.35)';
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

      // Paint sustain-held (violet), sostenuto-held (amber), then physically pressed (cyan)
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

      paintSet(sustainNotes, 'rgba(167, 139, 250, 0.72)');
      paintSet(sostenutoNotes, 'rgba(245, 158, 11, 0.88)');
      paintSet(activeNotes, 'rgba(56, 189, 248, 0.96)');

      rafId = requestAnimationFrame(draw);
    };

    ctx.fillStyle = '#07090e';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    rafId = requestAnimationFrame(draw);

    return () => cancelAnimationFrame(rafId);
  }, [columnMap, showWaterfall]);

  const activeNames = useMemo(() => {
    const combined = Array.from(keyboardState.activeNotes).sort((a, b) => a - b);
    if (combined.length === 0) return 'Idle';
    return combined.slice(0, 8).map(midiToNoteName).join('  ');
  }, [keyboardState.activeNotes]);

  const handlePointerDown = (midi: number, e: React.PointerEvent) => {
    e.preventDefault();
    (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
    activePointerNoteRef.current = midi;
    onNoteOn(midi, 94);
  };

  const handlePointerEnter = (midi: number, e: React.PointerEvent) => {
    if (e.buttons === 1 && activePointerNoteRef.current !== midi) {
      if (activePointerNoteRef.current !== null) {
        onNoteOff(activePointerNoteRef.current);
      }
      activePointerNoteRef.current = midi;
      onNoteOn(midi, 86);
    }
  };

  const handlePointerUpOrLeave = (midi: number) => {
    if (activePointerNoteRef.current === midi) {
      activePointerNoteRef.current = null;
      onNoteOff(midi);
    }
  };

  const whiteKeys = keys.filter((k) => !k.isBlack);
  const blackKeys = keys.filter((k) => k.isBlack);

  return (
    <section
      id="piano-roll"
      aria-label="88-key piano roll and interactive concert keyboard"
      className="rounded-xl border border-[#232b3d] bg-[#11151e] p-4 sm:p-5"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="text-sm font-semibold text-slate-200">Piano Roll &amp; 88-Key Stage</h2>
          <span className="font-mono text-xs text-slate-400">A0 – C8</span>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 font-mono text-xs tabular-nums text-slate-400">
          <span>
            Active: <strong className="font-medium text-sky-300">{activeNames}</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Voices:{' '}
            <strong className="font-medium text-slate-200">{keyboardState.voiceCount}</strong>
          </span>
          <button
            type="button"
            onClick={onToggleWaterfall}
            className="rounded-md border border-[#2a3347] bg-[#0d1017] px-2.5 py-1 font-sans text-[11px] font-medium text-slate-300 transition-colors hover:border-slate-500 hover:text-white"
          >
            {showWaterfall ? 'Hide Roll' : 'Show Roll'}
          </button>
        </div>
      </div>

      {/* Aligned Scrollable Stage: Live Piano Roll Canvas + 88-Key Keyboard */}
      <div
        className="studio-scroll overflow-x-auto pb-1.5"
        onPointerUp={() => {
          if (activePointerNoteRef.current !== null) {
            onNoteOff(activePointerNoteRef.current);
            activePointerNoteRef.current = null;
          }
        }}
        onPointerLeave={() => {
          if (activePointerNoteRef.current !== null) {
            onNoteOff(activePointerNoteRef.current);
            activePointerNoteRef.current = null;
          }
        }}
      >
        <div className="min-w-[760px] w-full overflow-hidden rounded-lg border border-[#2a3347] bg-[#07090e]">
          {showWaterfall && (
            <canvas
              ref={canvasRef}
              width={1160}
              height={76}
              aria-hidden="true"
              className="block h-[68px] w-full border-b border-[#1d2433] sm:h-[76px]"
            />
          )}

          <div className="relative h-[104px] w-full select-none sm:h-[120px]">
            {whiteKeys.map((k) => {
              const isActive = keyboardState.activeNotes.has(k.midi);
              const isSost = keyboardState.sostenutoNotes.has(k.midi);
              const isSust = keyboardState.sustainNotes.has(k.midi);

              let bgClass = 'bg-gradient-to-b from-slate-200 to-white hover:from-slate-100';
              if (isActive) bgClass = 'bg-sky-400';
              else if (isSost) bgClass = 'bg-amber-400';
              else if (isSust) bgClass = 'bg-violet-400';

              return (
                <button
                  key={k.midi}
                  type="button"
                  aria-label={midiToNoteName(k.midi)}
                  onPointerDown={(e) => handlePointerDown(k.midi, e)}
                  onPointerEnter={(e) => handlePointerEnter(k.midi, e)}
                  onPointerUp={() => handlePointerUpOrLeave(k.midi)}
                  style={{ left: `${k.leftPct}%`, width: `${k.widthPct}%` }}
                  className={`absolute top-0 bottom-0 z-10 flex items-end justify-center rounded-b-[3px] border-r border-slate-300/90 pb-1.5 transition-colors duration-75 ${bgClass}`}
                >
                  {k.label && (
                    <span
                      className={`pointer-events-none font-mono text-[9px] font-semibold ${
                        isActive || isSost || isSust ? 'text-slate-950' : 'text-slate-500'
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

              let bgClass = 'bg-gradient-to-b from-slate-800 to-[#090d16] hover:from-slate-700';
              if (isActive) bgClass = 'bg-sky-400 border-sky-300';
              else if (isSost) bgClass = 'bg-amber-400 border-amber-300';
              else if (isSust) bgClass = 'bg-violet-400 border-violet-300';

              return (
                <button
                  key={k.midi}
                  type="button"
                  aria-label={midiToNoteName(k.midi)}
                  onPointerDown={(e) => handlePointerDown(k.midi, e)}
                  onPointerEnter={(e) => handlePointerEnter(k.midi, e)}
                  onPointerUp={() => handlePointerUpOrLeave(k.midi)}
                  style={{ left: `${k.leftPct}%`, width: `${k.widthPct}%` }}
                  className={`absolute top-0 z-20 h-[60%] rounded-b-[3px] border border-slate-950 shadow-sm transition-colors duration-75 ${bgClass}`}
                />
              );
            })}
          </div>
        </div>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-slate-400">
        <span className="inline-flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-[3px] bg-sky-400" aria-hidden="true" />
          Pressed Key
        </span>
        <span className="inline-flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-[3px] bg-amber-400" aria-hidden="true" />
          Sostenuto Held (CC 66)
        </span>
        <span className="inline-flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-[3px] bg-violet-400" aria-hidden="true" />
          Half-Damper / Sustain Held (CC 64)
        </span>
      </div>
    </section>
  );
}
