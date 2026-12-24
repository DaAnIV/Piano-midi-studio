import { useRef } from 'react';
import { Radio, Repeat } from 'lucide-react';
import type {
  PedalConfig,
  PedalFunction,
  PedalPresetId,
  StudioSettings,
} from '../types/midi';

interface DualPedalEngineProps {
  pedals: [PedalConfig, PedalConfig];
  pedalValues: { 1: number; 2: number };
  activePreset: PedalPresetId;
  learningPedalId: 1 | 2 | null;
  settings: StudioSettings;
  currentDamperTau: number;
  onApplyPreset: (preset: Exclude<PedalPresetId, 'custom'>) => void;
  onUpdatePedal: (id: 1 | 2, partial: Partial<PedalConfig>) => void;
  onToggleLearn: (id: 1 | 2) => void;
  onVirtualPedalChange: (id: 1 | 2, value: number) => void;
  onUpdateSettings: (partial: Partial<StudioSettings>) => void;
}

const PRESETS: Array<{ id: Exclude<PedalPresetId, 'custom'>; label: string }> = [
  { id: 'concert', label: 'Concert (Sustain + Sostenuto)' },
  { id: 'soft-sustain', label: 'Sustain + Soft' },
  { id: 'reverse', label: 'Sostenuto + Sustain' },
  { id: 'sostenuto-soft', label: 'Sostenuto + Soft' },
];

function getFunctionAccent(fn: PedalFunction): {
  topBar: string;
  fill: string;
  padActive: string;
  label: string;
} {
  switch (fn) {
    case 'sustain':
      return {
        topBar: 'border-t-sky-400',
        fill: 'bg-gradient-to-r from-sky-600 to-sky-400',
        padActive: 'border-sky-400 bg-sky-500/20 text-sky-100',
        label: 'Half-Damper Sustain',
      };
    case 'sostenuto':
      return {
        topBar: 'border-t-amber-400',
        fill: 'bg-gradient-to-r from-amber-600 to-amber-400',
        padActive: 'border-amber-400 bg-amber-500/20 text-amber-100',
        label: 'Sostenuto',
      };
    case 'soft':
      return {
        topBar: 'border-t-pink-400',
        fill: 'bg-gradient-to-r from-pink-600 to-pink-400',
        padActive: 'border-pink-400 bg-pink-500/20 text-pink-100',
        label: 'Una Corda Soft',
      };
    case 'off':
    default:
      return {
        topBar: 'border-t-slate-600',
        fill: 'bg-slate-600',
        padActive: 'border-slate-600 bg-slate-800 text-slate-400',
        label: 'Disabled',
      };
  }
}

function getZoneLabel(fn: PedalFunction, value: number, halfDamperEnabled: boolean): string {
  const pct = Math.round((value / 127) * 100);
  if (fn === 'off') return 'Off';
  if (fn === 'sustain' && halfDamperEnabled) {
    if (pct >= 80) return `Full Open · ${pct}%`;
    if (pct >= 15) return `Half-Damper · ${pct}%`;
    return `Dry · ${pct}%`;
  }
  return value >= 64 ? `Engaged · ${value}` : `Released · ${value}`;
}

export function DualPedalEngine({
  pedals,
  pedalValues,
  activePreset,
  learningPedalId,
  settings,
  currentDamperTau,
  onApplyPreset,
  onUpdatePedal,
  onToggleLearn,
  onVirtualPedalChange,
  onUpdateSettings,
}: DualPedalEngineProps) {
  const draggingPedalRef = useRef<1 | 2 | null>(null);

  const computeContinuousValueFromPointer = (el: HTMLElement, clientX: number): number => {
    const rect = el.getBoundingClientRect();
    const norm = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return Math.round(norm * 127);
  };

  return (
    <section
      id="pedals"
      aria-label="Dual pedal engine and continuous half-damper physics"
      className="flex flex-col rounded-xl border border-[#232b3d] bg-[#11151e] p-4 sm:p-5"
    >
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-200">Dual Pedal Engine</h2>
        <span className="font-mono text-xs text-slate-400">
          Continuous Half-Damper · Dual USB / BLE Pedals
        </span>
      </div>

      <div
        role="group"
        aria-label="Pedal configuration presets"
        className="mb-4 flex flex-wrap gap-1.5"
      >
        {PRESETS.map((preset) => {
          const active = activePreset === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => onApplyPreset(preset.id)}
              className={`min-h-[34px] whitespace-nowrap rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                active
                  ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                  : 'border-[#232b3d] bg-[#0d1017] text-slate-400 hover:border-slate-600 hover:text-slate-200'
              }`}
            >
              {preset.label}
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {pedals.map((pedal) => {
          const val = pedalValues[pedal.id];
          const pct = Math.round((val / 127) * 100);
          const isLearning = learningPedalId === pedal.id;
          const accent = getFunctionAccent(pedal.fn);
          const isHalfZone =
            pedal.fn === 'sustain' && settings.halfDamperEnabled && pct >= 15 && pct < 80;
          const isActive = val >= (pedal.fn === 'sustain' && settings.halfDamperEnabled ? 19 : 64);

          return (
            <div
              key={pedal.id}
              className={`flex flex-col gap-3 rounded-lg border border-[#232b3d] border-t-2 bg-[#0d1017] p-3.5 ${accent.topBar} ${
                pedal.fn === 'off' ? 'opacity-65' : ''
              }`}
            >
              <div className="flex items-baseline justify-between gap-2">
                <div className="flex items-baseline gap-2">
                  <h3 className="text-sm font-semibold text-slate-100">{pedal.label}</h3>
                  <span className="text-xs text-slate-400">{pedal.hardwareTag}</span>
                </div>
                <span className="font-mono text-xs font-medium tabular-nums text-slate-300">
                  {getZoneLabel(pedal.fn, val, settings.halfDamperEnabled)}
                </span>
              </div>

              <div className="relative h-4 overflow-hidden rounded-full border border-[#232b3d] bg-[#07090e]">
                {pedal.fn === 'sustain' && settings.halfDamperEnabled && (
                  <div
                    aria-hidden="true"
                    title="Calibrated Half-Damper Zone (15%–80%)"
                    className="pointer-events-none absolute top-0 bottom-0 left-[15%] z-10 w-[65%] border-x border-dashed border-white/25"
                  />
                )}
                <div
                  style={{ width: `${pct}%` }}
                  className={`h-full transition-[width] duration-75 ${
                    isHalfZone ? 'bg-gradient-to-r from-violet-500 to-sky-400' : accent.fill
                  }`}
                />
              </div>

              <div className="grid grid-cols-[1fr_76px] gap-2">
                <div>
                  <label
                    htmlFor={`pedal-fn-${pedal.id}`}
                    className="mb-1 block text-[11px] font-medium text-slate-400"
                  >
                    Assigned Function
                  </label>
                  <select
                    id={`pedal-fn-${pedal.id}`}
                    value={pedal.fn}
                    onChange={(e) =>
                      onUpdatePedal(pedal.id, { fn: e.target.value as PedalFunction })
                    }
                    className="w-full rounded-md border border-[#2a3347] bg-[#11151e] px-2.5 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  >
                    <option value="sustain">Sustain (Half-Damper)</option>
                    <option value="sostenuto">Sostenuto (CC 66)</option>
                    <option value="soft">Soft / Una Corda (CC 67)</option>
                    <option value="off">Disabled</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor={`pedal-cc-${pedal.id}`}
                    className="mb-1 block text-[11px] font-medium text-slate-400"
                  >
                    Input CC
                  </label>
                  <input
                    id={`pedal-cc-${pedal.id}`}
                    type="number"
                    min={0}
                    max={127}
                    value={pedal.cc}
                    onChange={(e) => {
                      const n = Math.max(0, Math.min(127, parseInt(e.target.value, 10) || 0));
                      onUpdatePedal(pedal.id, { cc: n });
                    }}
                    className="w-full rounded-md border border-[#2a3347] bg-[#11151e] px-2.5 py-1.5 font-mono text-xs tabular-nums text-slate-100 focus:border-sky-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onToggleLearn(pedal.id)}
                  className={`inline-flex min-h-[34px] items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                    isLearning
                      ? 'border-amber-300 bg-amber-400 text-slate-950'
                      : 'border-[#2a3347] bg-[#151b28] text-slate-300 hover:border-amber-400/50 hover:text-amber-200'
                  }`}
                >
                  <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                  {isLearning ? 'Step on Pedal…' : 'MIDI Learn'}
                </button>

                <button
                  type="button"
                  onClick={() => onUpdatePedal(pedal.id, { invert: !pedal.invert })}
                  aria-pressed={pedal.invert}
                  className={`inline-flex min-h-[34px] items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                    pedal.invert
                      ? 'border-sky-500/50 bg-sky-500/15 text-sky-200'
                      : 'border-[#2a3347] bg-[#151b28] text-slate-400 hover:text-slate-200'
                  }`}
                  title="Flip polarity for normally-closed sustain or switch pedals"
                >
                  <Repeat className="h-3.5 w-3.5" aria-hidden="true" />
                  {pedal.invert ? 'Inverted' : 'Normal'}
                </button>

                <button
                  type="button"
                  onClick={() => onUpdatePedal(pedal.id, { continuous: !pedal.continuous })}
                  aria-pressed={pedal.continuous}
                  className={`inline-flex min-h-[34px] items-center whitespace-nowrap rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                    pedal.continuous
                      ? 'border-violet-500/50 bg-violet-500/15 text-violet-200'
                      : 'border-[#2a3347] bg-[#151b28] text-slate-400 hover:text-slate-200'
                  }`}
                  title="Continuous 0–127 half-damper sweep vs binary on/off switch"
                >
                  {pedal.continuous ? 'Continuous' : 'Switch'}
                </button>
              </div>

              <button
                type="button"
                disabled={pedal.fn === 'off'}
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  draggingPedalRef.current = pedal.id;
                  if (pedal.continuous && pedal.fn === 'sustain' && settings.halfDamperEnabled) {
                    const v = computeContinuousValueFromPointer(e.currentTarget, e.clientX);
                    onVirtualPedalChange(pedal.id, Math.max(24, v));
                  } else {
                    onVirtualPedalChange(pedal.id, 127);
                  }
                }}
                onPointerMove={(e) => {
                  if (draggingPedalRef.current !== pedal.id) return;
                  if (pedal.continuous) {
                    const v = computeContinuousValueFromPointer(e.currentTarget, e.clientX);
                    onVirtualPedalChange(pedal.id, v);
                  }
                }}
                onPointerUp={(e) => {
                  if (draggingPedalRef.current === pedal.id) {
                    draggingPedalRef.current = null;
                    e.currentTarget.releasePointerCapture?.(e.pointerId);
                    onVirtualPedalChange(pedal.id, 0);
                  }
                }}
                onPointerCancel={() => {
                  if (draggingPedalRef.current === pedal.id) {
                    draggingPedalRef.current = null;
                    onVirtualPedalChange(pedal.id, 0);
                  }
                }}
                className={`min-h-[44px] w-full touch-none select-none rounded-lg border border-dashed px-3 py-2.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                  isActive
                    ? `border-solid ${accent.padActive}`
                    : 'border-[#2d3850] bg-[#11151e] text-slate-300 hover:border-slate-500'
                }`}
              >
                {pedal.continuous && pedal.fn === 'sustain' && settings.halfDamperEnabled
                  ? `Hold or Drag Across for Half-Damper (${pct}%)`
                  : `Hold to Test ${accent.label}`}
              </button>
            </div>
          );
        })}
      </div>

      <div className="mt-4 flex flex-col gap-3 rounded-lg border border-[#1f293c] bg-[#0d121b] p-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            role="switch"
            aria-checked={settings.halfDamperEnabled}
            onClick={() =>
              onUpdateSettings({ halfDamperEnabled: !settings.halfDamperEnabled })
            }
            className={`min-h-[34px] whitespace-nowrap rounded-md border px-3 py-1 text-xs font-semibold transition-colors ${
              settings.halfDamperEnabled
                ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                : 'border-[#2a3347] bg-[#151b28] text-slate-400'
            }`}
          >
            Half-Damper Physics: {settings.halfDamperEnabled ? 'Continuous' : 'On/Off Switch'}
          </button>

          <span className="font-mono text-xs tabular-nums text-slate-400">
            String Decay τ:{' '}
            <strong className="font-medium text-sky-300">
              {currentDamperTau === Infinity ? 'Open (∞)' : `${currentDamperTau.toFixed(2)} s`}
            </strong>
          </span>
        </div>

        <div className="flex items-center gap-3 sm:w-52">
          <label htmlFor="hd-curve" className="whitespace-nowrap text-xs text-slate-400">
            Half Curve
          </label>
          <input
            id="hd-curve"
            type="range"
            min={0.5}
            max={1.8}
            step={0.05}
            disabled={!settings.halfDamperEnabled}
            value={settings.halfDamperCurve}
            onChange={(e) =>
              onUpdateSettings({ halfDamperCurve: parseFloat(e.target.value) })
            }
            className="studio-slider disabled:opacity-40"
          />
          <span className="w-9 text-right font-mono text-xs tabular-nums text-slate-300">
            {settings.halfDamperCurve.toFixed(2)}
          </span>
        </div>
      </div>
    </section>
  );
}
