import { useState } from 'react';
import { Bluetooth, Trash2, Usb } from 'lucide-react';
import type { DeviceProfile, MidiPortInfo, PreferredMidiPorts } from '../types/midi';

interface MidiConnectionsPanelProps {
  bleConnected: boolean;
  bleDeviceName: string | null;
  usbConnected: boolean;
  midiInputs: MidiPortInfo[];
  midiOutputs: MidiPortInfo[];
  selectedPorts: {
    keyboardInputId: string;
    pedalInputId: string;
    outputId: string;
  };
  preferredPorts: PreferredMidiPorts;
  ledState: { keys: boolean; pedal: boolean; out: boolean };
  activePianoName: string | null;
  activePedalDeviceName: string | null;
  activeProfileDeviceName: string | null;
  deviceProfiles: DeviceProfile[];
  onConnectBle: () => void;
  onDisconnectBle: () => void;
  onConnectUsb: () => void;
  onUpdatePortRouting: (
    partial: Partial<{ keyboardInputId: string; pedalInputId: string; outputId: string }>
  ) => void;
  onLoadDeviceProfile: (profileId: string) => void;
  onDeleteDeviceProfile: (profileId: string) => void;
}

export function MidiConnectionsPanel({
  bleConnected,
  bleDeviceName,
  usbConnected,
  midiInputs,
  midiOutputs,
  selectedPorts,
  preferredPorts,
  ledState,
  activePianoName,
  activePedalDeviceName,
  activeProfileDeviceName,
  deviceProfiles,
  onConnectBle,
  onDisconnectBle,
  onConnectUsb,
  onUpdatePortRouting,
  onLoadDeviceProfile,
  onDeleteDeviceProfile,
}: MidiConnectionsPanelProps) {
  const [selectedProfileId, setSelectedProfileId] = useState<string>('');
  const effectiveSelectedId =
    selectedProfileId && deviceProfiles.some((p) => p.id === selectedProfileId)
      ? selectedProfileId
      : deviceProfiles[0]?.id ?? '';

  return (
    <section
      aria-label="MIDI and hardware device connections"
      className="rounded-xl border border-[#232b3d] bg-[#11151e]"
    >
      <div className="flex flex-col gap-4 border-b border-[#1f2636] p-4 sm:p-5 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h2 className="text-sm font-semibold text-slate-200">MIDI &amp; Hardware Connections</h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Connect a Bluetooth MIDI piano and/or USB MIDI keyboard and pedal interface. Each
            device&apos;s sound and pedal setup saves automatically by device name.
          </p>
        </div>

        {/* Live MIDI Stream Telemetry */}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 font-mono text-xs text-slate-400">
          <div className="inline-flex items-center gap-2">
            <span
              aria-hidden="true"
              className={`h-2 w-2 rounded-full transition-colors ${
                ledState.keys ? 'bg-sky-400 shadow-[0_0_8px_#38bdf8]' : 'bg-slate-700'
              }`}
            />
            <span className={ledState.keys ? 'text-sky-300' : undefined}>KEYS IN</span>
          </div>
          <div className="inline-flex items-center gap-2">
            <span
              aria-hidden="true"
              className={`h-2 w-2 rounded-full transition-colors ${
                ledState.pedal ? 'bg-violet-400 shadow-[0_0_8px_#a78bfa]' : 'bg-slate-700'
              }`}
            />
            <span className={ledState.pedal ? 'text-violet-300' : undefined}>PEDAL IN</span>
          </div>
          <div className="inline-flex items-center gap-2">
            <span
              aria-hidden="true"
              className={`h-2 w-2 rounded-full transition-colors ${
                ledState.out ? 'bg-amber-400 shadow-[0_0_8px_#f59e0b]' : 'bg-slate-700'
              }`}
            />
            <span className={ledState.out ? 'text-amber-300' : undefined}>MIDI OUT</span>
          </div>
        </div>
      </div>

      {/* Connect Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1f2636] p-4 sm:px-5">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={bleConnected ? onDisconnectBle : onConnectBle}
            className={`inline-flex min-h-[42px] items-center gap-2 whitespace-nowrap rounded-lg border px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 ${
              bleConnected
                ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/20'
                : 'border-sky-500/60 bg-sky-600 text-white hover:bg-sky-500'
            }`}
          >
            <Bluetooth className="h-4 w-4 shrink-0" aria-hidden="true" />
            {bleConnected
              ? `Bluetooth Connected (${bleDeviceName ?? 'BLE'})`
              : 'Connect Bluetooth MIDI'}
          </button>

          <button
            type="button"
            onClick={onConnectUsb}
            className={`inline-flex min-h-[42px] items-center gap-2 whitespace-nowrap rounded-lg border px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 ${
              usbConnected
                ? 'border-sky-500/50 bg-sky-500/15 text-sky-200 hover:bg-sky-500/20'
                : 'border-[#2c364d] bg-[#181e2b] text-slate-100 hover:bg-[#20283a]'
            }`}
          >
            <Usb className="h-4 w-4 shrink-0" aria-hidden="true" />
            {usbConnected
              ? `Refresh USB MIDI (${midiInputs.length} In · ${midiOutputs.length} Out)`
              : 'Connect USB MIDI / Pedals'}
          </button>
        </div>

        {/* Quiet inline active device names summary */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
          <span>
            Piano:{' '}
            <strong className={activePianoName ? 'font-medium text-emerald-400' : 'font-normal text-slate-500'}>
              {activePianoName ?? 'Not connected'}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Pedals:{' '}
            <strong className={activePedalDeviceName ? 'font-medium text-slate-200' : 'font-normal text-slate-500'}>
              {activePedalDeviceName ?? 'Not connected'}
            </strong>
          </span>
        </div>
      </div>

      {/* Per-Device Profile Bar */}
      <div className="flex flex-col gap-3 border-b border-[#1f2636] bg-[#0d121b]/80 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
        <div className="text-xs text-slate-400">
          <span className="font-medium text-slate-200">Active Device Profile: </span>
          {activeProfileDeviceName ? (
            <>
              <span className="font-medium text-emerald-400">{activeProfileDeviceName}</span>
              <span className="mx-1.5 text-slate-600">·</span>
              <span>Auto-saved locally</span>
            </>
          ) : (
            <span>Default Setup (connect a MIDI device to auto-save per device)</span>
          )}
        </div>

        {deviceProfiles.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="saved-device-profile" className="sr-only">
              Saved device profiles
            </label>
            <select
              id="saved-device-profile"
              value={effectiveSelectedId}
              onChange={(e) => setSelectedProfileId(e.target.value)}
              className="max-w-[240px] rounded-md border border-[#2a3347] bg-[#11151e] px-2.5 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
            >
              {deviceProfiles.map((profile) => (
                <option key={profile.id} value={profile.id}>
                  {profile.deviceName} ({profile.pedals.length}{' '}
                  {profile.pedals.length === 1 ? 'Pedal' : 'Pedals'})
                </option>
              ))}
            </select>

            <button
              type="button"
              disabled={!effectiveSelectedId}
              onClick={() => effectiveSelectedId && onLoadDeviceProfile(effectiveSelectedId)}
              className="min-h-[34px] whitespace-nowrap rounded-md border border-[#2a3347] bg-[#151b28] px-3 py-1 text-xs font-medium text-slate-200 transition-colors hover:border-sky-500/50 hover:text-sky-200 disabled:opacity-40"
            >
              Load
            </button>

            <button
              type="button"
              disabled={!effectiveSelectedId}
              onClick={() => effectiveSelectedId && onDeleteDeviceProfile(effectiveSelectedId)}
              aria-label="Delete selected device profile"
              title="Delete selected saved device profile"
              className="inline-flex min-h-[34px] items-center justify-center rounded-md border border-[#2a3347] bg-[#151b28] px-2.5 py-1 text-slate-400 transition-colors hover:border-rose-500/50 hover:text-rose-300 disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      {/* Manual Port Routing Selectors */}
      <div className="grid grid-cols-1 gap-4 bg-[#0d1017]/60 p-4 sm:grid-cols-3 sm:p-5">
        <div>
          <label htmlFor="kb-port" className="mb-1.5 block text-xs font-medium text-slate-300">
            Keyboard Input (USB)
          </label>
          <select
            id="kb-port"
            value={selectedPorts.keyboardInputId}
            onChange={(e) => onUpdatePortRouting({ keyboardInputId: e.target.value })}
            className="w-full rounded-lg border border-[#2a3347] bg-[#11151e] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
          >
            <option value="">None (using Bluetooth BLE)</option>
            {midiInputs.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {preferredPorts.keyboardInputName && !selectedPorts.keyboardInputId && (
            <p className="mt-1 text-[11px] text-slate-500">
              Saved: {preferredPorts.keyboardInputName}
            </p>
          )}
        </div>

        <div>
          <label htmlFor="pedal-port" className="mb-1.5 block text-xs font-medium text-slate-300">
            Pedal Interface Input (USB)
          </label>
          <select
            id="pedal-port"
            value={selectedPorts.pedalInputId}
            onChange={(e) => onUpdatePortRouting({ pedalInputId: e.target.value })}
            className="w-full rounded-lg border border-[#2a3347] bg-[#11151e] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
          >
            <option value="">None</option>
            {midiInputs.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {preferredPorts.pedalInputName && !selectedPorts.pedalInputId && (
            <p className="mt-1 text-[11px] text-slate-500">
              Saved: {preferredPorts.pedalInputName}
            </p>
          )}
        </div>

        <div>
          <label
            htmlFor="midi-out-port"
            className="mb-1.5 block text-xs font-medium text-slate-300"
          >
            Hardware MIDI Output
          </label>
          <select
            id="midi-out-port"
            value={selectedPorts.outputId}
            onChange={(e) => onUpdatePortRouting({ outputId: e.target.value })}
            className="w-full rounded-lg border border-[#2a3347] bg-[#11151e] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
          >
            <option value="">None (BLE output used if connected)</option>
            {midiOutputs.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {preferredPorts.outputName && !selectedPorts.outputId && (
            <p className="mt-1 text-[11px] text-slate-500">Saved: {preferredPorts.outputName}</p>
          )}
        </div>
      </div>
    </section>
  );
}
