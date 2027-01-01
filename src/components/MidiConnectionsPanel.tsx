import { useState } from 'react';
import { Bluetooth, Trash2, Usb } from 'lucide-react';
import { isIosShell } from '../platform/capacitorEnvironment';
import type {
  DeviceProfile,
  MidiPortInfo,
  PedalSourceMode,
  PreferredMidiPorts,
} from '../types/midi';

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
  externalPedalDeviceName: string | null;
  pedalSourceMode: PedalSourceMode;
  activeProfileDeviceName: string | null;
  deviceProfiles: DeviceProfile[];
  onConnectBle: () => void;
  onDisconnectBle: () => void;
  onConnectUsb: () => void;
  onUpdatePortRouting: (
    partial: Partial<{ keyboardInputId: string; pedalInputId: string; outputId: string }>,
    options?: { syncSourceModeOnClear?: boolean }
  ) => void;
  onOpenPedalSettings: () => void;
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
  externalPedalDeviceName,
  pedalSourceMode,
  activeProfileDeviceName,
  deviceProfiles,
  onConnectBle,
  onDisconnectBle,
  onConnectUsb,
  onUpdatePortRouting,
  onOpenPedalSettings,
  onLoadDeviceProfile,
  onDeleteDeviceProfile,
}: MidiConnectionsPanelProps) {
  const [selectedProfileId, setSelectedProfileId] = useState<string>('');
  const useSystemBluetoothPicker = isIosShell();
  const effectiveSelectedId =
    selectedProfileId && deviceProfiles.some((p) => p.id === selectedProfileId)
      ? selectedProfileId
      : deviceProfiles[0]?.id ?? '';

  const pedalStatusLabel =
    pedalSourceMode === 'piano'
      ? 'Piano Built-in'
      : pedalSourceMode === 'external'
        ? externalPedalDeviceName
          ? `Adapter (${externalPedalDeviceName})`
          : 'External Adapter (Not connected)'
        : externalPedalDeviceName
          ? `Piano + ${externalPedalDeviceName}`
          : 'Piano + Adapter';

  const pedalStatusClass =
    pedalSourceMode === 'external' && !externalPedalDeviceName
      ? 'font-medium text-amber-700 dark:text-amber-300'
      : pedalSourceMode !== 'piano'
        ? 'font-medium text-violet-700 dark:text-violet-300'
        : activePianoName
          ? 'font-medium text-emerald-700 dark:text-emerald-400'
          : 'font-medium text-slate-700 dark:text-slate-300';

  return (
    <section
      aria-label="MIDI and hardware device connections"
      className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs dark:border-[#232b3d] dark:bg-[#11151e] dark:shadow-none"
    >
      <div className="flex flex-col gap-3 border-b border-slate-200 p-4 sm:p-5 lg:flex-row lg:items-center lg:justify-between dark:border-[#1f2636]">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-200">
            MIDI &amp; Hardware Connections
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Connect a Bluetooth MIDI piano and/or USB MIDI keyboard and pedal adapter. Each
            device&apos;s sound and pedal setup saves automatically by device name.
          </p>
        </div>

        {/* Live MIDI Stream Telemetry */}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 font-mono text-xs text-slate-500 dark:text-slate-400">
          <div className="inline-flex items-center gap-2">
            <span
              aria-hidden="true"
              className={`h-2 w-2 rounded-full transition-colors ${
                ledState.keys
                  ? 'bg-sky-500 shadow-[0_0_8px_#38bdf8] dark:bg-sky-400'
                  : 'bg-slate-300 dark:bg-slate-700'
              }`}
            />
            <span className={ledState.keys ? 'text-sky-700 dark:text-sky-300' : undefined}>
              KEYS IN
            </span>
          </div>
          <div className="inline-flex items-center gap-2">
            <span
              aria-hidden="true"
              className={`h-2 w-2 rounded-full transition-colors ${
                ledState.pedal
                  ? 'bg-violet-500 shadow-[0_0_8px_#a78bfa] dark:bg-violet-400'
                  : 'bg-slate-300 dark:bg-slate-700'
              }`}
            />
            <span className={ledState.pedal ? 'text-violet-700 dark:text-violet-300' : undefined}>
              PEDAL IN
            </span>
          </div>
          <div className="inline-flex items-center gap-2">
            <span
              aria-hidden="true"
              className={`h-2 w-2 rounded-full transition-colors ${
                ledState.out
                  ? 'bg-amber-500 shadow-[0_0_8px_#f59e0b] dark:bg-amber-400'
                  : 'bg-slate-300 dark:bg-slate-700'
              }`}
            />
            <span className={ledState.out ? 'text-amber-700 dark:text-amber-300' : undefined}>
              MIDI OUT
            </span>
          </div>
        </div>
      </div>

      {/* Connect Actions */}
      <div className="flex flex-col gap-3 border-b border-slate-200 p-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-5 dark:border-[#1f2636]">
        <div className="grid grid-cols-1 gap-2.5 sm:flex sm:flex-wrap sm:items-center sm:gap-3">
          <button
            type="button"
            onClick={useSystemBluetoothPicker || !bleConnected ? onConnectBle : onDisconnectBle}
            className={`inline-flex min-h-[44px] items-center justify-center gap-2 whitespace-nowrap rounded-xl border px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 ${
              bleConnected
                ? 'border-emerald-500/50 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:bg-emerald-500/15 dark:text-emerald-200 dark:hover:bg-emerald-500/20'
                : 'border-sky-600 bg-sky-600 text-white hover:bg-sky-500 dark:border-sky-500/60'
            }`}
          >
            <Bluetooth className="h-4 w-4 shrink-0" aria-hidden="true" />
            {useSystemBluetoothPicker ? 'Bluetooth MIDI Devices' : bleConnected
              ? `Bluetooth Connected (${bleDeviceName ?? 'BLE'})`
              : 'Connect Bluetooth MIDI'}
          </button>

          <button
            type="button"
            onClick={onConnectUsb}
            className={`inline-flex min-h-[44px] items-center justify-center gap-2 whitespace-nowrap rounded-xl border px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 ${
              usbConnected
                ? 'border-sky-500/40 bg-sky-50 text-sky-800 hover:bg-sky-100 dark:border-sky-500/50 dark:bg-sky-500/15 dark:text-sky-200 dark:hover:bg-sky-500/20'
                : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50 dark:border-[#2c364d] dark:bg-[#181e2b] dark:text-slate-100 dark:hover:bg-[#20283a]'
            }`}
          >
            <Usb className="h-4 w-4 shrink-0" aria-hidden="true" />
            {usbConnected
              ? `Refresh USB MIDI (${midiInputs.length} In · ${midiOutputs.length} Out)`
              : 'Connect USB MIDI'}
          </button>
        </div>

        {/* Clear 2-item hardware summary synced with Pedal Source */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
          <span>
            Keyboard:{' '}
            <strong
              className={
                activePianoName
                  ? 'font-medium text-emerald-700 dark:text-emerald-400'
                  : 'font-normal text-slate-400 dark:text-slate-500'
              }
            >
              {activePianoName ?? 'Not connected'}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Pedals:{' '}
            <button
              type="button"
              onClick={onOpenPedalSettings}
              className={`${pedalStatusClass} rounded hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500`}
              title="Open Pedal settings"
            >
              {pedalStatusLabel}
            </button>
          </span>
        </div>
      </div>

      {/* Per-Device Profile Bar */}
      <div className="flex flex-col gap-3 border-b border-slate-200 bg-slate-50/70 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5 dark:border-[#1f2636] dark:bg-[#0d121b]/80">
        <div className="text-xs text-slate-600 dark:text-slate-400">
          <span className="font-medium text-slate-900 dark:text-slate-200">
            Active Device Profile:{' '}
          </span>
          {activeProfileDeviceName ? (
            <>
              <span className="font-medium text-emerald-700 dark:text-emerald-400">
                {activeProfileDeviceName}
              </span>
              <span className="mx-1.5 text-slate-300 dark:text-slate-600">·</span>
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
              className="min-h-[40px] max-w-[240px] flex-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-900 focus:border-sky-500 focus:outline-none dark:border-[#2a3347] dark:bg-[#11151e] dark:text-slate-100"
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
              className="min-h-[40px] whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-sky-400 hover:text-sky-700 disabled:opacity-40 dark:border-[#2a3347] dark:bg-[#151b28] dark:text-slate-200 dark:hover:border-sky-500/50 dark:hover:text-sky-200"
            >
              Load
            </button>

            <button
              type="button"
              disabled={!effectiveSelectedId}
              onClick={() => effectiveSelectedId && onDeleteDeviceProfile(effectiveSelectedId)}
              aria-label="Delete selected device profile"
              title="Delete selected saved device profile"
              className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-slate-500 transition-colors hover:border-rose-400 hover:text-rose-600 disabled:opacity-40 dark:border-[#2a3347] dark:bg-[#151b28] dark:text-slate-400 dark:hover:border-rose-500/50 dark:hover:text-rose-300"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      {/* Manual Port Routing Selectors */}
      <div className="grid grid-cols-1 gap-4 bg-slate-50/40 p-4 sm:grid-cols-3 sm:p-5 dark:bg-[#0d1017]/60">
        <div>
          <label
            htmlFor="kb-port"
            className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
          >
            Keyboard Input (USB)
          </label>
          <select
            id="kb-port"
            value={selectedPorts.keyboardInputId}
            onChange={(e) => onUpdatePortRouting({ keyboardInputId: e.target.value })}
            className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-sky-500 focus:outline-none dark:border-[#2a3347] dark:bg-[#11151e] dark:text-slate-100"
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
          <label
            htmlFor="pedal-port"
            className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
          >
            External Pedal Adapter (USB)
          </label>
          <select
            id="pedal-port"
            value={selectedPorts.pedalInputId}
            onChange={(e) =>
              onUpdatePortRouting(
                { pedalInputId: e.target.value },
                { syncSourceModeOnClear: true }
              )
            }
            className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-sky-500 focus:outline-none dark:border-[#2a3347] dark:bg-[#11151e] dark:text-slate-100"
          >
            <option value="">None (use piano&apos;s built-in pedal)</option>
            {midiInputs.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          {pedalSourceMode === 'piano' && selectedPorts.pedalInputId ? (
            <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-300">
              Paused while Pedal Source is set to Piano Built-in
            </p>
          ) : (
            preferredPorts.pedalInputName &&
            !selectedPorts.pedalInputId && (
              <p className="mt-1 text-[11px] text-slate-500">
                Saved: {preferredPorts.pedalInputName}
              </p>
            )
          )}
        </div>

        <div>
          <label
            htmlFor="midi-out-port"
            className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300"
          >
            Hardware MIDI Output
          </label>
          <select
            id="midi-out-port"
            value={selectedPorts.outputId}
            onChange={(e) => onUpdatePortRouting({ outputId: e.target.value })}
            className="min-h-[42px] w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-sky-500 focus:outline-none dark:border-[#2a3347] dark:bg-[#11151e] dark:text-slate-100"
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
