import type { ComponentProps } from 'react';
import { Maximize2, Minimize2, VolumeX } from 'lucide-react';
import { usePerformanceMode } from '../hooks/usePerformanceMode';
import type { MidiActivity, SampleEngineStatus, SoundPresetId, StudioSettings } from '../types/midi';
import { DEVICE_SOUND_PRESETS, getMidiSoundName } from '../utils/midiProtocol';
import { CompactPedalMeters } from './CompactPedalMeters';
import { LiveChord } from './LiveChord';
import { MidiActivityIndicators } from './MidiActivityIndicators';
import { ModeSelectorBar } from './ModeSelectorBar';
import { PianoRoll } from './PianoRoll';
import { PlayMetronome } from './PlayMetronome';
import { Recorder, RecordToggle } from './Recorder';

interface PlayViewProps {
  settings: StudioSettings;
  audioState: AudioContextState | 'idle';
  sampleStatus: SampleEngineStatus;
  sampleProgress: number;
  connected: boolean;
  pianoName: string | null;
  pedalDeviceName: string | null;
  outputName: string | null;
  ledState: MidiActivity;
  keyboard: ComponentProps<typeof PianoRoll>;
  liveNotes: ComponentProps<typeof LiveChord>;
  pedals: ComponentProps<typeof CompactPedalMeters>;
  recorder: ComponentProps<typeof Recorder>;
  onStartRecord: () => void;
  onPanic: () => void;
  onOpenConnections: () => void;
  onOpenSound: () => void;
  onEnableAudio: () => void;
  onUnlockAudio: () => void;
  onClickBeat: ComponentProps<typeof PlayMetronome>['onClickBeat'];
  onSelectSound: (preset: SoundPresetId) => void;
  onChangeMode: ComponentProps<typeof ModeSelectorBar>['onChangeLiveMode'];
  onUpdateSettings: (settings: Partial<StudioSettings>) => void;
}

const action = 'inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-slate-300 px-3 text-sm font-semibold hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-sky-600 dark:border-[#2a3347] dark:hover:bg-slate-800';

export function PlayView({
  settings, audioState, sampleStatus, sampleProgress, connected, pianoName, pedalDeviceName, outputName, ledState,
  keyboard, liveNotes, pedals, recorder, onStartRecord, onPanic, onOpenConnections, onOpenSound,
  onEnableAudio, onUnlockAudio, onClickBeat, onSelectSound, onChangeMode, onUpdateSettings,
}: PlayViewProps) {
  const performance = usePerformanceMode();
  const full = performance.mode !== null;
  const deviceAudio = settings.liveMode !== 'hw-thru';
  const connectedDevice = pianoName ?? pedalDeviceName ?? (connected ? outputName ?? 'MIDI connected' : null);

  return (
    <section
      ref={performance.surface}
      role={full ? 'dialog' : 'region'}
      aria-modal={full || undefined}
      aria-label="Performance"
      className={`studio-scroll grid min-w-0 content-start gap-3 sm:gap-4 ${full ? 'performance-expanded bg-slate-100 dark:bg-[#0a0c10]' : ''}`}
    >
      <header className={`grid gap-2 rounded-xl border border-slate-200 bg-white p-2.5 sm:p-3 dark:border-[#232b3d] dark:bg-[#11151e] ${full ? 'sticky top-0 z-20' : ''}`}>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <button
              type="button"
              onClick={onOpenConnections}
              className="inline-flex min-h-11 min-w-0 max-w-full items-center gap-2 px-2 text-left text-sm font-semibold [overflow-wrap:anywhere] hover:underline"
            >
              <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${connectedDevice ? 'bg-emerald-500' : 'bg-slate-400'}`} />
              <span>{connectedDevice ?? 'Connect MIDI'}</span>
            </button>
            <MidiActivityIndicators activity={ledState} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {full && (
              <button type="button" className={`${action} text-rose-700 dark:text-rose-300`} onClick={onPanic}>
                <VolumeX className="h-4 w-4" aria-hidden="true" />
                Panic
              </button>
            )}
            {full ? (
              <button ref={performance.exitButton} type="button" className={action} onClick={performance.exit}>
                <Minimize2 className="h-4 w-4" aria-hidden="true" />
                Exit Full Screen
              </button>
            ) : (
              <button ref={performance.entry} type="button" className={action} onClick={() => void performance.enter()}>
                <Maximize2 className="h-4 w-4" aria-hidden="true" />
                Full Screen
              </button>
            )}
          </div>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
          {deviceAudio ? (
            <label className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
              <span>Sound</span>
              <select
                value={settings.soundPreset}
                onChange={(event) => onSelectSound(event.target.value as SoundPresetId)}
                className="min-h-11 max-w-full rounded-lg border border-slate-300 bg-white px-2 font-semibold dark:border-[#2a3347] dark:bg-[#0d1017]"
              >
                {DEVICE_SOUND_PRESETS.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
              </select>
            </label>
          ) : (
            <button type="button" className={action} onClick={onOpenSound}>{getMidiSoundName(settings.midiOutProgram)}</button>
          )}
          {deviceAudio && (
            <label className="flex min-h-11 min-w-0 flex-1 flex-wrap items-center gap-2 text-sm sm:max-w-64">
              <span>Volume</span>
              <input
                type="range"
                className="studio-slider min-w-16 flex-1"
                min={0}
                max={100}
                value={Math.round(settings.volume * 100)}
                onChange={(event) => onUpdateSettings({ volume: Number(event.target.value) / 100 })}
              />
            </label>
          )}
          <RecordToggle state={recorder.recState} onStart={onStartRecord} onStop={recorder.onStopRecord} />
          {deviceAudio && audioState !== 'running' && <button type="button" onClick={onEnableAudio} className={action}>Enable Audio</button>}
          {deviceAudio && sampleStatus === 'loading' && <span className="text-xs tabular-nums">Loading sound {sampleProgress}%</span>}
        </div>
      </header>

      <div className="grid min-w-0 gap-1">
        <LiveChord {...liveNotes} />
        <PianoRoll {...keyboard} />
      </div>
      <CompactPedalMeters {...pedals} />
      <PlayMetronome audioReady={audioState === 'running'} onEnableAudio={onUnlockAudio} onClickBeat={onClickBeat} />
      <Recorder {...recorder} />

      <details className="rounded-xl border border-slate-200 bg-white p-2.5 sm:px-3 dark:border-[#232b3d] dark:bg-[#11151e]">
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">Advanced play controls</summary>
        <div className="flex flex-wrap items-end gap-3">
          <ModeSelectorBar liveMode={settings.liveMode} onChangeLiveMode={onChangeMode} />
          <label className="inline-flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={settings.waitForNote} onChange={(event) => onUpdateSettings({ waitForNote: event.target.checked })} />
            Wait for Note
          </label>
          <button type="button" className={action} onClick={onOpenSound}>Output Setup</button>
        </div>
      </details>
    </section>
  );
}
