import { useState } from 'react';
import { ArrowLeft, RotateCcw } from 'lucide-react';
import type {
  DeviceProfile,
  MidiLogEntry,
  MidiPortInfo,
  PedalConfig,
  PedalDetectionCandidate,
  PedalId,
  PedalPresetId,
  PreferredMidiPorts,
  SampleEngineStatus,
  SoundPresetId,
  StudioSettings,
} from '../types/midi';
import { DualPedalEngine } from './DualPedalEngine';
import { MidiConnectionsPanel } from './MidiConnectionsPanel';
import { MidiMonitor } from './MidiMonitor';
import { SoundControls } from './SoundControls';

interface SettingsViewProps {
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
  sampleStatus: SampleEngineStatus;
  sampleProgress: number;
  settings: StudioSettings;
  activeMidiOutName: string | null;
  pedals: PedalConfig[];
  pedalValues: Record<PedalId, number>;
  activePedalPreset: PedalPresetId;
  learningPedalId: PedalId | null;
  isDetectingPedals: boolean;
  detectedCandidates: PedalDetectionCandidate[];
  currentDamperTau: number;
  logs: MidiLogEntry[];
  onBackToPlay: () => void;
  onConnectBle: () => void;
  onDisconnectBle: () => void;
  onConnectUsb: () => void;
  onUpdatePortRouting: (
    partial: Partial<{ keyboardInputId: string; pedalInputId: string; outputId: string }>
  ) => void;
  onLoadDeviceProfile: (profileId: string) => void;
  onDeleteDeviceProfile: (profileId: string) => void;
  onUpdateSettings: (partial: Partial<StudioSettings>) => void;
  onSelectSoundPreset: (preset: SoundPresetId) => void;
  onSelectMidiOutProgram: (program: number) => void;
  onApplyPedalPreset: (preset: Exclude<PedalPresetId, 'custom'>) => void;
  onUpdatePedal: (id: PedalId, partial: Partial<PedalConfig>) => void;
  onAddPedal: () => void;
  onRemovePedal: (id: PedalId) => void;
  onToggleLearn: (id: PedalId) => void;
  onStartPedalDetection: () => void;
  onCancelPedalDetection: () => void;
  onApplyDetectedPedals: () => void;
  onVirtualPedalChange: (id: PedalId, value: number) => void;
  onClearLogs: () => void;
  onResetAllSettings: () => void;
}

export function SettingsView({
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
  sampleStatus,
  sampleProgress,
  settings,
  activeMidiOutName,
  pedals,
  pedalValues,
  activePedalPreset,
  learningPedalId,
  isDetectingPedals,
  detectedCandidates,
  currentDamperTau,
  logs,
  onBackToPlay,
  onConnectBle,
  onDisconnectBle,
  onConnectUsb,
  onUpdatePortRouting,
  onLoadDeviceProfile,
  onDeleteDeviceProfile,
  onUpdateSettings,
  onSelectSoundPreset,
  onSelectMidiOutProgram,
  onApplyPedalPreset,
  onUpdatePedal,
  onAddPedal,
  onRemovePedal,
  onToggleLearn,
  onStartPedalDetection,
  onCancelPedalDetection,
  onApplyDetectedPedals,
  onVirtualPedalChange,
  onClearLogs,
  onResetAllSettings,
}: SettingsViewProps) {
  const [confirmReset, setConfirmReset] = useState(false);

  return (
    <div className="flex flex-col gap-5">
      {/* Settings Page Header */}
      <div className="flex flex-col gap-3 border-b border-[#1f2636] pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-slate-100">
            Output, MIDI &amp; Pedal Settings
          </h1>
          <p className="mt-0.5 text-xs text-slate-400">
            Changes save automatically in your browser and per connected MIDI device profile.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {confirmReset ? (
            <div className="inline-flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onResetAllSettings();
                  setConfirmReset(false);
                }}
                className="min-h-[36px] whitespace-nowrap rounded-lg border border-rose-500/60 bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-rose-500"
              >
                Confirm Reset
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="min-h-[36px] whitespace-nowrap rounded-lg border border-[#2a3347] bg-[#11151e] px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-white"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#2a3347] bg-[#11151e] px-3 py-1.5 text-xs font-medium text-slate-400 transition-colors hover:border-slate-500 hover:text-slate-200"
              title="Restore default audio, pedal, and MIDI routing settings (keeps saved recordings)"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Reset Defaults
            </button>
          )}

          <button
            type="button"
            onClick={onBackToPlay}
            className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-sky-500/50 bg-sky-500/15 px-3.5 py-1.5 text-xs font-semibold text-sky-200 transition-colors hover:bg-sky-500/25"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to Play
          </button>
        </div>
      </div>

      {/* 1. Hardware, MIDI Connections & Per-Device Profiles */}
      <MidiConnectionsPanel
        bleConnected={bleConnected}
        bleDeviceName={bleDeviceName}
        usbConnected={usbConnected}
        midiInputs={midiInputs}
        midiOutputs={midiOutputs}
        selectedPorts={selectedPorts}
        preferredPorts={preferredPorts}
        ledState={ledState}
        activePianoName={activePianoName}
        activePedalDeviceName={activePedalDeviceName}
        activeProfileDeviceName={activeProfileDeviceName}
        deviceProfiles={deviceProfiles}
        onConnectBle={onConnectBle}
        onDisconnectBle={onDisconnectBle}
        onConnectUsb={onConnectUsb}
        onUpdatePortRouting={onUpdatePortRouting}
        onLoadDeviceProfile={onLoadDeviceProfile}
        onDeleteDeviceProfile={onDeleteDeviceProfile}
      />

      {/* 2. Output Sound & Device Audio Engine */}
      <SoundControls
        sampleStatus={sampleStatus}
        sampleProgress={sampleProgress}
        settings={settings}
        activeMidiOutName={activeMidiOutName}
        onUpdateSettings={onUpdateSettings}
        onSelectSoundPreset={onSelectSoundPreset}
        onSelectMidiOutProgram={onSelectMidiOutProgram}
      />

      {/* 3. Dynamic 1–3 Pedal Engine, Auto-Detection Wizard & Half-Damper Physics */}
      <DualPedalEngine
        pedals={pedals}
        pedalValues={pedalValues}
        activePreset={activePedalPreset}
        learningPedalId={learningPedalId}
        isDetectingPedals={isDetectingPedals}
        detectedCandidates={detectedCandidates}
        activePedalDeviceName={activePedalDeviceName}
        settings={settings}
        currentDamperTau={currentDamperTau}
        onApplyPreset={onApplyPedalPreset}
        onUpdatePedal={onUpdatePedal}
        onAddPedal={onAddPedal}
        onRemovePedal={onRemovePedal}
        onToggleLearn={onToggleLearn}
        onStartPedalDetection={onStartPedalDetection}
        onCancelPedalDetection={onCancelPedalDetection}
        onApplyDetectedPedals={onApplyDetectedPedals}
        onVirtualPedalChange={onVirtualPedalChange}
        onUpdateSettings={onUpdateSettings}
      />

      {/* 4. Live MIDI Event Monitor */}
      <MidiMonitor logs={logs} onClearLogs={onClearLogs} />
    </div>
  );
}
