import { useRef } from 'react';
import { Check, Plus, Radio, Repeat, ScanSearch, Trash2, X } from 'lucide-react';
import type {
  PedalConfig,
  PedalDetectionCandidate,
  PedalFunction,
  PedalId,
  PedalPresetId,
  StudioSettings,
} from '../types/midi';

interface DualPedalEngineProps {
  pedals: PedalConfig[];
  pedalValues: Record<PedalId, number>;
  activePreset: PedalPresetId;
  learningPedalId: PedalId | null;
  isDetectingPedals: boolean;
  detectedCandidates: PedalDetectionCandidate[];
  activePianoName: string | null;
  externalPedalDeviceName: string | null;
  activePedalDeviceName: string | null;
  settings: StudioSettings;
  currentDamperTau: number;
  onApplyPreset: (preset: Exclude<PedalPresetId, 'custom'>) => void;
  onUpdatePedal: (id: PedalId, partial: Partial<PedalConfig>) => void;
  onAddPedal: () => void;
  onRemovePedal: (id: PedalId) => void;
  onToggleLearn: (id: PedalId) => void;
  onStartPedalDetection: () => void;
  onCancelPedalDetection: () => void;
  onApplyDetectedPedals: () => void;
  onVirtualPedalChange: (id: PedalId, value: number) => void;
  onUpdateSettings: (partial: Partial<StudioSettings>) => void;
}

const PRESETS: Array<{ id: Exclude<PedalPresetId, 'custom'>; label: string }> = [
  { id: 'single-sustain', label: '1 Pedal (Sustain)' },
  { id: 'concert', label: '2 Pedals (Sustain + Sostenuto)' },
  { id: 'soft-sustain', label: '2 Pedals (Sustain + Soft)' },
  { id: 'triple-grand', label: '3 Pedals (Grand Full)' },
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
        topBar: 'border-t-sky-500 dark:border-t-sky-400',
        fill: 'bg-gradient-to-r from-sky-600 to-sky-400',
        padActive:
          'border-sky-500 bg-sky-50 text-sky-900 dark:border-sky-400 dark:bg-sky-500/20 dark:text-sky-100',
        label: 'Half-Damper Sustain',
      };
    case 'sostenuto':
      return {
        topBar: 'border-t-amber-500 dark:border-t-amber-400',
        fill: 'bg-gradient-to-r from-amber-600 to-amber-400',
        padActive:
          'border-amber-500 bg-amber-50 text-amber-900 dark:border-amber-400 dark:bg-amber-500/20 dark:text-amber-100',
        label: 'Sostenuto',
      };
    case 'soft':
      return {
        topBar: 'border-t-pink-500 dark:border-t-pink-400',
        fill: 'bg-gradient-to-r from-pink-600 to-pink-400',
        padActive:
          'border-pink-500 bg-pink-50 text-pink-900 dark:border-pink-400 dark:bg-pink-500/20 dark:text-pink-100',
        label: 'Una Corda Soft',
      };
    case 'off':
    default:
      return {
        topBar: 'border-t-slate-400 dark:border-t-slate-600',
        fill: 'bg-slate-400 dark:bg-slate-600',
        padActive:
          'border-slate-400 bg-slate-100 text-slate-600 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-400',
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
  isDetectingPedals,
  detectedCandidates,
  activePianoName,
  externalPedalDeviceName,
  activePedalDeviceName,
  settings,
  currentDamperTau,
  onApplyPreset,
  onUpdatePedal,
  onAddPedal,
  onRemovePedal,
  onToggleLearn,
  onStartPedalDetection,
  onCancelPedalDetection,
  onApplyDetectedPedals,
  onVirtualPedalChange,
  onUpdateSettings,
}: DualPedalEngineProps) {
  const draggingPedalRef = useRef<PedalId | null>(null);

  const computeContinuousValueFromPointer = (el: HTMLElement, clientX: number): number => {
    const rect = el.getBoundingClientRect();
    const norm = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return Math.round(norm * 127);
  };

  const hasAutoDetected = pedals.some((p) => p.autoDetected);
  const pedalCountLabel = externalPedalDeviceName
    ? `${pedals.length} ${pedals.length === 1 ? 'Pedal' : 'Pedals'} · 1 External Interface${
        hasAutoDetected ? ' (Auto)' : ''
      }`
    : `${pedals.length} Piano ${pedals.length === 1 ? 'Pedal' : 'Pedals'} · 0 External Pedals${
        hasAutoDetected ? ' (Auto)' : ''
      }`;
  const sourceLabel =
    activePianoName && externalPedalDeviceName
      ? `${activePianoName} + ${externalPedalDeviceName}`
      : externalPedalDeviceName
        ? `${externalPedalDeviceName} (External)`
        : activePianoName
          ? `${activePianoName} (Built-in)`
          : activePedalDeviceName;

  const gridColsClass =
    pedals.length === 1
      ? 'grid-cols-1'
      : pedals.length === 3
        ? 'grid-cols-1 lg:grid-cols-3'
        : 'grid-cols-1 sm:grid-cols-2';

  return (
    <section
      id="pedals"
      aria-label="Pedal engine, auto-detection wizard, and continuous half-damper physics"
      className="flex flex-col rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5 dark:border-[#232b3d] dark:bg-[#11151e] dark:shadow-none"
    >
      {/* Header: Pedal Engine + Connected Pedal Source + Piano/External Pedal Count */}
      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-200">Pedal Engine</h2>
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
          <span>
            Source:{' '}
            <strong
              className={
                sourceLabel
                  ? 'font-medium text-emerald-700 dark:text-emerald-400'
                  : 'font-normal text-slate-400 dark:text-slate-500'
              }
            >
              {sourceLabel ?? 'Not connected'}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono text-slate-700 dark:text-slate-300">{pedalCountLabel}</span>
        </div>
      </div>

      {/* Controls: Detect Pedals Wizard + Add Pedal + Quick Layouts */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={isDetectingPedals ? onCancelPedalDetection : onStartPedalDetection}
            className={`inline-flex min-h-[42px] items-center gap-1.5 whitespace-nowrap rounded-xl border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              isDetectingPedals
                ? 'border-amber-400/70 bg-amber-50 text-amber-800 dark:border-amber-400/60 dark:bg-amber-500/20 dark:text-amber-200'
                : 'border-sky-500/40 bg-sky-50 text-sky-800 hover:bg-sky-100 dark:border-sky-500/60 dark:bg-sky-500/15 dark:text-sky-200 dark:hover:bg-sky-500/25'
            }`}
          >
            <ScanSearch className="h-4 w-4" aria-hidden="true" />
            {isDetectingPedals ? 'Cancel Detection' : 'Detect Pedals'}
          </button>

          {pedals.length < 3 && (
            <button
              type="button"
              onClick={onAddPedal}
              className="inline-flex min-h-[42px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-slate-400 hover:text-slate-900 dark:border-[#2a3347] dark:bg-[#0d1017] dark:text-slate-300 dark:hover:border-slate-500 dark:hover:text-slate-100"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add Pedal ({pedals.length}/3)
            </button>
          )}
        </div>

        <div
          role="group"
          aria-label="Pedal layout presets"
          className="flex flex-wrap gap-1.5"
        >
          {PRESETS.map((preset) => {
            const active = activePreset === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onApplyPreset(preset.id)}
                className={`min-h-[38px] whitespace-nowrap rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? 'border-sky-500/40 bg-sky-50 text-sky-800 dark:border-sky-500/60 dark:bg-sky-500/15 dark:text-sky-200'
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300 hover:text-slate-900 dark:border-[#232b3d] dark:bg-[#0d1017] dark:text-slate-400 dark:hover:border-slate-600 dark:hover:text-slate-200'
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Inline Guided Detect Pedals Wizard */}
      {isDetectingPedals && (
        <div
          role="region"
          aria-label="Guided pedal detection wizard"
          className="mb-4 rounded-xl border border-sky-300 bg-sky-50/70 p-4 dark:border-sky-500/40 dark:bg-[#0c1320]"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h3 className="text-xs font-semibold text-sky-900 dark:text-sky-200">
                Listening for Pedals ({detectedCandidates.length} of 3 detected)
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                Press and release each connected pedal one by one. We automatically detect how many
                pedals are plugged in, their CC numbers, Continuous Half-Damper vs. Switch behavior,
                and inverted polarity.
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                disabled={detectedCandidates.length === 0}
                onClick={onApplyDetectedPedals}
                className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-emerald-600 bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-40 dark:border-emerald-500/60"
              >
                <Check className="h-4 w-4" aria-hidden="true" />
                Apply Detected ({detectedCandidates.length})
              </button>

              <button
                type="button"
                onClick={onCancelPedalDetection}
                className="inline-flex min-h-[40px] items-center gap-1 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 dark:border-[#2a3347] dark:bg-[#11151e] dark:text-slate-300 dark:hover:text-white"
              >
                <X className="h-4 w-4" aria-hidden="true" />
                Cancel
              </button>
            </div>
          </div>

          {detectedCandidates.length === 0 ? (
            <p className="mt-3 font-mono text-xs text-slate-600 dark:text-slate-400">
              Waiting for MIDI CC input… step on your first pedal now.
            </p>
          ) : (
            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {detectedCandidates.map((cand, index) => {
                const accent = getFunctionAccent(cand.suggestedFn);
                return (
                  <div
                    key={cand.cc}
                    className="rounded-lg border border-sky-200 bg-white p-3 text-xs dark:border-[#26354d] dark:bg-[#101726]"
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        Detected #{index + 1} · {accent.label}
                      </span>
                      <span className="font-mono tabular-nums text-sky-700 dark:text-sky-300">
                        CC {cand.cc}
                      </span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      <span>{cand.continuous ? 'Continuous Half-Damper' : 'Switch'}</span>
                      <span aria-hidden="true">·</span>
                      <span>{cand.invert ? 'Inverted' : 'Normal'}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums text-slate-700 dark:text-slate-300">
                        Val {cand.lastValue} ({cand.minValue}–{cand.maxValue})
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Dynamic 1–3 Pedal Cards */}
      <div className={`grid gap-4 ${gridColsClass}`}>
        {pedals.map((pedal) => {
          const val = pedalValues[pedal.id] ?? 0;
          const pct = Math.round((val / 127) * 100);
          const isLearning = learningPedalId === pedal.id;
          const accent = getFunctionAccent(pedal.fn);
          const isHalfZone =
            pedal.fn === 'sustain' && settings.halfDamperEnabled && pct >= 15 && pct < 80;
          const isActive = val >= (pedal.fn === 'sustain' && settings.halfDamperEnabled ? 19 : 64);

          return (
            <div
              key={pedal.id}
              className={`flex flex-col gap-3 rounded-xl border border-slate-200 border-t-2 bg-slate-50/75 p-4 dark:border-[#232b3d] dark:bg-[#0d1017] ${accent.topBar} ${
                pedal.fn === 'off' ? 'opacity-65' : ''
              }`}
            >
              <div className="flex items-baseline justify-between gap-2">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {pedal.label}
                  </h3>
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    {pedal.continuous ? 'Continuous' : 'Switch'}
                    {pedal.autoDetected ? ' · Auto' : ''}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-medium tabular-nums text-slate-700 dark:text-slate-300">
                    {getZoneLabel(pedal.fn, val, settings.halfDamperEnabled)}
                  </span>
                  {pedals.length > 1 && (
                    <button
                      type="button"
                      onClick={() => onRemovePedal(pedal.id)}
                      aria-label={`Remove ${pedal.label}`}
                      title={`Remove ${pedal.label}`}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:text-slate-500 dark:hover:bg-[#1a2234] dark:hover:text-rose-300"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>

              <div className="relative h-4 overflow-hidden rounded-full border border-slate-200 bg-slate-200/80 dark:border-[#232b3d] dark:bg-[#07090e]">
                {pedal.fn === 'sustain' && settings.halfDamperEnabled && (
                  <div
                    aria-hidden="true"
                    title="Calibrated Half-Damper Zone (15%–80%)"
                    className="pointer-events-none absolute top-0 bottom-0 left-[15%] z-10 w-[65%] border-x border-dashed border-slate-600/35 dark:border-white/25"
                  />
                )}
                <div
                  style={{ width: `${pct}%` }}
                  className={`h-full transition-[width] duration-75 ${
                    isHalfZone ? 'bg-gradient-to-r from-violet-500 to-sky-400' : accent.fill
                  }`}
                />
              </div>

              <div className="grid grid-cols-[1fr_84px] gap-2.5">
                <div>
                  <label
                    htmlFor={`pedal-fn-${pedal.id}`}
                    className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400"
                  >
                    Assigned Function
                  </label>
                  <select
                    id={`pedal-fn-${pedal.id}`}
                    value={pedal.fn}
                    onChange={(e) =>
                      onUpdatePedal(pedal.id, { fn: e.target.value as PedalFunction })
                    }
                    className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-sky-500 focus:outline-none dark:border-[#2a3347] dark:bg-[#11151e] dark:text-slate-100"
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
                    className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400"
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
                    className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs tabular-nums text-slate-900 focus:border-sky-500 focus:outline-none dark:border-[#2a3347] dark:bg-[#11151e] dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onToggleLearn(pedal.id)}
                  className={`inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
                    isLearning
                      ? 'border-amber-400 bg-amber-400 text-slate-950'
                      : 'border-slate-300 bg-white text-slate-700 hover:border-amber-400 hover:text-amber-700 dark:border-[#2a3347] dark:bg-[#151b28] dark:text-slate-300 dark:hover:border-amber-400/50 dark:hover:text-amber-200'
                  }`}
                >
                  <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                  {isLearning ? 'Step on Pedal…' : 'MIDI Learn'}
                </button>

                <button
                  type="button"
                  onClick={() => onUpdatePedal(pedal.id, { invert: !pedal.invert })}
                  aria-pressed={pedal.invert}
                  className={`inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
                    pedal.invert
                      ? 'border-sky-500/40 bg-sky-50 text-sky-800 dark:border-sky-500/50 dark:bg-sky-500/15 dark:text-sky-200'
                      : 'border-slate-300 bg-white text-slate-600 hover:text-slate-900 dark:border-[#2a3347] dark:bg-[#151b28] dark:text-slate-400 dark:hover:text-slate-200'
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
                  className={`inline-flex min-h-[38px] items-center whitespace-nowrap rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
                    pedal.continuous
                      ? 'border-violet-500/40 bg-violet-50 text-violet-800 dark:border-violet-500/50 dark:bg-violet-500/15 dark:text-violet-200'
                      : 'border-slate-300 bg-white text-slate-600 hover:text-slate-900 dark:border-[#2a3347] dark:bg-[#151b28] dark:text-slate-400 dark:hover:text-slate-200'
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
                className={`min-h-[46px] w-full touch-none select-none rounded-xl border border-dashed px-3 py-2.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                  isActive
                    ? `border-solid ${accent.padActive}`
                    : 'border-slate-300 bg-white text-slate-700 hover:border-slate-400 dark:border-[#2d3850] dark:bg-[#11151e] dark:text-slate-300 dark:hover:border-slate-500'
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

      {/* Half-Damper Physics Calibration Strip */}
      <div className="mt-4 flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50/80 p-4 sm:flex-row sm:items-center sm:justify-between dark:border-[#1f293c] dark:bg-[#0d121b]">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            role="switch"
            aria-checked={settings.halfDamperEnabled}
            onClick={() =>
              onUpdateSettings({ halfDamperEnabled: !settings.halfDamperEnabled })
            }
            className={`min-h-[40px] whitespace-nowrap rounded-xl border px-3.5 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 ${
              settings.halfDamperEnabled
                ? 'border-sky-500/40 bg-sky-50 text-sky-800 dark:border-sky-500/60 dark:bg-sky-500/15 dark:text-sky-200'
                : 'border-slate-300 bg-white text-slate-600 dark:border-[#2a3347] dark:bg-[#151b28] dark:text-slate-400'
            }`}
          >
            Half-Damper Physics: {settings.halfDamperEnabled ? 'Continuous' : 'On/Off Switch'}
          </button>

          <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
            String Decay τ:{' '}
            <strong className="font-medium text-sky-700 dark:text-sky-300">
              {currentDamperTau === Infinity ? 'Open (∞)' : `${currentDamperTau.toFixed(2)} s`}
            </strong>
          </span>
        </div>

        <div className="flex items-center gap-3 sm:w-56">
          <label
            htmlFor="hd-curve"
            className="whitespace-nowrap text-xs font-medium text-slate-600 dark:text-slate-400"
          >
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
          <span className="w-9 text-right font-mono text-xs tabular-nums text-slate-700 dark:text-slate-300">
            {settings.halfDamperCurve.toFixed(2)}
          </span>
        </div>
      </div>
    </section>
  );
}
