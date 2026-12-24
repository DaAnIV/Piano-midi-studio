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

interface SoundControlsProps {
  sampleStatus: SampleEngineStatus;
  sampleProgress: number;
  settings: StudioSettings;
  activeMidiOutName: string | null;
  onUpdateSettings: (partial: Partial<StudioSettings>) => void;
  onSelectSoundPreset: (preset: SoundPresetId) => void;
  onSelectMidiOutProgram: (program: number) => void;
}

export function SoundControls({
  sampleStatus,
  sampleProgress,
  settings,
  activeMidiOutName,
  onUpdateSettings,
  onSelectSoundPreset,
  onSelectMidiOutProgram,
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
          : 'Ready · Play a key to load samples';

  const engineStatusColor =
    !activePreset.usesSamples || sampleStatus === 'ready'
      ? 'text-emerald-400'
      : sampleStatus === 'loading'
        ? 'text-sky-400'
        : 'text-slate-400';

  const soundCategories = Array.from(new Set(MIDI_OUT_SOUNDS.map((s) => s.category)));

  return (
    <section
      id="sound"
      aria-label="Output sound selection, device audio engine presets, and studio calibration"
      className="rounded-xl border border-[#232b3d] bg-[#11151e]"
    >
      {/* Top Split: MIDI Out Sound Setup + Device Audio Engine */}
      <div className="grid grid-cols-1 divide-y divide-[#1f2636] lg:grid-cols-12 lg:divide-x lg:divide-y-0">
        {/* External MIDI Out Voice & Thru Behavior */}
        <div className="p-4 sm:p-5 lg:col-span-5">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-200">MIDI Out Sound</h2>
            <span className="font-mono text-xs text-slate-400">
              {activeMidiOutName ? `Out: ${activeMidiOutName}` : 'No MIDI Output Active'}
            </span>
          </div>

          <label htmlFor="midi-out-sound" className="mb-1.5 block text-xs text-slate-400">
            Program Change Instrument (General MIDI)
          </label>
          <select
            id="midi-out-sound"
            value={settings.midiOutProgram}
            onChange={(e) => onSelectMidiOutProgram(parseInt(e.target.value, 10))}
            className="w-full rounded-lg border border-[#2a3347] bg-[#0d1017] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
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

          <p className="mt-2.5 text-xs leading-relaxed text-slate-400">
            Selecting a sound sends a live MIDI Program Change (<span className="font-mono text-slate-300">0xC0</span>)
            to your connected keyboard or synth in MIDI Out Thru and Hybrid modes, and is saved
            locally for your next session.
          </p>
        </div>

        {/* Built-In Device Audio Engine & Sound Presets */}
        <div className="p-4 sm:p-5 lg:col-span-7">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-200">Device Audio Engine</h2>
            <span className={`font-mono text-xs ${engineStatusColor}`}>{engineStatusText}</span>
          </div>

          {/* Preset Selector */}
          <div className="mb-4">
            <label htmlFor="device-sound-preset" className="mb-1.5 block text-xs text-slate-400">
              Sound Preset (used in Device Audio &amp; Hybrid Layer)
            </label>
            <select
              id="device-sound-preset"
              value={settings.soundPreset}
              onChange={(e) => onSelectSoundPreset(e.target.value as SoundPresetId)}
              className="w-full rounded-lg border border-[#2a3347] bg-[#0d1017] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            >
              {DEVICE_SOUND_PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.name}
                  {preset.id === 'yamaha-c5' ? ' (Default)' : ''}
                </option>
              ))}
            </select>
            <p className="mt-1.5 text-xs text-slate-400">{activePreset.description}</p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <label htmlFor="grand-volume" className="text-slate-400">
                  Master Volume
                </label>
                <span className="font-mono tabular-nums text-slate-200">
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
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <label htmlFor="grand-reverb" className="text-slate-400">
                  Hall Reverb
                </label>
                <span className="font-mono tabular-nums text-slate-200">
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
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <label htmlFor="grand-tone" className="text-slate-400">
                  Lid / Brilliance
                </label>
                <span className="font-mono tabular-nums text-slate-200">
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
      </div>

      {/* Studio Calibration Strip */}
      <div className="grid grid-cols-1 gap-4 border-t border-[#1f2636] bg-[#0d1017]/60 p-4 sm:grid-cols-2 sm:p-5 lg:grid-cols-4">
        <div>
          <label htmlFor="vel-curve" className="mb-1 block text-xs font-medium text-slate-300">
            Velocity Curve
          </label>
          <select
            id="vel-curve"
            value={settings.velocityCurve}
            onChange={(e) =>
              onUpdateSettings({ velocityCurve: e.target.value as VelocityCurve })
            }
            className="w-full rounded-md border border-[#2a3347] bg-[#11151e] px-2.5 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
          >
            <option value="normal">Normal (Standard)</option>
            <option value="soft">Soft / Light Touch</option>
            <option value="heavy">Heavy / Concert Action</option>
            <option value="fixed">Fixed (96)</option>
          </select>
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between text-xs">
            <label htmlFor="transpose-range" className="font-medium text-slate-300">
              Transpose
            </label>
            <button
              type="button"
              onClick={() => onUpdateSettings({ transpose: 0 })}
              className="font-mono tabular-nums text-sky-300 hover:underline"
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
            className="studio-slider mt-1.5"
          />
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between text-xs">
            <label htmlFor="tuning-hz" className="font-medium text-slate-300">
              Concert Pitch (A4)
            </label>
            <button
              type="button"
              onClick={() => onUpdateSettings({ tuningHz: 440 })}
              className="font-mono tabular-nums text-sky-300 hover:underline"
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
            className="studio-slider mt-1.5"
          />
        </div>

        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-medium text-slate-300">Hardware Sostenuto Thru</div>
            <div className="text-[11px] text-slate-500">Virtual note-hold for CC 66</div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.hwSostenutoEmulation}
            onClick={() =>
              onUpdateSettings({ hwSostenutoEmulation: !settings.hwSostenutoEmulation })
            }
            className={`min-h-[32px] whitespace-nowrap rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors ${
              settings.hwSostenutoEmulation
                ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                : 'border-[#2a3347] bg-[#151b28] text-slate-400'
            }`}
          >
            {settings.hwSostenutoEmulation ? 'Emulated' : 'Raw CC 66'}
          </button>
        </div>
      </div>
    </section>
  );
}
