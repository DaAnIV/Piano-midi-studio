import { useRef } from 'react';
import type { PedalConfig, PedalFunction, PedalId } from '../types/midi';

interface CompactPedalMetersProps {
  pedals: PedalConfig[];
  pedalValues: Record<PedalId, number>;
  halfDamperEnabled: boolean;
  currentDamperTau: number;
  onVirtualPedalChange: (id: PedalId, value: number) => void;
  onOpenSettings: () => void;
}

function getPedalAccent(fn: PedalFunction) {
  switch (fn) {
    case 'sustain':
      return {
        label: 'Sustain',
        fill: 'bg-gradient-to-r from-sky-600 to-sky-400',
        activePad: 'border-sky-400 bg-sky-500/20 text-sky-100',
      };
    case 'sostenuto':
      return {
        label: 'Sostenuto',
        fill: 'bg-gradient-to-r from-amber-600 to-amber-400',
        activePad: 'border-amber-400 bg-amber-500/20 text-amber-100',
      };
    case 'soft':
      return {
        label: 'Una Corda',
        fill: 'bg-gradient-to-r from-pink-600 to-pink-400',
        activePad: 'border-pink-400 bg-pink-500/20 text-pink-100',
      };
    default:
      return {
        label: 'Off',
        fill: 'bg-slate-600',
        activePad: 'border-slate-600 bg-slate-800 text-slate-400',
      };
  }
}

function getZoneReadout(fn: PedalFunction, value: number, halfDamperEnabled: boolean): string {
  const pct = Math.round((value / 127) * 100);
  if (fn === 'off') return 'Disabled';
  if (fn === 'sustain' && halfDamperEnabled) {
    if (pct >= 80) return `Full · ${pct}%`;
    if (pct >= 15) return `Half · ${pct}%`;
    return `Dry · ${pct}%`;
  }
  return value >= 64 ? 'On' : 'Off';
}

export function CompactPedalMeters({
  pedals,
  pedalValues,
  halfDamperEnabled,
  currentDamperTau,
  onVirtualPedalChange,
  onOpenSettings,
}: CompactPedalMetersProps) {
  const draggingRef = useRef<PedalId | null>(null);

  const calcValueFromX = (el: HTMLElement, clientX: number): number => {
    const rect = el.getBoundingClientRect();
    const norm = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return Math.round(norm * 127);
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
      className="flex flex-col justify-between rounded-xl border border-[#232b3d] bg-[#11151e] p-4 sm:p-5"
    >
      <div className="mb-3.5 flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-baseline gap-2.5">
          <h2 className="text-sm font-semibold text-slate-200">Pedal Meters</h2>
          <span className="font-mono text-xs tabular-nums text-slate-400">
            τ {currentDamperTau === Infinity ? '∞' : `${currentDamperTau.toFixed(2)}s`}
          </span>
        </div>

        <button
          type="button"
          onClick={onOpenSettings}
          className="text-xs font-medium text-sky-400 transition-colors hover:text-sky-300"
        >
          Configure Pedals →
        </button>
      </div>

      <div className={`grid gap-3.5 ${gridColsClass}`}>
        {pedals.map((pedal) => {
          const val = pedalValues[pedal.id] ?? 0;
          const pct = Math.round((val / 127) * 100);
          const accent = getPedalAccent(pedal.fn);
          const isHalfZone =
            pedal.fn === 'sustain' && halfDamperEnabled && pct >= 15 && pct < 80;
          const isActive =
            val >= (pedal.fn === 'sustain' && halfDamperEnabled ? 19 : 64);

          return (
            <div
              key={pedal.id}
              className={`flex flex-col gap-2.5 rounded-lg border border-[#232b3d] bg-[#0d1017] p-3 ${
                pedal.fn === 'off' ? 'opacity-60' : ''
              }`}
            >
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-xs font-semibold text-slate-200">
                  {pedal.label} · {accent.label}
                </span>
                <span className="font-mono text-xs tabular-nums text-slate-300">
                  {getZoneReadout(pedal.fn, val, halfDamperEnabled)}
                </span>
              </div>

              <div className="relative h-3.5 overflow-hidden rounded-full border border-[#232b3d] bg-[#07090e]">
                {pedal.fn === 'sustain' && halfDamperEnabled && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute top-0 bottom-0 left-[15%] z-10 w-[65%] border-x border-dashed border-white/25"
                  />
                )}
                <div
                  style={{ width: `${pct}%` }}
                  className={`h-full transition-[width] duration-75 ${
                    isHalfZone
                      ? 'bg-gradient-to-r from-violet-500 to-sky-400'
                      : accent.fill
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
                  if (pedal.continuous && pedal.fn === 'sustain' && halfDamperEnabled) {
                    const v = calcValueFromX(e.currentTarget, e.clientX);
                    onVirtualPedalChange(pedal.id, Math.max(24, v));
                  } else {
                    onVirtualPedalChange(pedal.id, 127);
                  }
                }}
                onPointerMove={(e) => {
                  if (draggingRef.current !== pedal.id) return;
                  if (pedal.continuous) {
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
                className={`min-h-[40px] w-full touch-none select-none rounded-md border border-dashed px-2.5 py-2 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                  isActive
                    ? `border-solid ${accent.activePad}`
                    : 'border-[#2d3850] bg-[#11151e] text-slate-300 hover:border-slate-500'
                }`}
              >
                {pedal.continuous && pedal.fn === 'sustain' && halfDamperEnabled
                  ? 'Hold / Drag Half-Damper'
                  : `Hold ${accent.label}`}
              </button>
            </div>
          );
        })}
      </div>

      <p className="mt-3 text-[11px] text-slate-500">
        Shortcuts: <span className="font-mono text-slate-400">Space</span> Pedal 1
        {pedals.length >= 2 && (
          <>
            {' '}· <span className="font-mono text-slate-400">Shift</span> Pedal 2
          </>
        )}
        {pedals.length >= 3 && (
          <>
            {' '}· <span className="font-mono text-slate-400">Alt</span> Pedal 3
          </>
        )}
        {' '}· <span className="font-mono text-slate-400">Z–M / Q–P</span> Keys
      </p>
    </section>
  );
}
