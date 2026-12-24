import { SlidersHorizontal } from 'lucide-react';
import type { LivePlayMode, SampleEngineStatus, SoundPresetId } from '../types/midi';
import { getDeviceSoundPreset, getMidiSoundName } from '../utils/midiProtocol';

interface ModeSelectorBarProps {
  liveMode: LivePlayMode;
  soundPreset: SoundPresetId;
  sampleStatus: SampleEngineStatus;
  sampleProgress: number;
  midiOutProgram: number;
  activePianoName: string | null;
  activeMidiOutName: string | null;
  bleConnected: boolean;
  usbConnected: boolean;
  onChangeLiveMode: (mode: LivePlayMode) => void;
  onOpenSettings: () => void;
}

const MODES: Array<{ id: LivePlayMode; label: string }> = [
  { id: 'app-audio', label: 'Device Audio' },
  { id: 'hw-thru', label: 'MIDI Out Thru' },
  { id: 'hybrid', label: 'Hybrid Layer' },
];

export function ModeSelectorBar({
  liveMode,
  soundPreset,
  sampleStatus,
  sampleProgress,
  midiOutProgram,
  activePianoName,
  activeMidiOutName,
  bleConnected,
  usbConnected,
  onChangeLiveMode,
  onOpenSettings,
}: ModeSelectorBarProps) {
  const activePreset = getDeviceSoundPreset(soundPreset);
  const midiOutSoundName = getMidiSoundName(midiOutProgram);
  const isHardwareConnected = Boolean(activePianoName || bleConnected || usbConnected);
  const connectionText = activePianoName
    ? activePianoName
    : usbConnected
      ? 'USB Pedal Connected'
      : 'No MIDI Hardware';

  const loadingSuffix =
    activePreset.usesSamples && sampleStatus === 'loading'
      ? ` (Loading ${sampleProgress}%)`
      : '';

  return (
    <section
      aria-label="Play mode selector and output status"
      className="flex flex-col gap-3 rounded-xl border border-[#232b3d] bg-[#11151e] p-3.5 sm:px-5 lg:flex-row lg:items-center lg:justify-between"
    >
      {/* Compact Segmented Mode Selector */}
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-xs font-semibold text-slate-400">Mode</span>
        <div
          role="radiogroup"
          aria-label="Live play mode"
          className="inline-flex flex-wrap rounded-lg border border-[#232b3d] bg-[#0a0c10] p-1"
        >
          {MODES.map((m) => {
            const active = liveMode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => onChangeLiveMode(m.id)}
                className={`min-h-[34px] whitespace-nowrap rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 ${
                  active
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {m.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Quiet Unboxed Connected Piano Name + Output Status + Direct Settings Action */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 lg:justify-end">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-400">
          <span
            title={connectionText}
            className={`max-w-[200px] truncate ${
              isHardwareConnected ? 'font-medium text-emerald-400' : 'text-slate-400'
            }`}
          >
            {connectionText}
          </span>
          <span aria-hidden="true">·</span>
          {liveMode === 'app-audio' ? (
            <span className="text-slate-300">
              Preset: <strong className="font-medium text-slate-100">{activePreset.name}</strong>
              {loadingSuffix && (
                <span className="ml-1 font-mono text-sky-400">{loadingSuffix}</span>
              )}
            </span>
          ) : liveMode === 'hw-thru' ? (
            <span className="text-slate-300">
              Out: <strong className="font-medium text-slate-100">{midiOutSoundName}</strong>
              {activeMidiOutName ? ` (${activeMidiOutName})` : ''}
            </span>
          ) : (
            <span className="text-slate-300">
              <strong className="font-medium text-slate-100">{activePreset.name}</strong>
              <span className="mx-1 text-slate-500">+</span>
              <strong className="font-medium text-slate-100">{midiOutSoundName}</strong>
              {loadingSuffix && (
                <span className="ml-1 font-mono text-sky-400">{loadingSuffix}</span>
              )}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={onOpenSettings}
          className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#2a3347] bg-[#0d1017] px-3 py-1.5 text-xs font-semibold text-slate-200 transition-colors hover:border-sky-500/60 hover:text-sky-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
          Output Setup
        </button>
      </div>
    </section>
  );
}
