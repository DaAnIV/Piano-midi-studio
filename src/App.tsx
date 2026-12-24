import { useCallback, useEffect, useRef, useState } from 'react';
import { CompactPedalMeters } from './components/CompactPedalMeters';
import { MIDIStatusHeader } from './components/MIDIStatusHeader';
import { ModeSelectorBar } from './components/ModeSelectorBar';
import { PianoRoll } from './components/PianoRoll';
import { Recorder } from './components/Recorder';
import { SettingsView } from './components/SettingsView';
import { useAudioEngine } from './hooks/useAudioEngine';
import { normalizeDeviceProfileId, useDeviceProfiles } from './hooks/useDeviceProfiles';
import { useDualPedals } from './hooks/useDualPedals';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { useRecorder } from './hooks/useRecorder';
import { useWebMidi } from './hooks/useWebMidi';
import type {
  MidiSource,
  PedalFunction,
  PedalId,
  SoundPresetId,
  StudioSettings,
  StudioView,
} from './types/midi';
import {
  applyVelocityCurve,
  describeMidiMessage,
  getDeviceSoundPreset,
  getMidiSoundName,
} from './utils/midiProtocol';

const STORAGE_SETTINGS_KEY = 'concert_midi_studio_settings_v1';

const DEFAULT_SETTINGS: StudioSettings = {
  liveMode: 'app-audio',
  soundPreset: 'yamaha-c5',
  showWaterfall: true,
  volume: 0.86,
  reverb: 0.24,
  brightness: 0.72,
  halfDamperEnabled: true,
  halfDamperCurve: 1.0,
  velocityCurve: 'normal',
  transpose: 0,
  tuningHz: 440,
  hwSostenutoEmulation: true,
  waitForNote: true,
  midiOutProgram: 0,
};

function readInitialView(): StudioView {
  if (typeof window !== 'undefined' && window.location.hash === '#settings') {
    return 'settings';
  }
  return 'play';
}

export default function App() {
  const [activeView, setActiveView] = useState<StudioView>(readInitialView);

  const [settings, setSettings] = useState<StudioSettings>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_SETTINGS_KEY);
      if (raw) {
        return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<StudioSettings>) };
      }
    } catch {
      // Ignore storage errors
    }
    return DEFAULT_SETTINGS;
  });

  const [toast, setToast] = useState<string | null>(null);
  const settingsRef = useRef(settings);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    settingsRef.current = settings;
    try {
      localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // Ignore storage errors
    }
  }, [settings]);

  // Keep view synced with URL hash (#play / #settings) for GitHub Pages & browser back/forward
  useEffect(() => {
    const onHashChange = () => {
      setActiveView(window.location.hash === '#settings' ? 'settings' : 'play');
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigateTo = useCallback((view: StudioView) => {
    setActiveView(view);
    if (typeof window !== 'undefined') {
      const targetHash = view === 'settings' ? '#settings' : '#play';
      if (window.location.hash !== targetHash) {
        window.history.pushState(null, '', targetHash);
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  const updateSettings = useCallback((partial: Partial<StudioSettings>) => {
    setSettings((prev) => ({ ...prev, ...partial }));
  }, []);

  // 1. Dedicated Web Audio Engine Hook (always mounted so view switching never cuts sound)
  const audio = useAudioEngine(settings);

  // 2. Dynamic 1–3 Pedal State, Auto-Detection & Presets Hook
  const dualPedals = useDualPedals(showToast);

  // 3. Per-Device Saved Profiles Hook
  const deviceProfiles = useDeviceProfiles();

  // Forward-declared ref so Web MIDI hook can dispatch into the unified note/pedal handlers
  const handleIncomingMidiRef = useRef<(source: MidiSource, data: Uint8Array) => void>(() => {});

  // 4. Dedicated Web MIDI & Web Bluetooth BLE MIDI Hook
  const midi = useWebMidi({
    hwSostenutoEmulation: settings.hwSostenutoEmulation,
    savedMidiOutProgram: settings.midiOutProgram,
    onNotify: showToast,
    onIncomingMidi: (source, data) => handleIncomingMidiRef.current(source, data),
  });

  // Derive real connected piano & pedal hardware names
  const usbKeyboardName =
    midi.midiInputs.find((i) => i.id === midi.selectedPorts.keyboardInputId)?.name ?? null;
  const usbPedalName =
    midi.midiInputs.find((i) => i.id === midi.selectedPorts.pedalInputId)?.name ?? null;
  const activePianoName =
    (midi.bleConnected ? midi.bleDeviceName ?? 'Bluetooth MIDI' : null) ?? usbKeyboardName;
  const activePedalDeviceName =
    usbPedalName ?? (midi.bleConnected ? midi.bleDeviceName ?? 'Bluetooth MIDI' : null);
  const activeProfileDeviceName = activePianoName ?? activePedalDeviceName;

  // Automatic per-device profile recall on connect
  const lastLoadedProfileIdRef = useRef<string | null>(null);
  const skipNextAutoSaveRef = useRef(false);
  const { getProfileByName, saveProfile } = deviceProfiles;
  const { replacePedals } = dualPedals;

  useEffect(() => {
    if (!activeProfileDeviceName) {
      lastLoadedProfileIdRef.current = null;
      return;
    }

    const profileId = normalizeDeviceProfileId(activeProfileDeviceName);
    if (profileId === lastLoadedProfileIdRef.current) return;
    lastLoadedProfileIdRef.current = profileId;

    const existing = getProfileByName(activeProfileDeviceName);
    if (existing) {
      skipNextAutoSaveRef.current = true;
      setSettings({ ...DEFAULT_SETTINGS, ...existing.settings });
      replacePedals(existing.pedals);
      showToast(`Loaded profile: ${existing.deviceName}`);
    } else {
      saveProfile(activeProfileDeviceName, {
        settings: settingsRef.current,
        pedals: dualPedals.pedalsRef.current,
        pedalDeviceName: activePedalDeviceName,
      });
    }
  }, [
    activePedalDeviceName,
    activeProfileDeviceName,
    dualPedals.pedalsRef,
    getProfileByName,
    replacePedals,
    saveProfile,
    showToast,
  ]);

  // Automatic per-device profile save whenever settings or pedals change while connected
  useEffect(() => {
    if (!activeProfileDeviceName) return;
    if (skipNextAutoSaveRef.current) {
      skipNextAutoSaveRef.current = false;
      return;
    }
    saveProfile(activeProfileDeviceName, {
      settings,
      pedals: dualPedals.pedals,
      pedalDeviceName: activePedalDeviceName,
    });
  }, [
    activePedalDeviceName,
    activeProfileDeviceName,
    dualPedals.pedals,
    saveProfile,
    settings,
  ]);

  // Forward-declared ref for recorder event capture
  const recordEventRef = useRef<(status: number, d1: number, d2: number) => void>(() => {});

  const dispatchNote = useCallback(
    (note: number, velocity: number, skipRecord = false) => {
      const clampedNote = Math.max(21, Math.min(108, note));
      const mode = settingsRef.current.liveMode;
      const playLocal = mode === 'app-audio' || mode === 'hybrid';
      const sendThru = mode === 'hw-thru' || mode === 'hybrid';

      if (velocity > 0) {
        if (playLocal) audio.noteOn(clampedNote, velocity);
        if (sendThru) midi.sendThruNote(clampedNote, velocity);
        if (!skipRecord) recordEventRef.current(0x90, clampedNote, velocity);
      } else {
        if (playLocal) audio.noteOff(clampedNote);
        if (sendThru) midi.sendThruNote(clampedNote, 0);
        if (!skipRecord) recordEventRef.current(0x80, clampedNote, 0);
      }
    },
    [audio, midi]
  );

  const dispatchPedalFunction = useCallback(
    (fn: PedalFunction, value: number, skipRecord = false) => {
      const v = Math.max(0, Math.min(127, Math.round(value)));
      const mode = settingsRef.current.liveMode;
      const playLocal = mode === 'app-audio' || mode === 'hybrid';
      const sendThru = mode === 'hw-thru' || mode === 'hybrid';

      if (fn === 'sustain') {
        const effVal = settingsRef.current.halfDamperEnabled ? v : v >= 64 ? 127 : 0;
        if (playLocal) audio.setDamper(effVal);
        if (sendThru) midi.sendRawOut([0xb0, 64, effVal]);
        if (!skipRecord) recordEventRef.current(0xb0, 64, effVal);
      } else if (fn === 'sostenuto') {
        const isOn = v >= 64;
        const binVal = isOn ? 127 : 0;
        if (playLocal) audio.setSostenuto(binVal);
        if (sendThru) midi.sendThruSostenuto(isOn);
        if (!skipRecord) recordEventRef.current(0xb0, 66, binVal);
      } else if (fn === 'soft') {
        if (playLocal) audio.setSoft(v);
        if (sendThru) midi.sendRawOut([0xb0, 67, v]);
        if (!skipRecord) recordEventRef.current(0xb0, 67, v);
      }
    },
    [audio, midi]
  );

  // 5. Dedicated MIDI Recorder & Playback Hook
  const recorder = useRecorder({
    waitForNote: settings.waitForNote,
    onPlaybackNote: (note, vel) => dispatchNote(note, vel, true),
    onPlaybackPedal: (fn, val) => {
      dispatchPedalFunction(fn, val, true);
      dualPedals.syncGaugeByFunction(fn, val);
    },
    onStopAllSound: () => {
      audio.allNotesOff();
      dualPedals.resetPedalValues();
    },
    onNotify: showToast,
    onLog: midi.appendLog,
  });

  useEffect(() => {
    recordEventRef.current = recorder.recordEventIfActive;
  }, [recorder.recordEventIfActive]);

  // Wire incoming hardware MIDI routing (Notes, Detect Wizard, MIDI Learn, Smart Pedal Auto-Detect, Program Sync, Thru)
  useEffect(() => {
    handleIncomingMidiRef.current = (source, data) => {
      const status = data[0];
      const cmd = status & 0xf0;
      const d1 = data[1] ?? 0;
      const d2 = data[2] ?? 0;

      if (cmd === 0x90 || cmd === 0x80) {
        const transposed = d1 + settingsRef.current.transpose;
        const isNoteOn = cmd === 0x90 && d2 > 0;
        const shapedVel = isNoteOn ? applyVelocityCurve(d2, settingsRef.current.velocityCurve) : 0;
        dispatchNote(transposed, shapedVel, false);
        midi.appendLog(source, describeMidiMessage([status, transposed, shapedVel]));
        return;
      }

      if (cmd === 0xc0) {
        const program = Math.max(0, Math.min(127, d1));
        updateSettings({ midiOutProgram: program });
        midi.appendLog(source, describeMidiMessage([status, program]));
        return;
      }

      if (cmd === 0xb0) {
        // 1. Guided Detect Pedals wizard captures raw CC telemetry directly
        if (dualPedals.isDetectingRef.current) {
          dualPedals.recordDetectionCc(d1, d2);
          midi.appendLog(source, describeMidiMessage(data));
          return;
        }

        // 2. Single-pedal MIDI Learn
        const learnId = dualPedals.learningRef.current;
        if (learnId !== null && d2 > 10) {
          dualPedals.updatePedal(learnId, { cc: d1 });
          dualPedals.setLearningPedalId(null);
          showToast(`Pedal ${learnId} learned CC ${d1}`);
          midi.appendLog('sys', `MIDI Learn: Pedal ${learnId} mapped to CC ${d1}`);
          return;
        }

        // 3. Always-on smart pedal auto-detection (Continuous promotion + auto-expand up to 3 pedals)
        dualPedals.autoDetectIncomingCc(d1, d2);

        let matched = false;
        for (const p of dualPedals.pedalsRef.current) {
          if (p.fn !== 'off' && p.cc === d1) {
            matched = true;
            const rawVal = p.invert ? 127 - d2 : d2;
            const val = p.continuous ? rawVal : rawVal >= 64 ? 127 : 0;
            dualPedals.setPedalValues((prev) =>
              prev[p.id] === val ? prev : { ...prev, [p.id]: val }
            );
            dispatchPedalFunction(p.fn, val, false);
          }
        }

        midi.appendLog(source, describeMidiMessage(data));

        const mode = settingsRef.current.liveMode;
        if (!matched && (mode === 'hw-thru' || mode === 'hybrid')) {
          midi.sendRawOut([status, d1, d2]);
        }
      }
    };
  }, [dispatchNote, dispatchPedalFunction, dualPedals, midi, showToast, updateSettings]);

  const handleVirtualPedalChange = useCallback(
    (id: PedalId, rawValue: number) => {
      audio.ensureAudioReady();
      const pedal = dualPedals.pedalsRef.current.find((p) => p.id === id);
      if (!pedal || pedal.fn === 'off') return;
      const val = pedal.continuous
        ? Math.max(0, Math.min(127, Math.round(rawValue)))
        : rawValue >= 64
          ? 127
          : 0;
      dualPedals.setPedalValues((prev) => ({ ...prev, [id]: val }));
      dispatchPedalFunction(pedal.fn, val, false);
    },
    [audio, dispatchPedalFunction, dualPedals]
  );

  const handleVirtualNoteOn = useCallback(
    (note: number, velocity = 92) => {
      audio.ensureAudioReady();
      dispatchNote(note, velocity, false);
    },
    [audio, dispatchNote]
  );

  const handleVirtualNoteOff = useCallback(
    (note: number) => {
      dispatchNote(note, 0, false);
    },
    [dispatchNote]
  );

  const handlePanic = useCallback(() => {
    recorder.stopPlayback();
    audio.allNotesOff();
    dualPedals.resetPedalValues();
    midi.sendHardwarePanic();
    showToast('All notes silenced & pedals reset');
  }, [audio, dualPedals, midi, recorder, showToast]);

  const handleSelectSoundPreset = useCallback(
    (preset: SoundPresetId) => {
      updateSettings({ soundPreset: preset });
      const info = getDeviceSoundPreset(preset);
      showToast(`Device Audio Preset: ${info.name}`);
    },
    [showToast, updateSettings]
  );

  const handleSelectMidiOutProgram = useCallback(
    (program: number) => {
      const clamped = Math.max(0, Math.min(127, program));
      updateSettings({ midiOutProgram: clamped });
      const soundName = getMidiSoundName(clamped);
      midi.sendRawOut([0xc0, clamped], describeMidiMessage([0xc0, clamped]));
      showToast(`MIDI Out Sound: ${soundName}`);
    },
    [midi, showToast, updateSettings]
  );

  const handleLoadDeviceProfile = useCallback(
    (profileId: string) => {
      const profile = deviceProfiles.getProfileById(profileId);
      if (!profile) return;
      skipNextAutoSaveRef.current = true;
      setSettings({ ...DEFAULT_SETTINGS, ...profile.settings });
      dualPedals.replacePedals(profile.pedals);
      showToast(`Loaded profile: ${profile.deviceName}`);
    },
    [deviceProfiles, dualPedals, showToast]
  );

  const handleDeleteDeviceProfile = useCallback(
    (profileId: string) => {
      const profile = deviceProfiles.getProfileById(profileId);
      deviceProfiles.deleteProfile(profileId);
      if (profile) {
        showToast(`Deleted profile: ${profile.deviceName}`);
      }
    },
    [deviceProfiles, showToast]
  );

  const handleResetAllSettings = useCallback(() => {
    setSettings(DEFAULT_SETTINGS);
    dualPedals.resetPedalsToDefault();
    midi.resetPreferredPorts();
    showToast('Restored default settings (saved recordings preserved)');
  }, [dualPedals, midi, showToast]);

  // 6. Desktop QWERTY & Space/Shift/Alt Shortcuts Hook
  useKeyboardShortcuts({
    transpose: settings.transpose,
    onNoteOn: handleVirtualNoteOn,
    onNoteOff: handleVirtualNoteOff,
    onPedalChange: handleVirtualPedalChange,
  });

  const activeMidiOutName =
    midi.midiOutputs.find((o) => o.id === midi.selectedPorts.outputId)?.name ??
    (midi.bleConnected ? midi.bleDeviceName ?? 'Bluetooth MIDI' : null);

  const currentDamperTau = audio.getDamperTauSeconds(dualPedals.sustainCcValue);

  return (
    <div id="top" className="min-h-screen bg-[#0a0c10] text-slate-100">
      <MIDIStatusHeader
        activeView={activeView}
        onNavigate={navigateTo}
        onPanic={handlePanic}
      />

      <main className="mx-auto flex max-w-[1220px] flex-col gap-5 px-4 py-5 pb-16 sm:px-6">
        {activeView === 'play' ? (
          <>
            {/* 1. Compact Mode Selector, Connected Piano Name & Output Summary */}
            <ModeSelectorBar
              liveMode={settings.liveMode}
              soundPreset={settings.soundPreset}
              sampleStatus={audio.sampleStatus}
              sampleProgress={audio.sampleProgress}
              midiOutProgram={settings.midiOutProgram}
              activePianoName={activePianoName}
              activeMidiOutName={activeMidiOutName}
              bleConnected={midi.bleConnected}
              usbConnected={midi.usbConnected}
              onChangeLiveMode={(liveMode) => updateSettings({ liveMode })}
              onOpenSettings={() => navigateTo('settings')}
            />

            {/* 2. Focal Anchor: 88-Key Piano Roll Stage */}
            <PianoRoll
              keyboardState={audio.keyboardState}
              showWaterfall={settings.showWaterfall}
              onToggleWaterfall={() =>
                updateSettings({ showWaterfall: !settings.showWaterfall })
              }
              onNoteOn={handleVirtualNoteOn}
              onNoteOff={handleVirtualNoteOff}
            />

            {/* 3. Compact Performance Deck: Live Pedal Meters (1–3) + Quick Record */}
            <div className="grid grid-cols-1 items-stretch gap-5 lg:grid-cols-12">
              <div className="flex flex-col lg:col-span-7 [&>section]:flex-1">
                <CompactPedalMeters
                  pedals={dualPedals.pedals}
                  pedalValues={dualPedals.pedalValues}
                  halfDamperEnabled={settings.halfDamperEnabled}
                  currentDamperTau={currentDamperTau}
                  onVirtualPedalChange={handleVirtualPedalChange}
                  onOpenSettings={() => navigateTo('settings')}
                />
              </div>

              <div className="flex flex-col lg:col-span-5 [&>section]:flex-1">
                <Recorder
                  takes={recorder.takes}
                  selectedTakeId={recorder.selectedTakeId}
                  recState={recorder.recState}
                  isPlaying={recorder.isPlaying}
                  waitForNote={settings.waitForNote}
                  transportMs={recorder.transportMs}
                  playbackDurationMs={recorder.playbackDurationMs}
                  recordedEventCount={recorder.recordedEventCount}
                  onStartRecord={() => {
                    audio.ensureAudioReady();
                    recorder.startRecording();
                  }}
                  onStopRecord={recorder.stopRecording}
                  onPlayTake={(take, offset) => {
                    audio.ensureAudioReady();
                    recorder.playTake(take, offset);
                  }}
                  onStopPlayback={recorder.stopPlayback}
                  onPlayDemo={() => {
                    audio.ensureAudioReady();
                    recorder.playDemoEtude();
                  }}
                  onSelectTake={recorder.setSelectedTakeId}
                  onDeleteTake={recorder.deleteTake}
                  onRenameTake={recorder.renameTake}
                  onDownloadMidi={recorder.downloadTakeMidi}
                  onToggleWaitForNote={() =>
                    updateSettings({ waitForNote: !settings.waitForNote })
                  }
                />
              </div>
            </div>
          </>
        ) : (
          <SettingsView
            bleConnected={midi.bleConnected}
            bleDeviceName={midi.bleDeviceName}
            usbConnected={midi.usbConnected}
            midiInputs={midi.midiInputs}
            midiOutputs={midi.midiOutputs}
            selectedPorts={midi.selectedPorts}
            preferredPorts={midi.preferredPorts}
            ledState={midi.ledState}
            activePianoName={activePianoName}
            activePedalDeviceName={activePedalDeviceName}
            activeProfileDeviceName={activeProfileDeviceName}
            deviceProfiles={deviceProfiles.profiles}
            sampleStatus={audio.sampleStatus}
            sampleProgress={audio.sampleProgress}
            settings={settings}
            activeMidiOutName={activeMidiOutName}
            pedals={dualPedals.pedals}
            pedalValues={dualPedals.pedalValues}
            activePedalPreset={dualPedals.activePreset}
            learningPedalId={dualPedals.learningPedalId}
            isDetectingPedals={dualPedals.isDetectingPedals}
            detectedCandidates={dualPedals.detectedCandidates}
            currentDamperTau={currentDamperTau}
            logs={midi.logs}
            onBackToPlay={() => navigateTo('play')}
            onConnectBle={() => {
              audio.ensureAudioReady();
              void midi.connectBluetooth();
            }}
            onDisconnectBle={midi.disconnectBluetooth}
            onConnectUsb={() => {
              audio.ensureAudioReady();
              void midi.connectUsbMidi();
            }}
            onUpdatePortRouting={midi.updatePortRouting}
            onLoadDeviceProfile={handleLoadDeviceProfile}
            onDeleteDeviceProfile={handleDeleteDeviceProfile}
            onUpdateSettings={updateSettings}
            onSelectSoundPreset={handleSelectSoundPreset}
            onSelectMidiOutProgram={handleSelectMidiOutProgram}
            onApplyPedalPreset={dualPedals.applyPreset}
            onUpdatePedal={dualPedals.updatePedal}
            onAddPedal={dualPedals.addPedal}
            onRemovePedal={dualPedals.removePedal}
            onToggleLearn={(id) => {
              if (dualPedals.isDetectingPedals) {
                dualPedals.cancelPedalDetection();
              }
              dualPedals.setLearningPedalId((curr) => (curr === id ? null : id));
            }}
            onStartPedalDetection={dualPedals.startPedalDetection}
            onCancelPedalDetection={dualPedals.cancelPedalDetection}
            onApplyDetectedPedals={dualPedals.applyDetectedPedals}
            onVirtualPedalChange={handleVirtualPedalChange}
            onClearLogs={midi.clearLogs}
            onResetAllSettings={handleResetAllSettings}
          />
        )}

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-[#1a2030] pt-4 text-xs text-slate-500">
          <span>Concert MIDI Studio · Settings saved locally in browser</span>
          <span>Web Bluetooth MIDI · Web MIDI API · Device Audio &amp; MIDI Out</span>
        </footer>
      </main>

      <div
        role="status"
        aria-live="polite"
        className={`pointer-events-none fixed bottom-5 left-1/2 z-50 max-w-[92vw] -translate-x-1/2 rounded-lg border border-[#2c364d] bg-[#151b28] px-4 py-2.5 text-xs font-medium text-slate-100 shadow-lg transition-all duration-200 ${
          toast ? 'translate-y-0 opacity-100' : 'translate-y-3 opacity-0'
        }`}
      >
        {toast}
      </div>
    </div>
  );
}
