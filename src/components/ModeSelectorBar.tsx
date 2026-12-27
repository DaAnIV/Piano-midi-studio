import { Moon, SlidersHorizontal, Sun, Volume2 } from 'lucide-react';
import type { LivePlayMode, SampleEngineStatus, SoundPresetId, ThemeMode } from '../types/midi';
import { getDeviceSoundPreset, getMidiSoundName } from '../utils/midiProtocol';

interface ModeSelectorBarProps {
  liveMode: LivePlayMode;
  soundPreset: SoundPresetId;
  theme: ThemeMode;
  sampleStatus: SampleEngineStatus;
  sampleProgress: number;
  audioState: AudioContextState | 'idle';
  midiOutProgram: number;
  activePianoName: string | null;
  externalPedalDeviceName: string | null;
  activeMidiOutName: string | null;
  bleConnected: boolean;
  usbConnected: boolean;
  onChangeLiveMode: (mode: LivePlayMode) => void;
  onEnableAudio: () => void;
  onToggleTheme: () => void;
  onOpenConnections: () => void;
  onOpenSoundSettings: () => void;
}

const MODES: Array<{ id: LivePlayMode; label: string }> = [
  { id: 'app-audio', label: 'Device Audio' },
  { id: 'hw-thru', label: 'MIDI Out Thru' },
  { id: 'hybrid', label: 'Hybrid Layer' },
];

export function ModeSelectorBar({
  liveMode,
  soundPreset,
  theme,
  sampleStatus,
  sampleProgress,
  audioState,
  midiOutProgram,
  activePianoName,
  externalPedalDeviceName,
  activeMidiOutName,
  bleConnected,
  usbConnected,
  onChangeLiveMode,
  onEnableAudio,
  onToggleTheme,
  onOpenConnections,
  onOpenSoundSettings,
}: ModeSelectorBarProps) {
  const activePreset = getDeviceSoundPreset(soundPreset);
  const midiOutSoundName = getMidiSoundName(midiOutProgram);
  const isHardwareConnected = Boolean(
    activePianoName || externalPedalDeviceName || bleConnected || usbConnected
  );
  const connectionText = activePianoName
    ? activePianoName
    : externalPedalDeviceName
      ? `External Pedal: ${externalPedalDeviceName}`
      : usbConnected
        ? 'USB MIDI Connected'
        : 'Connect MIDI';

  const loadingSuffix =
    activePreset.usesSamples && sampleStatus === 'loading'
      ? ` (${sampleProgress}%)`
      : '';

  return (
    <section
      aria-label="Play mode selector and output status"
      className="flex flex-col gap-2.5 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs sm:px-5 dark:border-[#232b3d] dark:bg-[#11151e] dark:shadow-none"
    >
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        {/* Touch-Friendly Segmented Mode Selector */}
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
          <span className="hidden text-xs font-semibold text-slate-500 sm:inline dark:text-slate-400">
            Mode
          </span>
          <div
            role="radiogroup"
            aria-label="Live play mode"
            className="grid w-full grid-cols-3 rounded-xl border border-slate-200 bg-slate-100 p-1 sm:inline-flex sm:w-auto dark:border-[#232b3d] dark:bg-[#0a0c10]"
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
                  className={`min-h-[40px] whitespace-nowrap rounded-lg px-2.5 py-1.5 text-center text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 sm:px-3.5 ${
                    active
                      ? 'bg-white text-emerald-700 shadow-xs dark:bg-emerald-500/20 dark:text-emerald-300 dark:shadow-none'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {m.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Connected Piano Name + Active Sound + Output Setup + Theme Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 lg:justify-end">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
            <button
              type="button"
              onClick={onOpenConnections}
              title={activePianoName ? `${activePianoName} — manage connections` : 'Connect Bluetooth or USB MIDI'}
              className={`max-w-[175px] truncate text-left transition-colors hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 ${
                isHardwareConnected
                  ? 'font-semibold text-emerald-700 dark:text-emerald-400'
                  : 'font-medium text-sky-700 dark:text-sky-400'
              }`}
            >
              {connectionText}
            </button>

            <span aria-hidden="true">·</span>

            {liveMode === 'app-audio' ? (
              <button
                type="button"
                onClick={onOpenSoundSettings}
                className="truncate text-left text-slate-700 transition-colors hover:text-sky-700 dark:text-slate-300 dark:hover:text-sky-300"
                title="Change Device Audio preset in Settings"
              >
                <strong className="font-semibold text-slate-900 dark:text-slate-100">
                  {activePreset.name}
                </strong>
                {loadingSuffix && (
                  <span className="ml-1 font-mono text-sky-600 dark:text-sky-400">
                    {loadingSuffix}
                  </span>
                )}
              </button>
            ) : liveMode === 'hw-thru' ? (
              <button
                type="button"
                onClick={onOpenSoundSettings}
                className="truncate text-left text-slate-700 transition-colors hover:text-sky-700 dark:text-slate-300 dark:hover:text-sky-300"
                title="Change MIDI Out sound in Settings"
              >
                Out:{' '}
                <strong className="font-semibold text-slate-900 dark:text-slate-100">
                  {midiOutSoundName}
                </strong>
                {activeMidiOutName ? ` (${activeMidiOutName})` : ''}
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenSoundSettings}
                className="truncate text-left text-slate-700 transition-colors hover:text-sky-700 dark:text-slate-300 dark:hover:text-sky-300"
                title="Adjust Hybrid Layer sounds in Settings"
              >
                <strong className="font-semibold text-slate-900 dark:text-slate-100">
                  {activePreset.name}
                </strong>
                <span className="mx-1 text-slate-400 dark:text-slate-500">+</span>
                <strong className="font-semibold text-slate-900 dark:text-slate-100">
                  {midiOutSoundName}
                </strong>
                {loadingSuffix && (
                  <span className="ml-1 font-mono text-sky-600 dark:text-sky-400">
                    {loadingSuffix}
                  </span>
                )}
              </button>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {liveMode !== 'hw-thru' && audioState !== 'running' && (
              <button
                type="button"
                onClick={onEnableAudio}
                className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-amber-400 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-900 transition-colors hover:bg-amber-100 dark:border-amber-400/70 dark:bg-amber-500/20 dark:text-amber-200 dark:hover:bg-amber-500/30"
                title="Tap to unlock and test Device Audio in your browser"
              >
                <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                Enable Audio
              </button>
            )}

            <button
              type="button"
              onClick={onOpenSoundSettings}
              className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 transition-colors hover:border-sky-400 hover:text-sky-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 dark:border-[#2a3347] dark:bg-[#0d1017] dark:text-slate-200 dark:hover:border-sky-500/60 dark:hover:text-sky-200"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              Output Setup
            </button>

            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Switch to Light theme' : 'Switch to Dark theme'}
              title={theme === 'dark' ? 'Switch to Light theme' : 'Switch to Dark theme'}
              className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700 transition-colors hover:border-sky-400 hover:text-sky-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 dark:border-[#2a3347] dark:bg-[#0d1017] dark:text-slate-300 dark:hover:border-sky-500/60 dark:hover:text-sky-200"
            >
              {theme === 'dark' ? (
                <Sun className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Moon className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
