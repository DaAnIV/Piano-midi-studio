import { Volume2 } from 'lucide-react';
import type {
  SampleEngineStatus,
  SoundPresetId,
  StudioSettings,
  VelocityCurve,
} from '../types/midi';
import {
  DEVICE_SOUND_PRESETS,
  getDeviceSoundPreset,
} from '../utils/midiProtocol';

interface SoundControlsProps {
  sampleStatus: SampleEngineStatus;
  sampleProgress: number;
  settings: StudioSettings;
  onUpdateSettings: (partial: Partial<StudioSettings>) => void;
  onSelectSoundPreset: (preset: SoundPresetId) => void;
  onAuditionDeviceAudio: () => void;
}

export function SoundControls({
  sampleStatus,
  sampleProgress,
  settings,
  onUpdateSettings,
  onSelectSoundPreset,
  onAuditionDeviceAudio,
}: SoundControlsProps) {
  const activePreset = getDeviceSoundPreset(settings.soundPreset);

  const engineStatusText = !activePreset.usesSamples
    ? 'Synthesizer Ready'
    : sampleStatus === 'ready'
      ? 'Samples Loaded'
      : sampleStatus === 'loading'
        ? `Loading Samples (${sampleProgress}%)`
        : sampleStatus === 'fallback'
          ? 'Acoustic Model Active (Offline)'
          : 'Ready · Play or Audition to load';

  const engineStatusColor =
    !activePreset.usesSamples || sampleStatus === 'ready'
      ? 'text-emerald-600 dark:text-emerald-400'
      : sampleStatus === 'loading'
        ? 'text-sky-600 dark:text-sky-400'
        : 'text-slate-500 dark:text-slate-400';

  return (
    <section
      id="sound"
      aria-labelledby="device-audio-heading"
      className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs dark:border-[#232b3d] dark:bg-[#11151e] dark:shadow-none"
    >
      <div className="p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="device-audio-heading" className="text-sm font-semibold text-slate-900 dark:text-slate-200">
            Device Audio Engine
          </h2>
          <span className={`font-mono text-xs ${engineStatusColor}`}>{engineStatusText}</span>
        </div>

        {/* Preset Selector + Audition Button */}
        <div className="mb-5">
          <label
            htmlFor="device-sound-preset"
            className="mb-1.5 block text-xs font-medium text-slate-600 dark:text-slate-400"
          >
            Sound Preset (used in Device Audio &amp; Hybrid Layer)
          </label>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-stretch">
            <select
              id="device-sound-preset"
              value={settings.soundPreset}
              onChange={(e) => onSelectSoundPreset(e.target.value as SoundPresetId)}
              className="min-h-[42px] w-full min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-sky-500 focus:outline-none dark:border-[#2a3347] dark:bg-[#0d1017] dark:text-slate-100"
            >
              {DEVICE_SOUND_PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.name}
                  {preset.id === 'yamaha-c5' ? ' (Default)' : ''}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={onAuditionDeviceAudio}
              className="inline-flex min-h-[42px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-sky-500/40 bg-sky-50 px-4 py-2 text-xs font-semibold text-sky-800 transition-colors hover:bg-sky-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 dark:border-sky-500/60 dark:bg-sky-500/15 dark:text-sky-200 dark:hover:bg-sky-500/25"
              title="Play a brief Cmaj7 arpeggio using the selected Device Audio preset"
            >
              <Volume2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              Audition preset
            </button>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            {activePreset.description}
          </p>
        </div>

        <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
          <div>
            <div className="mb-2 flex items-center justify-between text-xs">
              <label
                htmlFor="grand-volume"
                className="font-medium text-slate-600 dark:text-slate-400"
              >
                Master Volume
              </label>
              <span className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-200">
                {Math.round(settings.volume * 100)}%
              </span>
            </div>
            <input
              id="grand-volume"
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={settings.volume}
              onChange={(e) => onUpdateSettings({ volume: parseFloat(e.target.value) })}
              className="studio-slider"
            />
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between text-xs">
              <label
                htmlFor="grand-reverb"
                className="font-medium text-slate-600 dark:text-slate-400"
              >
                Hall Reverb
              </label>
              <span className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-200">
                {Math.round(settings.reverb * 100)}%
              </span>
            </div>
            <input
              id="grand-reverb"
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={settings.reverb}
              onChange={(e) => onUpdateSettings({ reverb: parseFloat(e.target.value) })}
              className="studio-slider"
            />
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between text-xs">
              <label
                htmlFor="grand-tone"
                className="font-medium text-slate-600 dark:text-slate-400"
              >
                Lid / Brilliance
              </label>
              <span className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-200">
                {Math.round(settings.brightness * 100)}%
              </span>
            </div>
            <input
              id="grand-tone"
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={settings.brightness}
              onChange={(e) => onUpdateSettings({ brightness: parseFloat(e.target.value) })}
              className="studio-slider"
            />
          </div>
        </div>
      </div>

      <details className="border-t border-slate-200 dark:border-[#1f2636]">
        <summary className="cursor-pointer px-4 py-3 text-sm font-semibold sm:px-5">
          Keyboard and response
        </summary>
        <div className="grid gap-5 px-4 pb-4 sm:grid-cols-2 sm:px-5 lg:grid-cols-3">
          <div>
            <label
              htmlFor="vel-curve"
              className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Velocity Curve
            </label>
            <select
              id="vel-curve"
              value={settings.velocityCurve}
              onChange={(e) =>
                onUpdateSettings({ velocityCurve: e.target.value as VelocityCurve })
              }
              className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-sky-500 focus:outline-none dark:border-[#2a3347] dark:bg-[#11151e] dark:text-slate-100"
            >
              <option value="normal">Normal (Standard)</option>
              <option value="soft">Soft / Light Touch</option>
              <option value="heavy">Heavy / Concert Action</option>
              <option value="fixed">Fixed (96)</option>
            </select>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between text-xs">
              <label
                htmlFor="transpose-range"
                className="font-medium text-slate-700 dark:text-slate-300"
              >
                Transpose
              </label>
              <button
                type="button"
                onClick={() => onUpdateSettings({ transpose: 0 })}
                className="font-mono font-medium tabular-nums text-sky-700 hover:underline dark:text-sky-300"
                title="Click to reset transpose to 0"
              >
                {settings.transpose > 0 ? `+${settings.transpose}` : settings.transpose} st
              </button>
            </div>
            <input
              id="transpose-range"
              type="range"
              min={-12}
              max={12}
              step={1}
              value={settings.transpose}
              onChange={(e) => onUpdateSettings({ transpose: parseInt(e.target.value, 10) })}
              className="studio-slider mt-1"
            />
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between text-xs">
              <label
                htmlFor="tuning-hz"
                className="font-medium text-slate-700 dark:text-slate-300"
              >
                Concert Pitch (A4)
              </label>
              <button
                type="button"
                onClick={() => onUpdateSettings({ tuningHz: 440 })}
                className="font-mono font-medium tabular-nums text-sky-700 hover:underline dark:text-sky-300"
                title="Click to reset tuning to 440.0 Hz"
              >
                {settings.tuningHz.toFixed(1)} Hz
              </button>
            </div>
            <input
              id="tuning-hz"
              type="range"
              min={432}
              max={446}
              step={0.5}
              value={settings.tuningHz}
              onChange={(e) => onUpdateSettings({ tuningHz: parseFloat(e.target.value) })}
              className="studio-slider mt-1"
            />
          </div>

        </div>
      </details>
    </section>
  );
}
