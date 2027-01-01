import { useRef, useState } from 'react';
import { ModeSelectorBar } from './ModeSelectorBar';
import type { LivePlayMode, MidiPortInfo } from '../types/midi';

type TestDestination = 'device' | 'wired' | 'bluetooth';

const control = 'min-h-11 rounded-lg border border-slate-300 px-3 text-sm font-semibold hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800';

export interface MidiDeviceSetupProps {
  hasSavedProfile: boolean;
  inputs: MidiPortInfo[];
  keyboardInputId: string;
  keyboardName: string | null;
  keyboardVerified: boolean;
  wiredOutputName: string | null;
  bluetoothOutputName: string | null;
  liveMode: LivePlayMode;
  onChangeLiveMode: (mode: LivePlayMode) => void;
  onSelectInput: (id: string) => void;
  onOpenPlay: () => void;
  onTestNote: (destination: TestDestination) => boolean;
}

export function MidiDeviceSetup({
  hasSavedProfile, inputs, keyboardInputId, keyboardName, keyboardVerified, wiredOutputName,
  bluetoothOutputName, liveMode, onChangeLiveMode, onSelectInput, onOpenPlay, onTestNote,
}: MidiDeviceSetupProps) {
  const initiallyOpen = useRef(!hasSavedProfile);
  const [testStatus, setTestStatus] = useState('');

  function test(destination: TestDestination) {
    const label = destination === 'device' ? 'Device Audio' : destination === 'wired' ? 'Selected MIDI output' : 'Bluetooth MIDI output';
    setTestStatus(onTestNote(destination)
      ? `Test note sent to ${label}. Check that you heard it.`
      : `${label} is unavailable. Reconnect it or test Device Audio.`);
  }

  return (
    <details open={initiallyOpen.current} className="border-t border-slate-200 px-4 py-2 sm:px-5 dark:border-[#1f2636]">
      <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold">Device setup</summary>
      <ol className="grid list-decimal gap-4 pb-3 pl-5 text-sm">
        <li>
          <p className="font-semibold">Choose a keyboard</p>
          {inputs.length > 0 && (
            <label className="mt-1 grid max-w-md gap-1">
              Keyboard for setup
              <select
                value={keyboardInputId}
                onChange={(event) => onSelectInput(event.target.value)}
                className={`${control} w-full min-w-0 truncate bg-white dark:bg-[#11151e]`}
              >
                <option value="">No port selected</option>
                {inputs.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
              </select>
            </label>
          )}
          {keyboardName ? (
            <p className="mt-1 wrap-anywhere">
              {keyboardName}
            </p>
          ) : (
            <p className="mt-1">Connect with USB or Bluetooth above, or use your computer keyboard or touch.</p>
          )}
          <button type="button" onClick={onOpenPlay} className="min-h-11 text-sky-700 underline dark:text-sky-300">
            Open the Play keyboard
          </button>
        </li>
        <li>
          <p className="font-semibold">Press a key on your MIDI keyboard</p>
          <p role="status">{keyboardVerified ? 'Keyboard input verified' : keyboardName ? 'Waiting for a key press' : 'Connect a MIDI keyboard to verify its input'}</p>
        </li>
        <li>
          <p className="mb-2 font-semibold">Choose where sound will play and test it</p>
          <ModeSelectorBar liveMode={liveMode} onChangeLiveMode={onChangeLiveMode} />
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className={control} onClick={() => test('device')}>Test device audio</button>
            {wiredOutputName && <button type="button" className={control} onClick={() => test('wired')}>Test selected MIDI output</button>}
            {bluetoothOutputName && <button type="button" className={control} onClick={() => test('bluetooth')}>Test Bluetooth MIDI output</button>}
          </div>
          <p className="mt-1 wrap-anywhere">
            {wiredOutputName || bluetoothOutputName
              ? [wiredOutputName, bluetoothOutputName].filter(Boolean).join(' · ')
              : 'No MIDI output connected. Device Audio plays through this device.'}
          </p>
          <p role="status" className="mt-1">{testStatus}</p>
        </li>
      </ol>
    </details>
  );
}
