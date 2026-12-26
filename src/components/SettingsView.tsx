import { useState } from 'react';
import { ArrowLeft, Cable, Gauge, Moon, RotateCcw, Sun, Volume2 } from 'lucide-react';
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
  SettingsTab,
  SoundPresetId,
  StudioSettings,
  ThemeMode,
} from '../types/midi';
import { DualPedalEngine } from './DualPedalEngine';
import { MidiConnectionsPanel } from './MidiConnectionsPanel';
import { MidiMonitor } from './MidiMonitor';
import { OpenSourceLicenses } from './OpenSourceLicenses';
import { SoundControls } from './SoundControls';

interface SettingsViewProps {
  activeTab: SettingsTab;
  theme: ThemeMode;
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
  onChangeTab: (tab: SettingsTab) => void;
  onToggleTheme: () => void;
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
  onAuditionDeviceAudio: () => void;
  onAuditionMidiOut: () => void;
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

const SETTINGS_TABS: Array<{
  id: SettingsTab;
  label: string;
  Icon: typeof Cable;
}> = [
  { id: 'connections', label: 'Connections', Icon: Cable },
  { id: 'sound', label: 'Sound', Icon: Volume2 },
  { id: 'pedals', label: 'Pedals', Icon: Gauge },
];

export function SettingsView({
  activeTab,
  theme,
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
  onChangeTab,
  onToggleTheme,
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
  onAuditionDeviceAudio,
  onAuditionMidiOut,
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
      <div className="flex flex-col gap-3 border-b border-slate-200 pb-4 sm:flex-row sm:items-center sm:justify-between dark:border-[#1f2636]">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Studio Settings
          </h1>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Changes save automatically in your browser and per connected MIDI device profile.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onToggleTheme}
            className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-slate-400 hover:text-slate-950 dark:border-[#2a3347] dark:bg-[#11151e] dark:text-slate-300 dark:hover:border-slate-500 dark:hover:text-white"
            title={theme === 'dark' ? 'Switch to Light theme' : 'Switch to Dark theme'}
          >
            {theme === 'dark' ? (
              <Sun className="h-4 w-4 text-amber-400" aria-hidden="true" />
            ) : (
              <Moon className="h-4 w-4 text-slate-600" aria-hidden="true" />
            )}
            {theme === 'dark' ? 'Light' : 'Dark'}
          </button>

          {confirmReset ? (
            <div className="inline-flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onResetAllSettings();
                  setConfirmReset(false);
                }}
                className="min-h-[40px] whitespace-nowrap rounded-xl border border-rose-600 bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-rose-500 dark:border-rose-500/60"
              >
                Confirm Reset
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="min-h-[40px] whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-950 dark:border-[#2a3347] dark:bg-[#11151e] dark:text-slate-300 dark:hover:text-white"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:border-slate-400 hover:text-slate-900 dark:border-[#2a3347] dark:bg-[#11151e] dark:text-slate-400 dark:hover:border-slate-500 dark:hover:text-slate-200"
              title="Restore default audio, pedal, and MIDI routing settings (keeps saved recordings)"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Reset Defaults
            </button>
          )}

          <button
            type="button"
            onClick={onBackToPlay}
            className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-sky-500/40 bg-sky-50 px-3.5 py-1.5 text-xs font-semibold text-sky-800 transition-colors hover:bg-sky-100 dark:border-sky-500/50 dark:bg-sky-500/15 dark:text-sky-200 dark:hover:bg-sky-500/25"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to Play
          </button>
        </div>
      </div>

      {/* Sub-Tabs Bar: Connections · Sound · Pedals */}
      <div
        role="tablist"
        aria-label="Settings sections"
        className="grid grid-cols-3 gap-1 rounded-2xl border border-slate-200 bg-slate-100/90 p-1.5 dark:border-[#232b3d] dark:bg-[#0d1017]"
      >
        {SETTINGS_TABS.map(({ id, label, Icon }) => {
          const isSelected = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              id={`settings-tab-${id}`}
              aria-selected={isSelected}
              aria-controls={`settings-panel-${id}`}
              onClick={() => onChangeTab(id)}
              className={`inline-flex min-h-[44px] items-center justify-center gap-2 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-semibold transition-colors sm:text-sm ${
                isSelected
                  ? 'bg-white text-sky-700 shadow-xs ring-1 ring-slate-200 dark:bg-[#182032] dark:text-sky-200 dark:shadow-none dark:ring-sky-500/40'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{label}</span>
              {id === 'pedals' && (
                <span className="hidden font-mono text-[11px] opacity-75 sm:inline">
                  ({pedals.length})
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Active Tab Panel */}
      {activeTab === 'connections' && (
        <div
          id="settings-panel-connections"
          role="tabpanel"
          aria-labelledby="settings-tab-connections"
          className="flex flex-col gap-5"
        >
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
            externalPedalDeviceName={externalPedalDeviceName}
            pianoPedalCount={pedals.length}
            activeProfileDeviceName={activeProfileDeviceName}
            deviceProfiles={deviceProfiles}
            onConnectBle={onConnectBle}
            onDisconnectBle={onDisconnectBle}
            onConnectUsb={onConnectUsb}
            onUpdatePortRouting={onUpdatePortRouting}
            onLoadDeviceProfile={onLoadDeviceProfile}
            onDeleteDeviceProfile={onDeleteDeviceProfile}
          />

          <MidiMonitor logs={logs} onClearLogs={onClearLogs} />
        </div>
      )}

      {activeTab === 'sound' && (
        <div
          id="settings-panel-sound"
          role="tabpanel"
          aria-labelledby="settings-tab-sound"
        >
          <SoundControls
            sampleStatus={sampleStatus}
            sampleProgress={sampleProgress}
            settings={settings}
            activeMidiOutName={activeMidiOutName}
            onUpdateSettings={onUpdateSettings}
            onSelectSoundPreset={onSelectSoundPreset}
            onSelectMidiOutProgram={onSelectMidiOutProgram}
            onAuditionDeviceAudio={onAuditionDeviceAudio}
            onAuditionMidiOut={onAuditionMidiOut}
          />
        </div>
      )}

      {activeTab === 'pedals' && (
        <div
          id="settings-panel-pedals"
          role="tabpanel"
          aria-labelledby="settings-tab-pedals"
        >
          <DualPedalEngine
            pedals={pedals}
            pedalValues={pedalValues}
            activePreset={activePedalPreset}
            learningPedalId={learningPedalId}
            isDetectingPedals={isDetectingPedals}
            detectedCandidates={detectedCandidates}
            activePianoName={activePianoName}
            externalPedalDeviceName={externalPedalDeviceName}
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
        </div>
      )}

      {/* Open-Source Licenses & Third-Party Notices */}
      <OpenSourceLicenses />
    </div>
  );
}
