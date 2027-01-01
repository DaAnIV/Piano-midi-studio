import { TimingCalibration, type TimingCalibrationProps } from './TimingCalibration';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Cable, Gauge, Monitor, Moon, Settings2, Sun, Volume2 } from 'lucide-react';
import type {
  DeviceProfile,
  MidiActivity,
  MidiLogEntry,
  MidiPortInfo,
  PedalConfig,
  PedalDetectionCandidate,
  PedalId,
  PedalRawReading,
  PedalSourceMode,
  PreferredMidiPorts,
  SampleEngineStatus,
  SettingsTab,
  SoundPresetId,
  StudioSettings,
  ThemeMode,
  ThemePreference,
} from '../types/midi';
import { hasCustomPedalRouting, shouldSendMidiThru } from '../services/midiManager';
import { DualPedalEngine } from './DualPedalEngine';
import { MidiConnectionsPanel } from './MidiConnectionsPanel';
import { MidiDiagnostics } from './MidiDiagnostics';
import { MidiMonitor } from './MidiMonitor';
import { OpenSourceLicenses } from './OpenSourceLicenses';
import { PlaybackOutput } from './PlaybackOutput';
import { SoundControls } from './SoundControls';
import type { StorageBackupProps } from './StorageBackupPanel';
import { sharedPreferences } from '../services/googleSync/model';
import { SettingsData } from './SettingsData';
import { SegmentedRadioGroup } from './SegmentedRadioGroup';
import { isAndroidShell } from '../platform/capacitorEnvironment';

interface SettingsViewProps {
  timingCalibration: TimingCalibrationProps;
  backup: StorageBackupProps;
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
  ledState: MidiActivity;
  keyboardActivity: { portId: string; deliveryMs: number | null } | null;
  onTestNote: (destination: 'device' | 'wired' | 'bluetooth') => boolean;
  activePianoName: string | null;
  externalPedalDeviceName: string | null;
  activeProfileDeviceName: string | null;
  deviceProfiles: DeviceProfile[];
  sampleStatus: SampleEngineStatus;
  sampleProgress: number;
  settings: StudioSettings;
  activeMidiOutName: string | null;
  pedals: PedalConfig[];
  pedalValues: Record<PedalId, number>;
  rawPedalReadings: Partial<Record<PedalId, PedalRawReading>>;
  learningPedalId: PedalId | null;
  isDetectingPedals: boolean;
  detectedCandidates: PedalDetectionCandidate[];
  logs: MidiLogEntry[];
  onChangeTab: (tab: SettingsTab) => void;
  onSelectThemePreference: (pref: ThemePreference) => void;
  onBackToPlay: () => void;
  onOpenTraining: () => void;
  onConnectBle: () => Promise<boolean>;
  onDisconnectBle: () => void;
  onConnectUsb: () => Promise<boolean>;
  onUpdatePortRouting: (
    partial: Partial<{ keyboardInputId: string; pedalInputId: string; outputId: string }>,
    options?: { syncSourceModeOnClear?: boolean }
  ) => void;
  onLoadDeviceProfile: (profileId: string) => void;
  onDeleteDeviceProfile: (profileId: string) => void;
  onUpdateSettings: (partial: Partial<StudioSettings>) => void;
  onSelectSoundPreset: (preset: SoundPresetId) => void;
  onSelectMidiOutProgram: (program: number) => void;
  onAuditionDeviceAudio: () => void;
  onAuditionMidiOut: () => void;
  onChangePedalSourceMode: (mode: PedalSourceMode) => void;
  onSetPedalCount: (count: PedalId) => void;
  onUpdatePedal: (id: PedalId, partial: Partial<PedalConfig>) => void;
  onToggleLearn: (id: PedalId) => void;
  onStartPedalDetection: () => void;
  onCancelPedalDetection: () => void;
  onApplyDetectedPedals: () => void;
  onClearLogs: () => void;
  onResetAllSettings: () => void;
}

const SETTINGS_TABS: Array<{
  id: SettingsTab;
  label: string;
  Icon: typeof Cable;
}> = [
  { id: 'general', label: 'General', Icon: Settings2 },
  { id: 'connections', label: 'Connections', Icon: Cable },
  { id: 'sound', label: 'Sound', Icon: Volume2 },
  { id: 'pedals', label: 'Pedals', Icon: Gauge },
];

const PANEL_ID_TO_TAB: Record<string, SettingsTab> = {
  'settings-panel-general': 'general',
  'settings-panel-connections': 'connections',
  'settings-panel-sound': 'sound',
  'settings-panel-pedals': 'pedals',
};

export function SettingsView({
  timingCalibration,
  backup,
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
  keyboardActivity,
  onTestNote,
  activePianoName,
  externalPedalDeviceName,
  activeProfileDeviceName,
  deviceProfiles,
  sampleStatus,
  sampleProgress,
  settings,
  activeMidiOutName,
  pedals,
  pedalValues,
  rawPedalReadings,
  learningPedalId,
  isDetectingPedals,
  detectedCandidates,
  logs,
  onChangeTab,
  onSelectThemePreference,
  onBackToPlay,
  onOpenTraining,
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
  onChangePedalSourceMode,
  onSetPedalCount,
  onUpdatePedal,
  onToggleLearn,
  onStartPedalDetection,
  onCancelPedalDetection,
  onApplyDetectedPedals,
  onClearLogs,
  onResetAllSettings,
}: SettingsViewProps) {
  const tabRefs = useRef<Record<SettingsTab, HTMLButtonElement | null>>({
    general: null,
    connections: null,
    sound: null,
    pedals: null,
  });
  const panelsWrapperRef = useRef<HTMLDivElement | null>(null);
  const pendingFocus = useRef<{ tab: SettingsTab; id: string } | null>(null);

  function openSection(tab: SettingsTab, id: string) {
    if (tab === activeTab) {
      document.getElementById(id)?.focus();
      return;
    }
    pendingFocus.current = { tab, id };
    onChangeTab(tab);
  }

  useEffect(() => {
    if (pendingFocus.current?.tab === activeTab) {
      document.getElementById(pendingFocus.current.id)?.focus();
      pendingFocus.current = null;
    }
  }, [activeTab]);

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

  const [connectionFeedback, setConnectionFeedback] = useState('');
  const [directPedalFeedback, setDirectPedalFeedback] = useState('');
  const [connectingDirectPedal, setConnectingDirectPedal] = useState(false);
  const keyboardVerified = Boolean(keyboardActivity && (
    keyboardActivity.portId === selectedPorts.keyboardInputId ||
    (bleConnected && keyboardActivity.portId.startsWith('ble:'))
  ));
  const wiredOutput = midiOutputs.find((port) => port.id === selectedPorts.outputId);
  const bluetoothOutput = bleConnected ? bleDeviceName || 'Bluetooth MIDI' : null;

  async function connect(kind: 'USB' | 'Bluetooth') {
    setConnectionFeedback(`Opening ${kind} MIDI…`);
    const connected = await (kind === 'USB' ? onConnectUsb() : onConnectBle());
    if (connected) {
      setConnectionFeedback('');
    } else if (kind === 'USB') {
      setConnectionFeedback('Could not open USB MIDI. Allow MIDI in the site settings, reconnect the device, and try again.');
    } else {
      setConnectionFeedback('Could not open Bluetooth MIDI. Check permissions, turn on Bluetooth and pairing on your piano, then try again.');
    }
  }

  async function connectAndroidUsbPedal() {
    setConnectingDirectPedal(true);
    setDirectPedalFeedback('Opening USB pedal adapter…');
    try {
      if (!await onConnectUsb()) throw new Error('Could not open Android MIDI.');
      const { connectDirectUsbPedal } = await import('../platform/nativeMidi');
      const { portId } = await connectDirectUsbPedal();
      if (portId) onUpdatePortRouting({ pedalInputId: portId });
      setDirectPedalFeedback('USB pedal connected. Press the pedal to check the Pedal In indicator.');
    } catch (error) {
      setDirectPedalFeedback(
        error instanceof Error ? error.message :
          (error as { message?: string } | null)?.message || 'Could not connect the USB pedal adapter.',
      );
    } finally {
      setConnectingDirectPedal(false);
    }
  }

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
          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
            Changes save automatically in your browser and per connected MIDI device profile.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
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

      <div
        role="tablist"
        aria-label="Settings sections"
        className="studio-scroll flex min-w-0 gap-1 overflow-x-auto rounded-2xl border border-slate-200 bg-slate-100/90 p-1.5 dark:border-[#232b3d] dark:bg-[#0d1017]"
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
              aria-controls={`settings-panel-${id}`}
              tabIndex={isSelected ? 0 : -1}
              onClick={() => onChangeTab(id)}
              onKeyDown={(e) => handleTabKeyDown(e, index)}
              className={`relative inline-flex min-h-[44px] flex-1 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-xl px-1.5 py-2 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 sm:gap-2 sm:px-3 sm:text-sm aria-selected:after:pointer-events-none aria-selected:after:absolute aria-selected:after:inset-x-3 aria-selected:after:bottom-1 aria-selected:after:border-b-2 aria-selected:after:border-current ${
                isSelected
                  ? 'bg-white text-sky-700 shadow-xs ring-1 ring-slate-200 dark:bg-[#182032] dark:text-sky-200 dark:shadow-none dark:ring-sky-500/40'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <Icon className="hidden h-4 w-4 shrink-0 sm:block" aria-hidden="true" />
              <span>{label}</span>
            </button>
          );
        })}
      </div>

      {/* Tab Panels: kept mounted with hidden="until-found" so inactive settings remain searchable */}
      <div ref={panelsWrapperRef}>
        <div
          id="settings-panel-general"
          role="tabpanel"
          aria-labelledby="settings-tab-general"
          {...(activeTab !== 'general' ? hiddenUntilFoundProps : {})}
        >
          <div className="grid min-w-0 gap-5">
            <div className="grid min-w-0 gap-3 sm:grid-cols-2">
              <section aria-labelledby="appearance-heading" className="rounded-xl border border-slate-200 bg-white p-3 dark:border-[#232b3d] dark:bg-[#11151e]">
                <h2 id="appearance-heading" className="mb-2 text-sm font-semibold">Appearance</h2>
                <SegmentedRadioGroup
                  label="Color theme"
                  options={themeOptions.map(({ id, label, title, Icon }) => ({
                    id, title, label: <><Icon className="size-3.5 shrink-0" aria-hidden="true" />{label}</>,
                  }))}
                  value={themePreference}
                  onChange={onSelectThemePreference}
                />
                <div className="mt-3 grid gap-2">
                  <SegmentedRadioGroup
                    label="Keyboard layout"
                    value={settings.keyboardZoom}
                    options={[
                      { id: 'full', label: 'Full' },
                      { id: 'touch', label: 'Touch' },
                    ]}
                    onChange={(keyboardZoom) => onUpdateSettings({ keyboardZoom })}
                  />
                  <label className="flex min-h-11 items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={settings.showWaterfall}
                      onChange={(event) => onUpdateSettings({ showWaterfall: event.target.checked })}
                    />
                    Show note waterfall
                  </label>
                </div>
              </section>
              <section aria-labelledby="practice-settings-heading" className="rounded-xl border border-slate-200 bg-white p-3 dark:border-[#232b3d] dark:bg-[#11151e]">
                <h2 id="practice-settings-heading" className="text-sm font-semibold">Practice</h2>
                <button type="button" onClick={onOpenTraining} className="min-h-11 text-sm font-medium text-sky-700 underline dark:text-sky-300">
                  Open Train controls
                </button>
              </section>
            </div>
            <SettingsData
              backup={backup}
              syncPreferences={sharedPreferences(settings, themePreference)}
              deviceProfiles={deviceProfiles}
              activeProfileDeviceName={activeProfileDeviceName}
              onLoadDeviceProfile={onLoadDeviceProfile}
              onDeleteDeviceProfile={onDeleteDeviceProfile}
              onResetAllSettings={onResetAllSettings}
            />
            <OpenSourceLicenses />
          </div>
        </div>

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
              pedalSourceMode={settings.pedalSourceMode}
              onConnectBle={() => void connect('Bluetooth')}
              onDisconnectBle={() => {
                setConnectionFeedback('');
                onDisconnectBle();
              }}
              onConnectUsb={() => void connect('USB')}
              onUpdatePortRouting={onUpdatePortRouting}
              onOpenPedalSettings={() => onChangeTab('pedals')}
              onOpenData={() => openSection('general', 'settings-data')}
              onOpenSound={() => openSection('sound', 'playback-output-heading')}
              onOpenPlay={onBackToPlay}
              keyboardVerified={keyboardVerified}
              connectionFeedback={connectionFeedback}
            />

            <details className="rounded-xl border border-slate-200 bg-white p-3 dark:border-[#232b3d] dark:bg-[#11151e]">
              <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold">MIDI diagnostics</summary>
              {isAndroidShell() && (
                <div className="mb-3 grid gap-1">
                  <button type="button" disabled={connectingDirectPedal} onClick={() => void connectAndroidUsbPedal()}
                    className="min-h-11 w-fit rounded-lg border border-slate-300 px-3 text-sm font-semibold hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:hover:bg-slate-800">
                    Connect USB pedal directly
                  </button>
                  <p className="text-sm text-slate-600 dark:text-slate-300">Use when a DOREMiDi adapter is missing from the MIDI input list. Studio takes exclusive access to the adapter’s MIDI input.</p>
                  <p role="status" className="text-sm">{directPedalFeedback}</p>
                </div>
              )}
              <MidiDiagnostics
                inputs={midiInputs}
                outputs={midiOutputs}
                selection={selectedPorts}
                bluetoothName={bluetoothOutput}
                liveMode={settings.liveMode}
                pedalSourceMode={settings.pedalSourceMode}
                deliveryMs={keyboardVerified ? keyboardActivity?.deliveryMs ?? null : null}
                inputCorrectionMs={timingCalibration.device?.offset}
              />
              <MidiMonitor logs={logs} onClearLogs={onClearLogs} />
            </details>
          </div>
        </div>

        <div
          className="space-y-4"
          id="settings-panel-sound"
          role="tabpanel"
          aria-labelledby="settings-tab-sound"
          {...(activeTab !== 'sound' ? hiddenUntilFoundProps : {})}
        >
          <PlaybackOutput
            settings={settings}
            activeMidiOutName={activeMidiOutName}
            midiOutputs={midiOutputs}
            outputId={selectedPorts.outputId}
            preferredOutputName={preferredPorts.outputName}
            wiredOutputName={wiredOutput?.name ?? null}
            bluetoothOutputName={bluetoothOutput}
            onSelectOutput={(outputId) => onUpdatePortRouting({ outputId })}
            onOpenConnections={() => openSection('connections', 'settings-tab-connections')}
            onTestNote={onTestNote}
            isAutoSamePianoThruActive={shouldSendMidiThru({
              liveMode: 'hw-thru',
              fromHardwarePiano: true,
              isSameOutputAsPiano: true,
              samePianoThruMode: 'auto',
              hasExternalPedalPort:
                Boolean(externalPedalDeviceName) && settings.pedalSourceMode !== 'piano',
              hasCustomPedalRouting: hasCustomPedalRouting(pedals),
              transpose: settings.transpose,
              velocityCurve: settings.velocityCurve,
              midiOutProgram: settings.midiOutProgram,
            })}
            onUpdateSettings={onUpdateSettings}
            onSelectMidiOutProgram={onSelectMidiOutProgram}
            onAuditionMidiOut={onAuditionMidiOut}
          />
          <SoundControls
            sampleStatus={sampleStatus}
            sampleProgress={sampleProgress}
            settings={settings}
            onUpdateSettings={onUpdateSettings}
            onSelectSoundPreset={onSelectSoundPreset}
            onAuditionDeviceAudio={onAuditionDeviceAudio}
          />
          {activeTab === 'sound' && (
            <TimingCalibration
              key={`${timingCalibration.device?.name}:${timingCalibration.device?.transport}:${timingCalibration.device?.portId}`}
              {...timingCalibration}
            />
          )}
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
            rawPedalReadings={rawPedalReadings}
            learningPedalId={learningPedalId}
            isDetectingPedals={isDetectingPedals}
            detectedCandidates={detectedCandidates}
            activePianoName={activePianoName}
            externalPedalDeviceName={externalPedalDeviceName}
            usbConnected={usbConnected}
            midiInputs={midiInputs}
            selectedPorts={selectedPorts}
            preferredPorts={preferredPorts}
            settings={settings}
            onConnectUsb={onConnectUsb}
            onUpdatePortRouting={onUpdatePortRouting}
            onChangePedalSourceMode={onChangePedalSourceMode}
            onSetPedalCount={onSetPedalCount}
            onUpdatePedal={onUpdatePedal}
            onToggleLearn={onToggleLearn}
            onStartPedalDetection={onStartPedalDetection}
            onCancelPedalDetection={onCancelPedalDetection}
            onApplyDetectedPedals={onApplyDetectedPedals}
            onUpdateSettings={onUpdateSettings}
          />
        </div>
      </div>

    </div>
  );
}
