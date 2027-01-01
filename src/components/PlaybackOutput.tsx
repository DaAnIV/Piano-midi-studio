import { useState } from 'react';
import { Volume2 } from 'lucide-react';
import type { MidiPortInfo, StudioSettings } from '../types/midi';
import { MIDI_OUT_SOUNDS } from '../utils/midiProtocol';
import { ModeSelectorBar } from './ModeSelectorBar';
import { SegmentedRadioGroup } from './SegmentedRadioGroup';

type TestDestination = 'device' | 'wired' | 'bluetooth';

interface PlaybackOutputProps {
  settings: StudioSettings;
  activeMidiOutName: string | null;
  midiOutputs: MidiPortInfo[];
  outputId: string;
  preferredOutputName: string | null;
  wiredOutputName: string | null;
  bluetoothOutputName: string | null;
  isAutoSamePianoThruActive: boolean;
  onSelectOutput: (id: string) => void;
  onOpenConnections: () => void;
  onTestNote: (destination: TestDestination) => boolean;
  onUpdateSettings: (partial: Partial<StudioSettings>) => void;
  onSelectMidiOutProgram: (program: number) => void;
  onAuditionMidiOut: () => void;
}

const soundCategories = Array.from(new Set(MIDI_OUT_SOUNDS.map((sound) => sound.category)));
const testButton = 'min-h-11 rounded-lg border border-slate-300 px-3 text-sm font-semibold hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-sky-500 dark:border-slate-700 dark:hover:bg-slate-800';

export function PlaybackOutput({
  settings, activeMidiOutName, midiOutputs, outputId, preferredOutputName, wiredOutputName,
  bluetoothOutputName, isAutoSamePianoThruActive, onSelectOutput, onOpenConnections, onTestNote,
  onUpdateSettings, onSelectMidiOutProgram, onAuditionMidiOut,
}: PlaybackOutputProps) {
  const [testStatus, setTestStatus] = useState('');

  function test(destination: TestDestination, label: string) {
    setTestStatus(onTestNote(destination)
      ? `Test note sent to ${label}. Check that you heard it.`
      : `${label} is unavailable. Check Connections and try again.`);
  }

  return (
    <section className="min-w-0 rounded-2xl border border-slate-200 bg-white shadow-xs dark:border-[#232b3d] dark:bg-[#11151e] dark:shadow-none">
      <div className="grid gap-4 p-4 sm:p-5">
        <h2 id="playback-output-heading" tabIndex={-1} className="scroll-mt-20 text-sm font-semibold">Playback and output</h2>
        <ModeSelectorBar
          liveMode={settings.liveMode}
          onChangeLiveMode={(liveMode) => onUpdateSettings({ liveMode })}
        />
        <div className="grid min-w-0 gap-1">
          <label htmlFor="midi-out-port" className="text-xs font-medium">Hardware MIDI output</label>
          <select
            id="midi-out-port"
            value={outputId}
            onChange={(event) => {
              onSelectOutput(event.target.value);
              setTestStatus('');
            }}
            className="min-h-11 w-full min-w-0 max-w-md truncate rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-sky-500 dark:border-[#2a3347] dark:bg-[#11151e]"
          >
            <option value="">Automatic (Bluetooth when connected)</option>
            {midiOutputs.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
          <p className="wrap-anywhere text-sm text-slate-600 dark:text-slate-400">
            {activeMidiOutName ? `Active MIDI output: ${activeMidiOutName}` : 'No MIDI output connected. Device Audio plays through this device.'}
          </p>
          {preferredOutputName && !outputId && (
            <p className="wrap-anywhere text-xs text-slate-600 dark:text-slate-400">Saved output: {preferredOutputName}</p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={testButton} onClick={() => test('device', 'Device Audio')}>Test device audio</button>
          {wiredOutputName && (
            <button type="button" className={testButton} onClick={() => test('wired', wiredOutputName)}>Test selected MIDI output</button>
          )}
          {bluetoothOutputName && (
            <button type="button" className={testButton} onClick={() => test('bluetooth', bluetoothOutputName)}>Test Bluetooth MIDI output</button>
          )}
          {!activeMidiOutName && (
            <button type="button" onClick={onOpenConnections} className="min-h-11 px-2 text-sm font-medium underline">Open Connections</button>
          )}
        </div>
        <p role="status" className="text-sm empty:hidden">{testStatus}</p>
      </div>
      <details className="border-t border-slate-200 dark:border-[#1f2636]">
        <summary className="min-h-11 cursor-pointer px-4 py-3 text-sm font-semibold sm:px-5">
          Advanced MIDI output
        </summary>
        <div className="p-4 pt-0 sm:px-5">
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
              Audition MIDI instrument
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

    </section>
  );
}
