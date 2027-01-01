import { Volume2 } from 'lucide-react';
import type {
  SampleEngineStatus,
  SoundPresetId,
  StudioSettings,
  VelocityCurve,
} from '../types/midi';
import {
  DEVICE_SOUND_PRESETS,
  MIDI_OUT_SOUNDS,
  getDeviceSoundPreset,
} from '../utils/midiProtocol';
import { SegmentedRadioGroup } from './SegmentedRadioGroup';

interface SoundControlsProps {
  sampleStatus: SampleEngineStatus;
  sampleProgress: number;
  settings: StudioSettings;
  activeMidiOutName: string | null;
  isAutoSamePianoThruActive: boolean;
  onUpdateSettings: (partial: Partial<StudioSettings>) => void;
  onSelectSoundPreset: (preset: SoundPresetId) => void;
  onSelectMidiOutProgram: (program: number) => void;
  onAuditionDeviceAudio: () => void;
  onAuditionMidiOut: () => void;
}

export function SoundControls({
  sampleStatus,
  sampleProgress,
  settings,
  activeMidiOutName,
  isAutoSamePianoThruActive,
  onUpdateSettings,
  onSelectSoundPreset,
  onSelectMidiOutProgram,
  onAuditionDeviceAudio,
  onAuditionMidiOut,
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

  const soundCategories = Array.from(new Set(MIDI_OUT_SOUNDS.map((s) => s.category)));

  return (
    <section
      id="sound"
      aria-label="Output sound selection, device audio engine presets, and studio calibration"
      className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs dark:border-[#232b3d] dark:bg-[#11151e] dark:shadow-none"
    >
      <div className="p-4 sm:p-5">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-200">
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
              Audition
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
          Hardware MIDI output
        </summary>
        <div className="p-4 pt-0 sm:px-5">
          <p className="mb-3 wrap-anywhere text-xs text-slate-500 dark:text-slate-400">
            {activeMidiOutName || 'No active MIDI output'}
          </p>

          <label
            htmlFor="midi-out-sound"
            className="mb-1.5 block text-xs font-medium text-slate-600 dark:text-slate-400"
          >
            Program Change Instrument (General MIDI)
          </label>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-stretch">
            <select
              id="midi-out-sound"
              value={settings.midiOutProgram}
              onChange={(e) => onSelectMidiOutProgram(parseInt(e.target.value, 10))}
              className="min-h-[42px] w-full min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-sky-500 focus:outline-none dark:border-[#2a3347] dark:bg-[#0d1017] dark:text-slate-100"
            >
              {soundCategories.map((cat) => (
                <optgroup key={cat} label={cat}>
                  {MIDI_OUT_SOUNDS.filter((s) => s.category === cat).map((sound) => (
                    <option key={sound.program} value={sound.program}>
                      {String(sound.program + 1).padStart(3, '0')} · {sound.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>

            <button
              type="button"
              onClick={onAuditionMidiOut}
              className="inline-flex min-h-[42px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-300 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-800 transition-colors hover:border-amber-400/70 hover:bg-amber-50 hover:text-amber-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 dark:border-[#2a3347] dark:bg-[#151b28] dark:text-slate-200 dark:hover:border-amber-400/50 dark:hover:text-amber-200"
              title="Send a brief test chord over your connected MIDI Output port"
            >
              <Volume2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              Audition
            </button>
          </div>

          <p className="mt-2.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            Selecting a sound sends a live MIDI Program Change (
            <span className="font-mono text-slate-700 dark:text-slate-300">0xC0</span>) to your
            connected keyboard or synth in MIDI Out Thru and Hybrid modes, and saves locally per
            device.
          </p>

          <div className="mt-4 space-y-2 border-t border-slate-200 pt-4 dark:border-[#1f2636]">
            <SegmentedRadioGroup
              label="Echo keys back to same piano"
              value={settings.samePianoThruMode}
              options={[
                { id: 'auto', label: 'Auto' },
                { id: 'handoff', label: 'Handoff' },
                { id: 'on', label: 'On' },
                { id: 'off', label: 'Off' },
              ]}
              onChange={(samePianoThruMode) => onUpdateSettings({ samePianoThruMode })}
            />
            <p className="text-xs text-slate-500 dark:text-slate-400">
                {settings.samePianoThruMode === 'auto'
                  ? isAutoSamePianoThruActive
                    ? 'Auto (Active): sending keys & pedals to MIDI Out so external pedals, Sostenuto, transpose, velocity, or custom MIDI sound work on your piano'
                    : 'Auto (No Self-Echo): prevents doubled notes on Local-On pianos; turns on automatically with external pedals, Sostenuto, transpose, velocity, or custom MIDI sound'
                  : settings.samePianoThruMode === 'handoff'
                    ? 'Handoff (Experimental): pre-triggers keys silently on MIDI Ch 2–16 while held and unmutes via CC 11 on key-up when Sustain or Sostenuto is down — prevents doubled attacks and 2→1 volume drops on Local-On pianos like Roland FP-10 (up to 14 notes)'
                    : settings.samePianoThruMode === 'on'
                      ? 'Always On: sends all played keys & pedals to MIDI Out even when input and output are the same piano'
                      : 'Off: suppresses keyboard note echo to the same piano (external pedal CCs still route to MIDI Out)'}
            </p>
          </div>

          <div className="mt-4 grid gap-4 border-t border-slate-200 pt-4 sm:grid-cols-2 dark:border-[#1f2636]">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Hardware Sostenuto Thru
                </div>
                <div className="text-[11px] text-slate-500">Virtual note-hold for CC 66</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Hardware sostenuto emulation"
                aria-checked={settings.hwSostenutoEmulation}
                onClick={() =>
                  onUpdateSettings({ hwSostenutoEmulation: !settings.hwSostenutoEmulation })
                }
                className={`min-h-[40px] whitespace-nowrap rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 ${
                  settings.hwSostenutoEmulation
                    ? 'border-amber-400/70 bg-amber-50 text-amber-800 dark:border-amber-500/50 dark:bg-amber-500/15 dark:text-amber-200'
                    : 'border-slate-300 bg-white text-slate-600 dark:border-[#2a3347] dark:bg-[#151b28] dark:text-slate-400'
                }`}
              >
                {settings.hwSostenutoEmulation ? 'Emulated' : 'Raw CC 66'}
              </button>
            </div>

            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Piano Local Control
                </div>
                <div className="text-[11px] text-slate-500">
                  Sends CC 122 Off in Device Audio (turn FP-10 volume to 0 if ignored)
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Mute piano local control"
                aria-checked={settings.mutePianoLocalControl}
                onClick={() =>
                  onUpdateSettings({ mutePianoLocalControl: !settings.mutePianoLocalControl })
                }
                className={`min-h-[40px] whitespace-nowrap rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 ${
                  settings.mutePianoLocalControl
                    ? 'border-emerald-500/60 bg-emerald-50 text-emerald-800 dark:border-emerald-500/50 dark:bg-emerald-500/15 dark:text-emerald-200'
                    : 'border-slate-300 bg-white text-slate-600 dark:border-[#2a3347] dark:bg-[#151b28] dark:text-slate-400'
                }`}
              >
                {settings.mutePianoLocalControl ? 'Muted' : 'Local On'}
              </button>
            </div>
          </div>
        </div>
      </details>

      <details className="border-t border-slate-200 dark:border-[#1f2636]">
        <summary className="cursor-pointer px-4 py-3 text-sm font-semibold sm:px-5">
          Keyboard and response
        </summary>
        <div className="grid gap-5 px-4 pb-4 sm:grid-cols-2 sm:px-5 lg:grid-cols-3">
          <SegmentedRadioGroup
            label="Keyboard layout"
            value={settings.keyboardZoom}
            options={[
              { id: 'full', label: 'Full' },
              { id: 'touch', label: 'Touch' },
            ]}
            onChange={(keyboardZoom) => onUpdateSettings({ keyboardZoom })}
          />
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={settings.showWaterfall}
              onChange={(event) => onUpdateSettings({ showWaterfall: event.target.checked })}
            />
            Show note waterfall
          </label>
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
