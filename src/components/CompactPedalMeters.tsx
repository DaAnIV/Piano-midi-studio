import { useRef } from 'react';
import type { PedalConfig, PedalFunction, PedalId } from '../types/midi';

interface CompactPedalMetersProps {
  pedals: PedalConfig[];
  pedalValues: Record<PedalId, number>;
  halfDamperEnabled: boolean;
  onVirtualPedalChange: (id: PedalId, value: number) => void;
  onOpenPedalSettings: () => void;
}

function getPedalAccent(fn: PedalFunction) {
  switch (fn) {
    case 'sustain':
      return {
        label: 'Sustain',
        fill: 'bg-gradient-to-r from-sky-600 to-sky-400',
        activePad:
          'border-sky-500 bg-sky-50 text-sky-900 dark:border-sky-400 dark:bg-sky-500/20 dark:text-sky-100',
      };
    case 'sostenuto':
      return {
        label: 'Sostenuto',
        fill: 'bg-gradient-to-r from-amber-600 to-amber-400',
        activePad:
          'border-amber-500 bg-amber-50 text-amber-900 dark:border-amber-400 dark:bg-amber-500/20 dark:text-amber-100',
      };
    case 'soft':
      return {
        label: 'Soft',
        fill: 'bg-gradient-to-r from-pink-600 to-pink-400',
        activePad:
          'border-pink-500 bg-pink-50 text-pink-900 dark:border-pink-400 dark:bg-pink-500/20 dark:text-pink-100',
      };
    default:
      return {
        label: 'Disabled',
        fill: 'bg-slate-400 dark:bg-slate-600',
        activePad:
          'border-slate-300 bg-slate-100 text-slate-500 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-400',
      };
  }
}

function getZoneReadout(fn: PedalFunction, value: number, halfDamperEnabled: boolean): string {
  const pct = Math.round((value / 127) * 100);
  if (fn === 'off') return 'Disabled';
  if (fn === 'sustain' && halfDamperEnabled) {
    if (pct >= 80) return 'Full';
    if (pct >= 15) return `Half · ${pct}%`;
    return `${pct}%`;
  }
  return value >= 64 ? 'On' : 'Off';
}

export function CompactPedalMeters({
  pedals,
  pedalValues,
  halfDamperEnabled,
  onVirtualPedalChange,
  onOpenPedalSettings,
}: CompactPedalMetersProps) {
  const draggingRef = useRef<PedalId | null>(null);

  const calcValueFromX = (el: HTMLElement, clientX: number): number => {
    const rect = el.getBoundingClientRect();
    const norm = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return Math.round(norm * 127);
  };

  const fnCounts = new Map<PedalFunction, number>();
  for (const pedal of pedals) {
    fnCounts.set(pedal.fn, (fnCounts.get(pedal.fn) ?? 0) + 1);
  }

  const shortcutKeys: Record<PedalId, string> = {
    1: 'Space',
    2: 'Shift',
    3: 'Alt',
  };

  const gridColsClass =
    pedals.length === 1
      ? 'grid-cols-1'
      : pedals.length === 3
        ? 'grid-cols-1 sm:grid-cols-3'
        : 'grid-cols-1 sm:grid-cols-2';

  return (
    <section
      aria-label="Live pedal depth meters"
      className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5 dark:border-[#232b3d] dark:bg-[#11151e] dark:shadow-none"
    >
      <div className="mb-3.5 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Pedals</h2>

        <button
          type="button"
          onClick={onOpenPedalSettings}
          className="min-h-[36px] text-xs font-semibold text-sky-700 transition-colors hover:text-sky-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 dark:text-sky-400 dark:hover:text-sky-300"
        >
          Pedal Settings →
        </button>
      </div>

      <div className={`grid gap-3.5 ${gridColsClass}`}>
        {pedals.map((pedal) => {
          const val = pedalValues[pedal.id] ?? 0;
          const pct = Math.round((val / 127) * 100);
          const accent = getPedalAccent(pedal.fn);
          const isDuplicateFn = (fnCounts.get(pedal.fn) ?? 0) > 1;
          const tileTitle = isDuplicateFn ? `${accent.label} (${pedal.label})` : accent.label;
          const isHalfDamperSustain = pedal.fn === 'sustain' && halfDamperEnabled;
          const isHalfZone = isHalfDamperSustain && pct >= 15 && pct < 80;
          const isActive = val >= (isHalfDamperSustain ? 19 : 64);

          return (
            <div
              key={pedal.id}
              className={`flex flex-col gap-2.5 rounded-xl border border-slate-200 bg-slate-50/80 p-3 dark:border-[#232b3d] dark:bg-[#0d1017] ${
                pedal.fn === 'off' ? 'opacity-60' : ''
              }`}
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  {tileTitle}
                </span>
                <span className="font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300">
                  {getZoneReadout(pedal.fn, val, halfDamperEnabled)}
                </span>
              </div>

              <div className="relative h-3.5 overflow-hidden rounded-full border border-slate-200 bg-slate-200/70 dark:border-[#232b3d] dark:bg-[#07090e]">
                {isHalfDamperSustain && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute top-0 bottom-0 left-[15%] z-10 w-[65%] border-x border-dashed border-slate-500/40 dark:border-white/25"
                  />
                )}
                <div
                  style={{ width: `${pct}%` }}
                  className={`h-full transition-[width] duration-75 ${
                    isHalfZone ? 'bg-gradient-to-r from-violet-500 to-sky-400' : accent.fill
                  }`}
                />
              </div>

              <button
                type="button"
                disabled={pedal.fn === 'off'}
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  draggingRef.current = pedal.id;
                  if (isHalfDamperSustain) {
                    const v = calcValueFromX(e.currentTarget, e.clientX);
                    onVirtualPedalChange(pedal.id, Math.max(24, v));
                  } else {
                    onVirtualPedalChange(pedal.id, 127);
                  }
                }}
                onPointerMove={(e) => {
                  if (draggingRef.current !== pedal.id) return;
                  if (isHalfDamperSustain) {
                    onVirtualPedalChange(pedal.id, calcValueFromX(e.currentTarget, e.clientX));
                  }
                }}
                onPointerUp={(e) => {
                  if (draggingRef.current === pedal.id) {
                    draggingRef.current = null;
                    e.currentTarget.releasePointerCapture?.(e.pointerId);
                    onVirtualPedalChange(pedal.id, 0);
                  }
                }}
                onPointerCancel={() => {
                  if (draggingRef.current === pedal.id) {
                    draggingRef.current = null;
                    onVirtualPedalChange(pedal.id, 0);
                  }
                }}
                className={`min-h-[44px] w-full touch-none select-none rounded-lg border border-dashed px-3 py-2 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 disabled:cursor-not-allowed disabled:opacity-40 ${
                  isActive
                    ? `border-solid ${accent.activePad}`
                    : 'border-slate-300 bg-white text-slate-700 hover:border-slate-400 dark:border-[#2d3850] dark:bg-[#11151e] dark:text-slate-300 dark:hover:border-slate-500'
                }`}
              >
                {isHalfDamperSustain ? 'Hold or Drag Sustain' : `Hold ${accent.label}`}
              </button>
            </div>
          );
        })}
      </div>

      <p className="mt-3 hidden text-[11px] text-slate-500 sm:block dark:text-slate-400">
        Shortcuts:{' '}
        {pedals.map((pedal, index) => {
          const accent = getPedalAccent(pedal.fn);
          return (
            <span key={pedal.id}>
              {index > 0 ? ' · ' : ''}
              <span className="font-mono text-slate-700 dark:text-slate-400">
                {shortcutKeys[pedal.id]}
              </span>{' '}
              {accent.label}
            </span>
          );
        })}{' '}
        · <span className="font-mono text-slate-700 dark:text-slate-400">Z–M / Q–P</span> Keys
      </p>
    </section>
  );
}
