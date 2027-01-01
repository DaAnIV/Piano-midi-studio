import { useState } from 'react';
import type { MidiPortInfo, PedalSourceMode, StudioSettings } from '../types/midi';
import { isNativeShell, platformCapabilities } from '../platform/capacitorEnvironment';

interface MidiDiagnosticsProps {
  inputs: MidiPortInfo[];
  outputs: MidiPortInfo[];
  selection: { keyboardInputId: string; pedalInputId: string; outputId: string };
  bluetoothName: string | null;
  liveMode: StudioSettings['liveMode'];
  pedalSourceMode: PedalSourceMode;
  deliveryMs: number | null;
  inputCorrectionMs?: number;
}

export function MidiDiagnostics({ inputs, outputs, selection, bluetoothName, liveMode, pedalSourceMode, deliveryMs, inputCorrectionMs }: MidiDiagnosticsProps) {
  const [redact, setRedact] = useState(true);
  const [preview, setPreview] = useState(false);
  const label = (port: MidiPortInfo | undefined, anonymous: string) =>
    port ? (redact ? anonymous : port.name) : null;
  const listPorts = (ports: MidiPortInfo[]) => ports.map((port, index) => ({
    label: label(port, `${port.type} ${index + 1}`),
    transport: port.transport ?? 'unknown',
    state: 'connected',
  }));
  const findLabel = (ports: MidiPortInfo[], id: string) => {
    const index = ports.findIndex((port) => port.id === id);
    return index < 0 ? null : label(ports[index], `${ports[index].type} ${index + 1}`);
  };
  const report = JSON.stringify({
    version: 1,
    capabilities: {
      nativeApp: isNativeShell(),
      secureContext: window.isSecureContext,
      webMidi: typeof navigator.requestMIDIAccess === 'function',
      webBluetooth: 'bluetooth' in navigator,
      webAudio: typeof window.AudioContext === 'function',
      screenWake: platformCapabilities.screenWake(),
    },
    ports: { inputs: listPorts(inputs), outputs: listPorts(outputs) },
    bluetoothMidi: bluetoothName ? { state: 'connected', label: redact ? 'Bluetooth MIDI' : bluetoothName } : { state: 'disconnected' },
    routing: {
      keyboardInput: findLabel(inputs, selection.keyboardInputId),
      pedalInput: findLabel(inputs, selection.pedalInputId),
      midiOutput: findLabel(outputs, selection.outputId),
      liveMode,
      pedalSourceMode,
    },
    timing: {
      latestKeyboardEventDeliveryMs: deliveryMs === null ? 'unavailable' : Number(deliveryMs.toFixed(2)),
      keyboardCorrectionMs: inputCorrectionMs ?? 'unavailable',
      endToEndAudioLatency: 'unavailable',
    },
  }, null, 2);

  function downloadReport() {
    const url = URL.createObjectURL(new Blob([report], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'piano-midi-diagnostics.json';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="mb-3 grid gap-2 text-sm">
      <p>Check the active ports and browser capabilities. MIDI event delivery measures time from the input timestamp to the app, in milliseconds.</p>
      <label className="flex min-h-11 items-center gap-2">
        <input type="checkbox" checked={redact} onChange={(event) => setRedact(event.target.checked)} />
        Redact device names
      </label>
      <div className="flex flex-wrap gap-3">
        <button type="button" aria-expanded={preview} aria-controls="midi-diagnostics-report" onClick={() => setPreview(value => !value)} className="min-h-11 text-sky-700 underline dark:text-sky-300">
          Preview report
        </button>
        <button type="button" onClick={downloadReport} className="min-h-11 text-sky-700 underline dark:text-sky-300">
          Download diagnostics
        </button>
      </div>
      <pre id="midi-diagnostics-report" hidden={!preview} className="max-h-80 overflow-auto whitespace-pre-wrap wrap-anywhere rounded-lg border border-slate-300 p-3 text-xs dark:border-slate-700">{preview ? report : ''}</pre>
    </div>
  );
}
