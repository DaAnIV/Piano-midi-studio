import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Cable, Gauge, Monitor, Moon, RotateCcw, Sun, Volume2 } from 'lucide-react';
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
  ThemePreference,
} from '../types/midi';
import { DualPedalEngine } from './DualPedalEngine';
import { MidiConnectionsPanel } from './MidiConnectionsPanel';
import { MidiMonitor } from './MidiMonitor';
import { OpenSourceLicenses } from './OpenSourceLicenses';
import { SoundControls } from './SoundControls';

interface SettingsViewProps {
  activeTab: SettingsTab;
  themePreference: ThemePreference;
  systemTheme: ThemeMode;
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
  onSelectThemePreference: (pref: ThemePreference) => void;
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

const PANEL_ID_TO_TAB: Record<string, SettingsTab> = {
  'settings-panel-connections': 'connections',
  'settings-panel-sound': 'sound',
  'settings-panel-pedals': 'pedals',
};

export function SettingsView({
  activeTab,
  themePreference,
  systemTheme,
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
  onSelectThemePreference,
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
  const tabRefs = useRef<Record<SettingsTab, HTMLButtonElement | null>>({
    connections: null,
    sound: null,
    pedals: null,
  });
  const panelsWrapperRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const wrapper = panelsWrapperRef.current;
    if (!wrapper) return;
    const handleBeforeMatch = (e: Event) => {
      const panel = (e.target as HTMLElement | null)?.closest<HTMLElement>('[role="tabpanel"]');
      const nextTab = panel ? PANEL_ID_TO_TAB[panel.id] : undefined;
      if (nextTab) {
        onChangeTab(nextTab);
      }
    };
    wrapper.addEventListener('beforematch', handleBeforeMatch);
    return () => wrapper.removeEventListener('beforematch', handleBeforeMatch);
  }, [onChangeTab]);

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    let nextIndex = -1;
    if (e.key === 'ArrowRight') {
      nextIndex = (index + 1) % SETTINGS_TABS.length;
    } else if (e.key === 'ArrowLeft') {
      nextIndex = (index - 1 + SETTINGS_TABS.length) % SETTINGS_TABS.length;
    } else if (e.key === 'Home') {
      nextIndex = 0;
    } else if (e.key === 'End') {
      nextIndex = SETTINGS_TABS.length - 1;
    }
    if (nextIndex === -1) return;
    e.preventDefault();
    const nextTab = SETTINGS_TABS[nextIndex].id;
    onChangeTab(nextTab);
    tabRefs.current[nextTab]?.focus();
  };

  const themeOptions: Array<{
    id: ThemePreference;
    label: string;
    title: string;
    Icon: typeof Monitor;
  }> = [
    {
      id: 'system',
      label: `System (${systemTheme === 'dark' ? 'Dark' : 'Light'})`,
      title: `Follow OS preference (currently ${systemTheme})`,
      Icon: Monitor,
    },
    { id: 'light', label: 'Light', title: 'Always use Light theme', Icon: Sun },
    { id: 'dark', label: 'Dark', title: 'Always use Dark theme', Icon: Moon },
  ];

  const hiddenUntilFoundProps = { hidden: 'until-found' } as Record<string, unknown>;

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
          <div
            role="radiogroup"
            aria-label="Color theme"
            className="inline-flex items-center rounded-xl border border-slate-300 bg-slate-100 p-0.5 dark:border-[#2a3347] dark:bg-[#0d1017]"
          >
            {themeOptions.map(({ id, label, title, Icon }) => {
              const isChecked = themePreference === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={isChecked}
                  title={title}
                  onClick={() => onSelectThemePreference(id)}
                  className={`inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 ${
                    isChecked
                      ? 'bg-white text-sky-700 shadow-xs dark:bg-[#182032] dark:text-sky-200 dark:shadow-none'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>

          {confirmReset ? (
            <div className="inline-flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  onResetAllSettings();
                  setConfirmReset(false);
                }}
                className="min-h-[40px] whitespace-nowrap rounded-xl border border-rose-600 bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-rose-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 dark:border-rose-500/60"
              >
                Confirm Reset
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                className="min-h-[40px] whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 dark:border-[#2a3347] dark:bg-[#11151e] dark:text-slate-300 dark:hover:text-white"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:border-slate-400 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 dark:border-[#2a3347] dark:bg-[#11151e] dark:text-slate-400 dark:hover:border-slate-500 dark:hover:text-slate-200"
              title="Restore default audio, pedal, and MIDI routing settings (keeps saved recordings)"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Reset Defaults
            </button>
          )}

          <button
            type="button"
            onClick={onBackToPlay}
            className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-sky-500/40 bg-sky-50 px-3.5 py-1.5 text-xs font-semibold text-sky-800 transition-colors hover:bg-sky-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 dark:border-sky-500/50 dark:bg-sky-500/15 dark:text-sky-200 dark:hover:bg-sky-500/25"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to Play
          </button>
        </div>
      </div>

      {/* Sub-Tabs Bar: Connections · Sound · Pedals (WAI-ARIA roving tabIndex + forced-colors shape indicator) */}
      <div
        role="tablist"
        aria-label="Settings sections"
        className="grid grid-cols-3 gap-1 rounded-2xl border border-slate-200 bg-slate-100/90 p-1.5 dark:border-[#232b3d] dark:bg-[#0d1017]"
      >
        {SETTINGS_TABS.map(({ id, label, Icon }, index) => {
          const isSelected = activeTab === id;
          return (
            <button
              key={id}
              ref={(el) => {
                tabRefs.current[id] = el;
              }}
              type="button"
              role="tab"
              id={`settings-tab-${id}`}
              aria-selected={isSelected}
              tabIndex={isSelected ? 0 : -1}
              onClick={() => onChangeTab(id)}
              onKeyDown={(e) => handleTabKeyDown(e, index)}
              className={`relative inline-flex min-h-[44px] items-center justify-center gap-2 whitespace-nowrap rounded-xl px-3 py-2 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 sm:text-sm aria-selected:after:pointer-events-none aria-selected:after:absolute aria-selected:after:inset-x-3 aria-selected:after:bottom-1 aria-selected:after:border-b-2 aria-selected:after:border-current ${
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

      {/* Tab Panels: kept mounted with hidden="until-found" so inactive settings remain searchable */}
      <div ref={panelsWrapperRef}>
        <div
          id="settings-panel-connections"
          role="tabpanel"
          aria-labelledby="settings-tab-connections"
          {...(activeTab !== 'connections' ? hiddenUntilFoundProps : {})}
        >
          <div className="flex flex-col gap-5">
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
        </div>

        <div
          id="settings-panel-sound"
          role="tabpanel"
          aria-labelledby="settings-tab-sound"
          {...(activeTab !== 'sound' ? hiddenUntilFoundProps : {})}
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

        <div
          id="settings-panel-pedals"
          role="tabpanel"
          aria-labelledby="settings-tab-pedals"
          {...(activeTab !== 'pedals' ? hiddenUntilFoundProps : {})}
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
      </div>

      {/* Open-Source Licenses & Third-Party Notices */}
      <OpenSourceLicenses />
    </div>
  );
}
