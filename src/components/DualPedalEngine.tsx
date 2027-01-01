import { useRef } from 'react';
import { Check, ChevronRight, Radio, RefreshCw, Repeat, ScanSearch, Usb, X } from 'lucide-react';
import { PedalCalibration } from './PedalCalibration';
import { getEffectivePedalSource, getStandardCcForFunction } from '../hooks/useDualPedals';
import type {
  MidiPortInfo,
  PedalConfig,
  PedalDetectionCandidate,
  PedalFunction,
  PedalId,
  PedalRawReading,
  PedalInputSource,
  PedalSourceMode,
  PreferredMidiPorts,
  StudioSettings,
} from '../types/midi';

interface DualPedalEngineProps {
  pedals: PedalConfig[];
  pedalValues: Record<PedalId, number>;
  rawPedalReadings: Partial<Record<PedalId, PedalRawReading>>;
  learningPedalId: PedalId | null;
  isDetectingPedals: boolean;
  detectedCandidates: PedalDetectionCandidate[];
  activePianoName: string | null;
  externalPedalDeviceName: string | null;
  usbConnected: boolean;
  midiInputs: MidiPortInfo[];
  selectedPorts: {
    keyboardInputId: string;
    pedalInputId: string;
    outputId: string;
  };
  preferredPorts: PreferredMidiPorts;
  settings: StudioSettings;
  onConnectUsb: () => void;
  onUpdatePortRouting: (
    partial: Partial<{ keyboardInputId: string; pedalInputId: string; outputId: string }>,
    options?: { syncSourceModeOnClear?: boolean }
  ) => void;
  onChangePedalSourceMode: (mode: PedalSourceMode) => void;
  onSetPedalCount: (count: PedalId) => void;
  onUpdatePedal: (id: PedalId, partial: Partial<PedalConfig>) => void;
  onToggleLearn: (id: PedalId) => void;
  onStartPedalDetection: () => void;
  onCancelPedalDetection: () => void;
  onApplyDetectedPedals: () => void;
  onUpdateSettings: (partial: Partial<StudioSettings>) => void;
}

const SOURCE_MODES: Array<{ id: PedalSourceMode; label: string }> = [
  { id: 'piano', label: 'Piano Built-in' },
  { id: 'external', label: 'External Adapter (USB)' },
  { id: 'both', label: 'Both' },
];

const PEDAL_COUNTS: PedalId[] = [1, 2, 3];

function getFunctionMeta(fn: PedalFunction): {
  dot: string;
  bar: string;
  shortLabel: string;
} {
  switch (fn) {
    case 'sustain':
      return {
        dot: 'bg-sky-500 dark:bg-sky-400',
        bar: 'bg-gradient-to-r from-sky-600 to-sky-400',
        shortLabel: 'Sustain',
      };
    case 'sostenuto':
      return {
        dot: 'bg-amber-500 dark:bg-amber-400',
        bar: 'bg-gradient-to-r from-amber-600 to-amber-400',
        shortLabel: 'Sostenuto',
      };
    case 'soft':
      return {
        dot: 'bg-pink-500 dark:bg-pink-400',
        bar: 'bg-gradient-to-r from-pink-600 to-pink-400',
        shortLabel: 'Soft',
      };
    case 'off':
    default:
      return {
        dot: 'bg-slate-400 dark:bg-slate-600',
        bar: 'bg-slate-400 dark:bg-slate-600',
        shortLabel: 'Disabled',
      };
  }
}

function getLiveReadout(fn: PedalFunction, value: number, halfDamperEnabled: boolean): string {
  const pct = Math.round((value / 127) * 100);
  if (fn === 'off') return 'Disabled';
  if (fn === 'sustain' && halfDamperEnabled) {
    if (pct >= 80) return 'Full';
    if (pct >= 15) return `Half · ${pct}%`;
    return `${pct}%`;
  }
  return value >= 64 ? 'On' : 'Off';
}

function getSensitivityLabel(curve: number): string {
  if (curve < 0.85) return 'Gentle';
  if (curve > 1.15) return 'Sensitive';
  return 'Balanced';
}

function getSourceBadgeLabel(source: PedalInputSource): string {
  return source === 'external' ? 'Adapter' : 'Piano';
}

export function DualPedalEngine({
  pedals,
  pedalValues,
  rawPedalReadings,
  learningPedalId,
  isDetectingPedals,
  detectedCandidates,
  activePianoName,
  externalPedalDeviceName,
  usbConnected,
  midiInputs,
  selectedPorts,
  preferredPorts,
  settings,
  onConnectUsb,
  onUpdatePortRouting,
  onChangePedalSourceMode,
  onSetPedalCount,
  onUpdatePedal,
  onToggleLearn,
  onStartPedalDetection,
  onCancelPedalDetection,
  onApplyDetectedPedals,
  onUpdateSettings,
}: DualPedalEngineProps) {
  const detailsRef = useRef<HTMLDetailsElement | null>(null);
  const sourceMode = settings.pedalSourceMode;

  const hasCustomCc = pedals.some((p) => {
    const stdCc = getStandardCcForFunction(p.fn);
    return stdCc !== null && p.cc !== stdCc;
  });
  const hasInverted = pedals.some((p) => p.invert);
  const hasCustomHalfDamperCurve = Math.abs(settings.halfDamperCurve - 1.0) >= 0.05;

  const advancedSummaryParts: string[] = [];
  if (hasCustomCc) advancedSummaryParts.push('Custom CC');
  if (hasInverted) advancedSummaryParts.push('Inverted');
  if (!settings.halfDamperEnabled) {
    advancedSummaryParts.push('Half-Damper Off');
  } else if (hasCustomHalfDamperCurve) {
    advancedSummaryParts.push(getSensitivityLabel(settings.halfDamperCurve));
  }
  const advancedSummaryHint =
    advancedSummaryParts.length > 0
      ? advancedSummaryParts.join(' · ')
      : 'CC mapping, polarity & sensitivity';

  const nonKeyboardInputs = midiInputs.filter((p) => p.id !== selectedPorts.keyboardInputId);
  const keyboardInputs = midiInputs.filter((p) => p.id === selectedPorts.keyboardInputId);

  const missingDetectionHardware =
    (sourceMode === 'piano' && !activePianoName) ||
    (sourceMode === 'external' && !externalPedalDeviceName) ||
    (sourceMode === 'both' && !activePianoName && !externalPedalDeviceName);

  const detectionPrompt =
    sourceMode === 'piano'
      ? 'Step on and release each pedal plugged into your piano once, then click Apply.'
      : sourceMode === 'external'
        ? 'Step on and release each pedal plugged into your USB adapter once, then click Apply.'
        : 'Step on and release each connected pedal (piano or USB adapter) once, then click Apply.';

  return (
    <section
      id="pedals"
      aria-label="Pedal source, layout, and advanced MIDI calibration"
      className="flex flex-col rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5 dark:border-[#232b3d] dark:bg-[#11151e] dark:shadow-none"
    >
      {/* Header */}
      <div className="mb-4">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Pedals</h2>
        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
          Choose where your pedals connect and what each pedal controls.
        </p>
      </div>

      {/* Pedal Source Selector (Piano Built-in / External Adapter / Both) */}
      <div className="mb-4 flex flex-col gap-2.5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
            Pedal Source
          </span>
          <div
            role="radiogroup"
            aria-label="Pedal input source"
            className="grid grid-cols-1 gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1 sm:inline-grid sm:grid-cols-3 dark:border-[#232b3d] dark:bg-[#0a0c10]"
          >
            {SOURCE_MODES.map((mode) => {
              const checked = sourceMode === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  role="radio"
                  aria-checked={checked}
                  onClick={() => onChangePedalSourceMode(mode.id)}
                  className={`min-h-[40px] whitespace-nowrap rounded-lg px-3 py-1.5 text-center text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 ${
                    checked
                      ? 'bg-white text-sky-700 shadow-xs dark:bg-[#182032] dark:text-sky-200 dark:shadow-none'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {mode.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Contextual source status / inline USB adapter picker */}
        {sourceMode === 'piano' ? (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 text-xs text-slate-600 dark:border-[#1f2636] dark:bg-[#0d1017] dark:text-slate-400">
            {activePianoName ? (
              <>
                <span>Using:</span>
                <strong className="font-medium text-emerald-700 dark:text-emerald-400">
                  {activePianoName}
                </strong>
              </>
            ) : (
              <span>No MIDI piano connected — connect in Connections or use keyboard shortcuts.</span>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-2.5 rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 dark:border-[#1f293c] dark:bg-[#0d121b]">
            {!usbConnected ? (
              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                  Plug in your USB pedal adapter (e.g. DOREMiDi MPC-10) and click Connect.
                </p>
                <button
                  type="button"
                  onClick={onConnectUsb}
                  className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-sky-600 bg-sky-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-sky-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 dark:border-sky-500/60"
                >
                  <Usb className="h-4 w-4" aria-hidden="true" />
                  Connect USB Adapter
                </button>
              </div>
            ) : (
              <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                <div className="flex-1">
                  <label
                    htmlFor="pedal-adapter-select"
                    className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300"
                  >
                    USB Pedal Adapter
                  </label>
                  <select
                    id="pedal-adapter-select"
                    value={selectedPorts.pedalInputId}
                    onChange={(e) =>
                      onUpdatePortRouting(
                        { pedalInputId: e.target.value },
                        { syncSourceModeOnClear: false }
                      )
                    }
                    className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-900 focus:border-sky-500 focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 dark:border-[#2a3347] dark:bg-[#11151e] dark:text-slate-100"
                  >
                    <option value="">Select USB pedal adapter…</option>
                    {nonKeyboardInputs.map((port) => (
                      <option key={port.id} value={port.id}>
                        {port.name}
                      </option>
                    ))}
                    {keyboardInputs.map((port) => (
                      <option key={port.id} value={port.id}>
                        {port.name} (Keyboard)
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  onClick={onConnectUsb}
                  className="inline-flex min-h-[40px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-slate-400 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 dark:border-[#2a3347] dark:bg-[#11151e] dark:text-slate-300 dark:hover:border-slate-500 dark:hover:text-white"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  Refresh USB
                </button>
              </div>
            )}

            {(sourceMode === 'both' ||
              (preferredPorts.pedalInputName && !selectedPorts.pedalInputId)) && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                {sourceMode === 'both' && (
                  <span>
                    Piano:{' '}
                    <strong
                      className={
                        activePianoName
                          ? 'font-medium text-emerald-700 dark:text-emerald-400'
                          : 'font-normal text-slate-500 dark:text-slate-400'
                      }
                    >
                      {activePianoName ?? 'Not connected'}
                    </strong>
                  </span>
                )}
                {preferredPorts.pedalInputName && !selectedPorts.pedalInputId && (
                  <span>Saved adapter: {preferredPorts.pedalInputName}</span>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Pedal Count Segmented Control + Auto-Detect */}
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2.5">
        <div
          role="radiogroup"
          aria-label="Number of pedals"
          className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-[#232b3d] dark:bg-[#0a0c10]"
        >
          {PEDAL_COUNTS.map((count) => {
            const active = pedals.length === count;
            return (
              <button
                key={count}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => onSetPedalCount(count)}
                className={`min-h-[38px] whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-[#182032] dark:text-slate-100 dark:shadow-none'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {count} {count === 1 ? 'Pedal' : 'Pedals'}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={isDetectingPedals ? onCancelPedalDetection : onStartPedalDetection}
          className={`inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-xl border px-3.5 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 ${
            isDetectingPedals
              ? 'border-amber-400/70 bg-amber-50 text-amber-800 dark:border-amber-400/60 dark:bg-amber-500/20 dark:text-amber-200'
              : 'border-sky-500/40 bg-sky-50 text-sky-800 hover:bg-sky-100 dark:border-sky-500/60 dark:bg-sky-500/15 dark:text-sky-200 dark:hover:bg-sky-500/25'
          }`}
        >
          {isDetectingPedals ? (
            <X className="h-4 w-4" aria-hidden="true" />
          ) : (
            <ScanSearch className="h-4 w-4" aria-hidden="true" />
          )}
          {isDetectingPedals ? 'Cancel' : 'Auto-Detect'}
        </button>
      </div>

      {/* Inline Auto-Detect Banner (shown only while actively listening) */}
      {isDetectingPedals && (
        <div
          role="region"
          aria-label="Auto-detect pedals"
          className="mb-3.5 rounded-xl border border-sky-300 bg-sky-50/70 p-3.5 dark:border-sky-500/40 dark:bg-[#0c1320]"
        >
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-sky-900 dark:text-sky-200">
                Listening for pedals ({detectedCandidates.length}/3 detected)
              </p>
              <p className="mt-0.5 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
                {detectionPrompt}
              </p>
              {missingDetectionHardware && (
                <p className="mt-1.5 text-xs font-medium text-amber-800 dark:text-amber-300">
                  {sourceMode === 'external'
                    ? 'No USB pedal adapter is selected yet.'
                    : 'No matching MIDI device is connected yet.'}
                </p>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                disabled={detectedCandidates.length === 0}
                onClick={onApplyDetectedPedals}
                className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-emerald-600 bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 disabled:cursor-not-allowed disabled:opacity-40 dark:border-emerald-500/60"
              >
                <Check className="h-4 w-4" aria-hidden="true" />
                Apply ({detectedCandidates.length})
              </button>
              <button
                type="button"
                onClick={onCancelPedalDetection}
                className="inline-flex min-h-[38px] items-center whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 dark:border-[#2a3347] dark:bg-[#11151e] dark:text-slate-300 dark:hover:text-white"
              >
                Cancel
              </button>
            </div>
          </div>

          {detectedCandidates.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {detectedCandidates.map((cand) => {
                const meta = getFunctionMeta(cand.suggestedFn);
                return (
                  <div
                    key={`${cand.source}:${cand.cc}`}
                    className="inline-flex items-center gap-2 rounded-lg border border-sky-200 bg-white px-3 py-1.5 text-xs dark:border-[#26354d] dark:bg-[#101726]"
                  >
                    <span className={`h-2 w-2 rounded-full ${meta.dot}`} aria-hidden="true" />
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {meta.shortLabel}
                    </span>
                    {sourceMode === 'both' && (
                      <span className="text-slate-500 dark:text-slate-400">
                        {getSourceBadgeLabel(cand.source)}
                      </span>
                    )}
                    <span className="font-mono text-[11px] tabular-nums text-sky-700 dark:text-sky-300">
                      CC {cand.cc}
                    </span>
                    {cand.invert && (
                      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-500/20 dark:text-amber-200">
                        Inverted
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Clean Stacked Pedal Rows */}
      <div className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-slate-50/40 dark:divide-[#1f2636] dark:border-[#232b3d] dark:bg-[#0d1017]">
        {pedals.map((pedal) => {
          const val = pedalValues[pedal.id] ?? 0;
          const pct = Math.round((val / 127) * 100);
          const meta = getFunctionMeta(pedal.fn);
          const stdCc = getStandardCcForFunction(pedal.fn);
          const hasCustomCcBadge = stdCc !== null && pedal.cc !== stdCc;
          const effectiveSource = getEffectivePedalSource(pedal, sourceMode);
          const isHalfZone =
            pedal.fn === 'sustain' && settings.halfDamperEnabled && pct >= 15 && pct < 80;

          return (
            <div
              key={pedal.id}
              className={`flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-4 ${
                pedal.fn === 'off' ? 'opacity-65' : ''
              }`}
            >
              {/* Left: Identity, subtle override pills, and slim live response bar */}
              <div className="flex min-w-0 flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${meta.dot}`} aria-hidden="true" />
                  <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {pedal.label}
                  </span>
                  {hasCustomCcBadge && (
                    <span className="rounded-md border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-600 dark:border-[#2a3347] dark:bg-[#151b28] dark:text-slate-300">
                      CC {pedal.cc}
                    </span>
                  )}
                  {pedal.invert && (
                    <span className="rounded-md border border-amber-300/70 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 dark:border-amber-500/40 dark:bg-amber-500/15 dark:text-amber-200">
                      Inverted
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2.5">
                  <div className="h-1.5 w-36 overflow-hidden rounded-full bg-slate-200 sm:w-44 dark:bg-[#1c2333]">
                    <div
                      style={{ width: `${pct}%` }}
                      className={`h-full transition-[width] duration-75 ${
                        isHalfZone ? 'bg-gradient-to-r from-violet-500 to-sky-400' : meta.bar
                      }`}
                    />
                  </div>
                  <span className="min-w-[4.5rem] font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-400">
                    {getLiveReadout(pedal.fn, val, settings.halfDamperEnabled)}
                  </span>
                </div>
              </div>

              {/* Right: Optional Source selector (Both mode only) + Function selector */}
              <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                {sourceMode === 'both' && (
                  <select
                    aria-label={`Input source for ${pedal.label}`}
                    value={effectiveSource}
                    onChange={(e) =>
                      onUpdatePedal(pedal.id, { source: e.target.value as PedalInputSource })
                    }
                    className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-sky-500 focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 dark:border-[#2a3347] dark:bg-[#11151e] dark:text-slate-100"
                  >
                    <option value="piano">
                      {activePianoName ? `Piano` : 'Piano'}
                    </option>
                    <option value="external">
                      {externalPedalDeviceName ? `Adapter` : 'Adapter'}
                    </option>
                  </select>
                )}

                <select
                  id={`pedal-fn-${pedal.id}`}
                  aria-label={`Function for ${pedal.label}`}
                  value={pedal.fn}
                  onChange={(e) =>
                    onUpdatePedal(pedal.id, { fn: e.target.value as PedalFunction })
                  }
                  className="min-h-[40px] min-w-[155px] flex-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-900 focus:border-sky-500 focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 sm:flex-none dark:border-[#2a3347] dark:bg-[#11151e] dark:text-slate-100"
                >
                  <option value="sustain">Sustain</option>
                  <option value="sostenuto">Sostenuto</option>
                  <option value="soft">Soft (Una Corda)</option>
                  <option value="off">Disabled</option>
                </select>
              </div>
            </div>
          );
        })}
      </div>

      {/* Collapsible Advanced MIDI & Half-Damper Disclosure */}
      <details
        ref={detailsRef}
        className="studio-disclosure group mt-4 border-t border-slate-200 pt-3 dark:border-[#1f2636]"
        onToggle={(e) => {
          if (!e.currentTarget.open && learningPedalId !== null) {
            onToggleLearn(learningPedalId);
          }
        }}
      >
        <summary className="flex min-h-[40px] cursor-pointer list-none flex-wrap items-center justify-between gap-2 rounded-lg text-xs font-semibold text-slate-700 hover:text-slate-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 dark:text-slate-300 dark:hover:text-white [&::-webkit-details-marker]:hidden">
          <span className="inline-flex items-center gap-1.5">
            <ChevronRight
              className="h-4 w-4 shrink-0 text-slate-500 transition-transform group-open:rotate-90 dark:text-slate-400"
              aria-hidden="true"
            />
            <span>Advanced MIDI &amp; Half-Damper Settings</span>
          </span>
          <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
            {advancedSummaryHint}
          </span>
        </summary>

        <div className="mt-3 flex flex-col gap-5 rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-[#1f2636] dark:bg-[#0d121b]">
          {/* Subsection 1: MIDI Mapping & Polarity */}
          <div>
            <h3 className="mb-2.5 text-xs font-semibold text-slate-900 dark:text-slate-200">
              MIDI Mapping &amp; Polarity
            </h3>
            <div className="divide-y divide-slate-200/80 dark:divide-[#1f2636]">
              {pedals.map((pedal) => {
                const isLearning = learningPedalId === pedal.id;
                const meta = getFunctionMeta(pedal.fn);
                const effectiveSource = getEffectivePedalSource(pedal, sourceMode);
                return (
                  <div
                    key={pedal.id}
                    className="grid gap-2.5 py-2.5 first:pt-0 last:pb-0"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                      <div className="flex items-center gap-2 text-xs">
                        <span className={`h-2 w-2 rounded-full ${meta.dot}`} aria-hidden="true" />
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          {pedal.label} · {meta.shortLabel}
                        </span>
                        {sourceMode === 'both' && (
                          <span className="text-slate-500 dark:text-slate-400">
                            · {getSourceBadgeLabel(effectiveSource)}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <div className="inline-flex items-center gap-1.5">
                          <label
                            htmlFor={`pedal-cc-${pedal.id}`}
                            className="text-[11px] font-medium text-slate-600 dark:text-slate-400"
                          >
                            CC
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
                            className="min-h-[36px] w-[70px] rounded-lg border border-slate-300 bg-white px-2 py-1 font-mono text-xs tabular-nums text-slate-900 focus:border-sky-500 focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 dark:border-[#2a3347] dark:bg-[#11151e] dark:text-slate-100"
                          />
                        </div>

                        <button
                          type="button"
                          onClick={() => onToggleLearn(pedal.id)}
                          className={`inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 ${
                            isLearning
                              ? 'border-amber-400 bg-amber-400 text-slate-950'
                              : 'border-slate-300 bg-white text-slate-700 hover:border-amber-400 hover:text-amber-700 dark:border-[#2a3347] dark:bg-[#151b28] dark:text-slate-300 dark:hover:border-amber-400/50 dark:hover:text-amber-200'
                          }`}
                        >
                          <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                          {isLearning ? 'Press pedal…' : 'MIDI Learn'}
                        </button>

                        <button
                          type="button"
                          onClick={() => onUpdatePedal(pedal.id, { invert: !pedal.invert })}
                          aria-pressed={pedal.invert}
                          title="Flip polarity for normally-closed sustain or switch pedals"
                          className={`inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 ${
                            pedal.invert
                              ? 'border-sky-500/40 bg-sky-50 text-sky-800 dark:border-sky-500/50 dark:bg-sky-500/15 dark:text-sky-200'
                              : 'border-slate-300 bg-white text-slate-600 hover:text-slate-900 dark:border-[#2a3347] dark:bg-[#151b28] dark:text-slate-400 dark:hover:text-slate-200'
                          }`}
                        >
                          <Repeat className="h-3.5 w-3.5" aria-hidden="true" />
                          {pedal.invert ? 'Inverted' : 'Normal'}
                        </button>
                      </div>
                    </div>
                    {pedal.fn !== 'off' && (
                      <PedalCalibration
                        key={`${pedal.id}:${pedal.cc}:${effectiveSource}:${activePianoName}:${externalPedalDeviceName}`}
                        pedal={pedal}
                        raw={rawPedalReadings[pedal.id]?.cc === pedal.cc &&
                          rawPedalReadings[pedal.id]?.source === effectiveSource
                          ? rawPedalReadings[pedal.id]?.value ?? null
                          : null}
                        effective={pedalValues[pedal.id] ?? 0}
                        halfDamperEnabled={settings.halfDamperEnabled}
                        onChange={(partial) => onUpdatePedal(pedal.id, partial)}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Subsection 2: Half-Damper Sustain */}
          <div className="border-t border-slate-200/80 pt-4 dark:border-[#1f2636]">
            <h3 className="mb-3 text-xs font-semibold text-slate-900 dark:text-slate-200">
              Half-Damper Sustain
            </h3>

            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center justify-between gap-4 sm:justify-start">
                <div>
                  <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Half-Damper Mode
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Standard on/off sustain pedals work normally in Continuous mode.
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={settings.halfDamperEnabled}
                  onClick={() =>
                    onUpdateSettings({ halfDamperEnabled: !settings.halfDamperEnabled })
                  }
                  className={`min-h-[38px] shrink-0 whitespace-nowrap rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 ${
                    settings.halfDamperEnabled
                      ? 'border-sky-500/40 bg-sky-50 text-sky-800 dark:border-sky-500/60 dark:bg-sky-500/15 dark:text-sky-200'
                      : 'border-slate-300 bg-white text-slate-600 dark:border-[#2a3347] dark:bg-[#151b28] dark:text-slate-400'
                  }`}
                >
                  {settings.halfDamperEnabled ? 'Continuous' : 'On/Off Only'}
                </button>
              </div>

              <div className="flex flex-col gap-1.5 sm:w-64">
                <div className="flex items-center justify-between text-xs">
                  <label
                    htmlFor="hd-sensitivity"
                    className="font-medium text-slate-700 dark:text-slate-300"
                  >
                    Half-Damper Sensitivity
                  </label>
                  <button
                    type="button"
                    disabled={!settings.halfDamperEnabled}
                    onClick={() => onUpdateSettings({ halfDamperCurve: 1.0 })}
                    title="Click to reset sensitivity to Balanced (1.0×)"
                    className="font-mono text-[11px] font-medium tabular-nums text-sky-700 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 disabled:opacity-40 disabled:no-underline dark:text-sky-300"
                  >
                    {getSensitivityLabel(settings.halfDamperCurve)} ·{' '}
                    {settings.halfDamperCurve.toFixed(1)}×
                  </button>
                </div>
                <input
                  id="hd-sensitivity"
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
              </div>
            </div>
          </div>
        </div>
      </details>
    </section>
  );
}
