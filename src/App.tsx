import { LATENCY_TAP_EVENT, type LatencyDevice, type LatencyTap } from './utils/latencyCalibration';
import { STAND_MIDI_NOTE, type StandMidiNote } from './utils/standFollow';
import { STAND_MIDI_CONTROL, type StandMidiControl } from './utils/standPageTurns';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from 'react';
import { DeletionRecovery } from './components/DeletionRecovery';
import { MIDIStatusHeader } from './components/MIDIStatusHeader';
import { PlayView } from './components/PlayView';
import { StudioNotifications, useStudioNotifications } from './components/StudioNotifications';
import { useAudioEngine } from './hooks/useAudioEngine';

const TrainingView = lazy(() =>
  import('./components/TrainingView').then((m) => ({ default: m.TrainingView }))
);
const SettingsView = lazy(() =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView }))
);
import { normalizeDeviceProfileId, useDeviceProfiles } from './hooks/useDeviceProfiles';
import { useStudioDeviceProfile } from './hooks/useStudioDeviceProfile';
import {
  doesPedalMatchIncoming,
  isIncomingSourceAllowed,
  resolveConfiguredPedalValue,
  resolvePedalValue,
  useDualPedals,
} from './hooks/useDualPedals';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { useDeletionQueue } from './hooks/useDeletionQueue';
import type { RecordedMidiEvent } from './types/midi';
import type { MidiInputPacket } from './platform/midiProvider';
import { isIosShell } from './platform/capacitorEnvironment';
import { MidiVoiceOwners } from './services/midiVoiceOwners';
import { StorageWarning } from './components/StorageWarning';
import type { StandStroke } from './types/standInk';
import { useStoredCollection } from './hooks/useStoredCollection';
import { useRecorder } from './hooks/useRecorder';
import { useGoogleSync } from './hooks/useGoogleSync';
import { googleSync } from './services/googleSync/controller';
import { preferenceKeys, sharedPreferences } from './services/googleSync/model';
import { useTrainingSession } from './hooks/useTrainingSession';
import { useVisualKeyboard } from './hooks/useVisualKeyboard';
import { useWebMidi } from './hooks/useWebMidi';
import {
  hasCustomPedalRouting,
  isSameMidiDeviceName,
  migrateLegacySamePianoThruMode,
  shouldSendMidiThru,
  shouldUseSamePianoHandoff,
} from './services/midiManager';
import type {
  KeyboardVisualState,
  KeyboardZoomMode,
  LivePlayMode,
  MidiSource,
  PedalConfig,
  PedalFunction,
  PedalId,
  PedalInputSource,
  PedalSourceMode,
  SettingsTab,
  SoundPresetId,
  StudioSettings,
  StudioView,
  ThemeMode,
  ThemePreference,
} from './types/midi';
import {
  applyVelocityCurve,
  describeMidiMessage,
  getDeviceSoundPreset,
  getMidiSoundName,
} from './utils/midiProtocol';

const STORAGE_SETTINGS_KEY = 'concert_midi_studio_settings_v1';
const STORAGE_COLOR_SCHEME_KEY = 'color-scheme';

function readStoredThemePreference(): ThemePreference {
  if (typeof window === 'undefined') return 'system';
  try {
    const stored = localStorage.getItem(STORAGE_COLOR_SCHEME_KEY);
    if (stored === 'light' || stored === 'dark') {
      return stored;
    }
  } catch {
    // Ignore storage errors
  }
  return 'system';
}

function readSystemTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'dark';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function getDefaultKeyboardZoom(): KeyboardZoomMode {
  if (typeof window !== 'undefined' && window.innerWidth < 768) {
    return 'touch';
  }
  return 'full';
}

const DEFAULT_SETTINGS: StudioSettings = {
  liveMode: 'app-audio',
  soundPreset: 'yamaha-c5',
  theme: 'dark',
  keyboardZoom: getDefaultKeyboardZoom(),
  showWaterfall: true,
  volume: 0.86,
  reverb: 0.24,
  brightness: 0.72,
  halfDamperEnabled: true,
  halfDamperCurve: 1.0,
  pedalSourceMode: 'piano',
  velocityCurve: 'normal',
  transpose: 0,
  tuningHz: 440,
  hwSostenutoEmulation: true,
  mutePianoLocalControl: true,
  samePianoThruMode: 'auto',
  waitForNote: true,
  midiOutProgram: 0,
};

function hydrateStudioSettings(
  raw: Partial<StudioSettings> & { echoKeyboardToSamePiano?: unknown }
): StudioSettings {
  const { echoKeyboardToSamePiano, ...rest } = raw;
  return {
    ...DEFAULT_SETTINGS,
    ...rest,
    samePianoThruMode: migrateLegacySamePianoThruMode({
      samePianoThruMode: rest.samePianoThruMode,
      echoKeyboardToSamePiano,
    }),
  };
}

async function restoreCollection<T extends { id: string }>(
  store: ReturnType<typeof useStoredCollection<T>>,
  incoming: T[]
): Promise<boolean> {
  if (!store.hydrated) return false;
  const { missingBackupRecords } = await import('./utils/studioBackup');
  return await store.edit((previous) => [...previous, ...missingBackupRecords(previous, incoming)]) === 'committed';
}

function liveModeToPlaybackTarget(mode: LivePlayMode): 'piano' | 'device' | 'both' {
  if (mode === 'hw-thru') return 'piano';
  if (mode === 'hybrid') return 'both';
  return 'device';
}

function parseHashState(): { view: StudioView; tab: SettingsTab } {
  if (typeof window === 'undefined') {
    return { view: 'play', tab: 'general' };
  }
  const hash = window.location.hash;
  if (hash === '#train') return { view: 'train', tab: 'general' };
  if (hash === '#settings-sound') return { view: 'settings', tab: 'sound' };
  if (hash === '#settings-pedals') return { view: 'settings', tab: 'pedals' };
  if (hash === '#settings-connections') return { view: 'settings', tab: 'connections' };
  if (hash === '#settings-general' || hash === '#settings') return { view: 'settings', tab: 'general' };
  return { view: 'play', tab: 'general' };
}

export default function App() {
  const initialHash = parseHashState();
  const [activeView, setActiveView] = useState<StudioView>(initialHash.view);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>(initialHash.tab);

  const cloud = useGoogleSync();
  const cloudAccountId = cloud.account?.id;
  const [deviceSettings, setDeviceSettings] = useState<StudioSettings>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_SETTINGS_KEY);
      if (raw) {
        return hydrateStudioSettings(
          JSON.parse(raw) as Partial<StudioSettings> & { echoKeyboardToSamePiano?: unknown }
        );
      }
    } catch {
      // Ignore storage errors
    }
    return DEFAULT_SETTINGS;
  });

  const [deviceThemePreference, setDeviceThemePreference] = useState<ThemePreference>(readStoredThemePreference);
  const cloudThemePreference = cloud.preferences.themePreference;
  const themePreference = cloudThemePreference ?? deviceThemePreference;
  const settings = useMemo(() => {
    const { themePreference: _theme, ...shared } = cloud.preferences;
    return { ...deviceSettings, ...shared };
  }, [cloud.preferences, deviceSettings]);
  const [systemTheme, setSystemTheme] = useState<ThemeMode>(readSystemTheme);
  const resolvedTheme: ThemeMode = themePreference === 'system' ? systemTheme : themePreference;

  const notifications = useStudioNotifications();
  const showToast = notifications.notify;
  const settingsRef = useRef(settings);
  const setSettings = useCallback((action: SetStateAction<StudioSettings>) => {
    const previous = settingsRef.current;
    const next = typeof action === 'function' ? action(previous) : action;
    settingsRef.current = next;
    if (!cloudAccountId) {
      setDeviceSettings(next);
      return;
    }
    const changed = Object.fromEntries(preferenceKeys.filter(key => next[key] !== previous[key])
      .map(key => [key, next[key]]));
    googleSync.patchPreferences(cloudAccountId, changed);
    setDeviceSettings(device => {
      const deviceOnly = { ...next, ...sharedPreferences(device, 'system') };
      const { themePreference: _theme, ...updated } = deviceOnly;
      return updated;
    });
  }, [cloudAccountId]);
  const auditionTimersRef = useRef<number[]>([]);

  const clearAuditionTimers = useCallback(() => {
    for (const timer of auditionTimersRef.current) {
      window.clearTimeout(timer);
    }
    auditionTimersRef.current = [];
  }, []);

  useEffect(() => clearAuditionTimers, [clearAuditionTimers]);

  // Listen to OS color-scheme changes (never delete a stored manual override)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = (e: MediaQueryListEvent) => {
      setSystemTheme(e.matches ? 'dark' : 'light');
    };
    mql.addEventListener('change', handleChange);
    return () => mql.removeEventListener('change', handleChange);
  }, []);

  // Keep manual color-scheme override synced across tabs
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_COLOR_SCHEME_KEY || e.key === null) {
        setDeviceThemePreference(readStoredThemePreference());
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  // Persist studio settings locally
  useEffect(() => {
    settingsRef.current = settings;
    try {
      localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(deviceSettings));
    } catch {
      // Ignore storage errors
    }
  }, [settings, deviceSettings]);

  // Sync color-scheme meta, localStorage override, <html> .dark class, and browser theme-color bar
  useEffect(() => {
    try {
      if (deviceThemePreference === 'system') {
        localStorage.removeItem(STORAGE_COLOR_SCHEME_KEY);
      } else {
        localStorage.setItem(STORAGE_COLOR_SCHEME_KEY, deviceThemePreference);
      }
    } catch {
      // Ignore storage errors
    }
    const metaScheme = document.querySelector('meta[name="color-scheme"]');
    if (metaScheme) {
      metaScheme.setAttribute(
        'content',
        themePreference === 'system' ? 'light dark' : themePreference
      );
    }
    const isDark = resolvedTheme === 'dark';
    document.documentElement.classList.toggle('dark', isDark);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', isDark ? '#0a0c10' : '#f5f7fb');
    }
  }, [deviceThemePreference, themePreference, resolvedTheme]);

  // Keep view & Settings sub-tab synced with URL hash for GitHub Pages & browser back/forward
  useEffect(() => {
    const onHashChange = () => {
      const next = parseHashState();
      if (activeViewRef.current === 'train' && next.view !== 'train') stopTrainingOnNavRef.current();
      activeViewRef.current = next.view;
      setActiveView(next.view);
      if (next.view === 'settings') {
        setSettingsTab(next.tab);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    window.addEventListener('popstate', onHashChange);
    return () => {
      window.removeEventListener('hashchange', onHashChange);
      window.removeEventListener('popstate', onHashChange);
    };
  }, []);

  const activeViewRef = useRef<StudioView>(activeView);
  useEffect(() => {
    activeViewRef.current = activeView;
  }, [activeView]);

  const stopTrainingOnNavRef = useRef<() => void>(() => {});

  const navigateTo = useCallback((view: StudioView, tab?: SettingsTab) => {
    if (activeViewRef.current === 'train' && view !== 'train') {
      stopTrainingOnNavRef.current();
    }
    setActiveView(view);
    const nextTab = tab ?? settingsTab;
    if (tab) {
      setSettingsTab(tab);
    }
    if (typeof window !== 'undefined') {
      const targetHash =
        view === 'settings' ? `#settings-${nextTab}` : view === 'train' ? '#train' : '#play';
      if (window.location.hash !== targetHash) {
        window.history.pushState(null, '', targetHash);
      }
      const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      window.scrollTo({ top: 0, behavior: smooth ? 'smooth' : 'instant' });
    }
  }, [settingsTab]);

  const handleChangeSettingsTab = useCallback((tab: SettingsTab) => {
    setSettingsTab(tab);
    if (typeof window !== 'undefined') {
      const targetHash = `#settings-${tab}`;
      if (window.location.hash !== targetHash) {
        window.history.pushState(null, '', targetHash);
      }
    }
  }, []);

  const updateSettings = useCallback((partial: Partial<StudioSettings>) => {
    setSettings((prev) => ({ ...prev, ...partial }));
  }, [setSettings]);

  // 1. Dedicated Web Audio Engine Hook (always mounted so view switching never cuts sound)
  const audio = useAudioEngine(settings);

  // 1b. Zero-audio visual tracker so Piano Roll & keyboard stay live in MIDI Out Thru & Piano Out modes
  const visualKb = useVisualKeyboard(settings.halfDamperEnabled);
  const recordingVisual = useVisualKeyboard(settings.halfDamperEnabled);

  // 2. Dynamic 1–3 Pedal State, Auto-Detection & Presets Hook
  const dualPedals = useDualPedals(showToast);

  // 3. Per-Device Saved Profiles Hook
  const annotationStorage = useStoredCollection<StandStroke>('stand_annotations_v1', 'concert_midi_studio_stand_annotations_v1');
  const editAnnotations = annotationStorage.edit;
  const deletionQueue = useDeletionQueue(showToast, cloudAccountId);
  const deviceProfiles = useDeviceProfiles(deletionQueue.entries, showToast);

  // Forward-declared ref so Web MIDI hook can dispatch into the unified note/pedal handlers
  const handleIncomingMidiRef = useRef<
    (source: MidiSource, data: Uint8Array, fromExternalPedalPort: boolean, packet: MidiInputPacket) => void
  >(() => {});

  const interruptMidiRef = useRef<() => void>(() => {});

  // 4. Dedicated Web MIDI & Web Bluetooth BLE MIDI Hook
  const midi = useWebMidi({
    hwSostenutoEmulation: settings.hwSostenutoEmulation,
    savedMidiOutProgram: settings.midiOutProgram,
    onNotify: showToast,
    onIncomingMidi: (source, data, fromExternalPedalPort, packet) =>
      handleIncomingMidiRef.current(source, data, fromExternalPedalPort, packet),
    onPlaybackInterrupted: () => {
      document.dispatchEvent(new Event('studio-midi-disconnected'));
      interruptMidiRef.current();
    },
  });

  // Derive real connected piano (keyboard + built-in pedal) & separate external pedal interface names
  const usbKeyboardPort = midi.midiInputs.find(port => port.id === midi.selectedPorts.keyboardInputId);
  const usbKeyboardName = usbKeyboardPort?.name ?? null;
  const usbPedalName =
    midi.midiInputs.find((i) => i.id === midi.selectedPorts.pedalInputId)?.name ?? null;
  const activePianoName =
    (midi.bleConnected ? midi.bleDeviceName ?? 'Bluetooth MIDI' : null) ?? usbKeyboardName;
  const externalPedalDeviceName = usbPedalName;
  const activeProfileDeviceName = activePianoName ?? externalPedalDeviceName;
  const calibrationPort = midi.bleConnected
    ? { name: midi.bleDeviceName ?? 'Bluetooth MIDI', transport: 'bluetooth' as const, portId: null }
    : usbKeyboardPort
      ? { name: usbKeyboardPort.name, transport: usbKeyboardPort.transport ?? 'usb', portId: usbKeyboardPort.id }
      : null;
  const timingDevice: LatencyDevice | null = calibrationPort ? {
    ...calibrationPort,
    offset: deviceProfiles.localProfiles.find(profile => profile.id === normalizeDeviceProfileId(calibrationPort.name))
      ?.timingOffsets?.[calibrationPort.transport],
  } : null;
  const usbTimingOffset = usbKeyboardPort ? deviceProfiles.localProfiles.find(profile =>
    profile.id === normalizeDeviceProfileId(usbKeyboardPort.name))?.timingOffsets?.[usbKeyboardPort.transport ?? 'usb'] : undefined;


  const { loadProfile: handleLoadDeviceProfile, preserveProfilesOnReset } = useStudioDeviceProfile({
    pianoName: activePianoName,
    pedalDeviceName: externalPedalDeviceName,
    settings,
    settingsRef,
    hydrate: hydrateStudioSettings,
    setSettings,
    updateSettings,
    profileStore: deviceProfiles,
    pedalStore: dualPedals,
    notify: showToast,
  });

  // Forward-declared ref for recorder event capture & training grader
  const recordEventRef = useRef<(status: number, d1: number, d2: number, timestamp?: number) => void>(() => {});
  const trainingNoteHandlerRef = useRef<(midi: number, timestamp?: number, timingOffset?: number) => void>(() => {});
  const activeHardwareNoteMapRef = useRef<Map<string, number>>(new Map());
  const activeTrainingDeviceNotesRef = useRef<Set<number>>(new Set());
  const activeTrainingMidiOutNotesRef = useRef<Set<number>>(new Set());
  const activeTrainingVisualNotesRef = useRef<Set<number>>(new Set());
  const trainingNoteTimersRef = useRef(new Map<number, {
    id: number;
    deadline: () => number;
    off: () => void;
  }>());
  const recentlySentMidiOutAtRef = useRef<Map<number, number>>(new Map());
  const sentThruNotesRef = useRef<Set<number>>(new Set());
  const externalPedalDeviceNameRef = useRef<string | null>(externalPedalDeviceName);
  useEffect(() => {
    externalPedalDeviceNameRef.current = externalPedalDeviceName;
  }, [externalPedalDeviceName]);

  const activeMidiOutName =
    midi.midiOutputs.find((o) => o.id === midi.selectedPorts.outputId)?.name ??
    (midi.bleConnected ? midi.bleDeviceName ?? 'Bluetooth MIDI' : null);
  const activeMidiOutNameRef = useRef<string | null>(activeMidiOutName);
  useEffect(() => {
    activeMidiOutNameRef.current = activeMidiOutName;
  }, [activeMidiOutName]);

  const isSameOutputAsPiano = Boolean(
    activePianoName &&
      activeMidiOutName &&
      ((midi.bleConnected && !midi.selectedPorts.outputId) ||
        isSameMidiDeviceName(activePianoName, activeMidiOutName))
  );
  const isSameOutputAsPianoRef = useRef(isSameOutputAsPiano);
  useEffect(() => {
    isSameOutputAsPianoRef.current = isSameOutputAsPiano;
  }, [isSameOutputAsPiano]);

  // Keep Training playback output synced with live play mode (Device Audio -> Device, MIDI Out Thru -> Piano Out, Hybrid -> Both)
  const [trainingPlaybackTarget, setTrainingPlaybackTarget] = useState<'piano' | 'device' | 'both'>(() =>
    liveModeToPlaybackTarget(settings.liveMode)
  );
  const trainingPlaybackTargetRef = useRef(trainingPlaybackTarget);
  useEffect(() => {
    trainingPlaybackTargetRef.current = trainingPlaybackTarget;
  }, [trainingPlaybackTarget]);

  const { flushHandoff, sendThruNote, setLocalControl } = midi;
  const { allNotesOff: audioAllNotesOff } = audio;
  const { allNotesOff: visualAllNotesOff } = visualKb;

  useEffect(() => {
    setTrainingPlaybackTarget(liveModeToPlaybackTarget(settings.liveMode));
    visualAllNotesOff();
    if (settings.liveMode === 'hw-thru') {
      audioAllNotesOff();
    }
    if (settings.liveMode === 'app-audio') {
      midi.releaseVoices('live');
      midi.releaseVoices('recording');
      sentThruNotesRef.current.clear();
    }
  }, [audioAllNotesOff, midi.releaseVoices, settings.liveMode, visualAllNotesOff]);

  useEffect(() => {
    if (
      settings.liveMode === 'app-audio' ||
      settings.samePianoThruMode !== 'handoff' ||
      settings.transpose !== 0
    ) {
      flushHandoff();
    }
  }, [flushHandoff, settings.liveMode, settings.samePianoThruMode, settings.transpose]);

  // Mute connected piano's built-in speakers via MIDI CC 122 (Local Control Off) in Device Audio mode,
  // and restore Local Control On automatically when switching modes or disconnecting.
  useEffect(() => {
    if (!activeMidiOutName) return;
    const shouldMutePiano =
      settings.liveMode === 'app-audio' && settings.mutePianoLocalControl;
    setLocalControl(!shouldMutePiano);
  }, [activeMidiOutName, setLocalControl, settings.liveMode, settings.mutePianoLocalControl]);

  const stopTrainingScheduledNotes = useCallback(() => {
    for (const timer of trainingNoteTimersRef.current.values()) {
      window.clearTimeout(timer.id);
    }
    trainingNoteTimersRef.current.clear();
    for (const note of activeTrainingDeviceNotesRef.current) {
      audio.noteOff(note);
    }
    activeTrainingDeviceNotesRef.current.clear();
    for (const note of activeTrainingVisualNotesRef.current) {
      visualKb.noteOff(note);
    }
    activeTrainingVisualNotesRef.current.clear();
    for (const note of activeTrainingMidiOutNotesRef.current) {
      if (activeMidiOutNameRef.current) {
        midi.sendThruNote(note, 0, 'training');
      }
    }
    activeTrainingMidiOutNotesRef.current.clear();
  }, [audio, midi, visualKb]);

  useEffect(() => {
    return () => {
      for (const timer of trainingNoteTimersRef.current.values()) {
        window.clearTimeout(timer.id);
      }
      trainingNoteTimersRef.current.clear();
    };
  }, []);

  const handlePlayAccompanimentNote = useCallback(
    (note: number, velocity: number, durationMs: number, releaseAt?: () => number) => {
      const clamped = Math.max(21, Math.min(108, note));
      const hasMidiOut = Boolean(activeMidiOutNameRef.current);
      const target = hasMidiOut ? trainingPlaybackTargetRef.current : 'device';
      const sendToPiano = hasMidiOut && (target === 'piano' || target === 'both');
      const playOnDevice = !hasMidiOut || target === 'device' || target === 'both';

      const prevTimer = trainingNoteTimersRef.current.get(clamped);
      if (prevTimer !== undefined) {
        window.clearTimeout(prevTimer.id);
        if (activeTrainingDeviceNotesRef.current.delete(clamped)) audio.noteOff(clamped);
        if (activeTrainingVisualNotesRef.current.delete(clamped)) visualKb.noteOff(clamped);
        if (activeTrainingMidiOutNotesRef.current.delete(clamped)) midi.sendThruNote(clamped, 0, 'training');
      }

      if (playOnDevice) {
        activeTrainingDeviceNotesRef.current.add(clamped);
        audio.ensureAudioReady();
        audio.noteOn(clamped, velocity);
      }
      if (sendToPiano) {
        activeTrainingMidiOutNotesRef.current.add(clamped);
        recentlySentMidiOutAtRef.current.set(clamped, performance.now());
        midi.sendThruNote(clamped, velocity, 'training');
        if (!playOnDevice) {
          activeTrainingVisualNotesRef.current.add(clamped);
          visualKb.noteOn(clamped);
        }
      }

      const earliest = performance.now() + Math.max(120, durationMs);
      const deadline = () => Math.max(earliest, releaseAt?.() ?? earliest);
      const off = () => {
        trainingNoteTimersRef.current.delete(clamped);
        if (activeTrainingDeviceNotesRef.current.delete(clamped)) audio.noteOff(clamped);
        if (activeTrainingVisualNotesRef.current.delete(clamped)) visualKb.noteOff(clamped);
        if (activeTrainingMidiOutNotesRef.current.delete(clamped)) midi.sendThruNote(clamped, 0, 'training');
      };
      const id = window.setTimeout(off, Math.max(0, deadline() - performance.now()));
      trainingNoteTimersRef.current.set(clamped, { id, deadline, off });
    },
    [audio, midi, visualKb]
  );

  const retimeAccompaniment = useCallback(() => {
    const now = performance.now();
    for (const timer of trainingNoteTimersRef.current.values()) {
      window.clearTimeout(timer.id);
      const delay = timer.deadline() - now;
      if (delay <= 0) timer.off();
      else timer.id = window.setTimeout(timer.off, delay);
    }
  }, []);

  // 5b. Dedicated Piano Training & Error Tracking Hook
  const training = useTrainingSession({
    deletions: deletionQueue,
    inputTimingGraceMs: Math.max(0, timingDevice?.offset ?? 0, usbTimingOffset ?? 0),
    onPlayAccompanimentNote: handlePlayAccompanimentNote,
    onRetimingAccompaniment: retimeAccompaniment,
    onPlayMetronomeClick: audio.playMetronomeClick,
    onStopScheduledNotes: stopTrainingScheduledNotes,
    onNotify: showToast,
  });

  useEffect(() => {
    trainingNoteHandlerRef.current = training.handlePlayedNote;
    stopTrainingOnNavRef.current = () => {
      training.stopListenPlayback();
      training.interruptPractice();
    };
  }, [training.handlePlayedNote, training.stopListenPlayback, training.stopPractice]);

  const {
    ensureAudioReady,
    noteOn: audioNoteOn,
    noteOff: audioNoteOff,
    setDamper: audioSetDamper,
    setSostenuto: audioSetSostenuto,
    setSoft: audioSetSoft,
  } = audio;
  const {
    noteOn: visualNoteOn,
    noteOff: visualNoteOff,
    setDamper: visualSetDamper,
    setSostenuto: visualSetSostenuto,
  } = visualKb;
  const { sendHandoffNote, sendThruDamper, sendThruSoft, sendThruSostenuto } = midi;
  const { pedalsRef, setPedalValues, syncGaugeByFunction } = dualPedals;
  const livePedalMeters = useRef(new Map<PedalFunction, number>());
  const recordingPedalMeters = useRef(new Set<PedalFunction>());

  const localVoices = useMemo(() => new MidiVoiceOwners(([status, number, value]) => {
    const playLocal = settingsRef.current.liveMode !== 'hw-thru';
    if (status === 0x90) {
      if (playLocal) audioNoteOn(number, value);
      else visualNoteOn(number);
    } else if (status === 0x80) {
      audioNoteOff(number);
      visualNoteOff(number);
    } else if (number === 64) {
      if (playLocal) audioSetDamper(value);
      else visualSetDamper(value);
    } else if (number === 66) {
      if (playLocal) audioSetSostenuto(value);
      else visualSetSostenuto(value);
    } else if (number === 67) {
      if (playLocal) audioSetSoft(value);
    }
  }), [audioNoteOff, audioNoteOn, audioSetDamper, audioSetSoft, audioSetSostenuto,
    visualNoteOff, visualNoteOn, visualSetDamper, visualSetSostenuto]);

  const dispatchNote = useCallback(
    (note: number, velocity: number, skipRecord = false, fromHardwarePiano = false, timestamp?: number, timingOffset = 0) => {
      const clampedNote = Math.max(21, Math.min(108, note));
      const mode = settingsRef.current.liveMode;
      const useHandoff = shouldUseSamePianoHandoff({
        liveMode: mode,
        fromHardwarePiano,
        isSameOutputAsPiano: isSameOutputAsPianoRef.current,
        samePianoThruMode: settingsRef.current.samePianoThruMode,
        transpose: settingsRef.current.transpose,
      });
      const sendThru = shouldSendMidiThru({
        liveMode: mode,
        fromHardwarePiano,
        isSameOutputAsPiano: isSameOutputAsPianoRef.current,
        samePianoThruMode: settingsRef.current.samePianoThruMode,
        hasExternalPedalPort:
          Boolean(externalPedalDeviceNameRef.current) &&
          settingsRef.current.pedalSourceMode !== 'piano',
        hasCustomPedalRouting: hasCustomPedalRouting(pedalsRef.current),
        transpose: settingsRef.current.transpose,
        velocityCurve: settingsRef.current.velocityCurve,
        midiOutProgram: settingsRef.current.midiOutProgram,
      });

      if (velocity > 0) {
        localVoices.apply('live', [0x90, clampedNote, velocity]);
        if (useHandoff) {
          recentlySentMidiOutAtRef.current.set(clampedNote, performance.now());
          sendHandoffNote(clampedNote, velocity);
        } else if (sendThru) {
          sentThruNotesRef.current.add(clampedNote);
          recentlySentMidiOutAtRef.current.set(clampedNote, performance.now());
          sendThruNote(clampedNote, velocity);
        }
        if (!skipRecord) {
          recordEventRef.current(0x90, clampedNote, velocity, timestamp);
          if (activeViewRef.current === 'train') {
            trainingNoteHandlerRef.current(clampedNote, timestamp, timingOffset);
          }
        }
      } else {
        localVoices.apply('live', [0x80, clampedNote, 0]);
        if (useHandoff) {
          sendHandoffNote(clampedNote, 0);
          if (sentThruNotesRef.current.delete(clampedNote)) {
            sendThruNote(clampedNote, 0);
          }
        } else {
          if (sendThru || sentThruNotesRef.current.has(clampedNote)) {
            sentThruNotesRef.current.delete(clampedNote);
            sendThruNote(clampedNote, 0);
          }
          sendHandoffNote(clampedNote, 0);
        }
        if (!skipRecord) recordEventRef.current(0x80, clampedNote, 0, timestamp);
      }
    },
    [
      localVoices,
      pedalsRef,
      sendHandoffNote,
      sendThruNote,
    ]
  );

  const dispatchPedalFunction = useCallback(
    (
      fn: PedalFunction,
      value: number,
      skipRecord = false,
      fromHardwarePiano = false,
      isTransformedPedal = false,
      timestamp?: number
    ) => {
      const v = Math.max(0, Math.min(127, Math.round(value)));
      const mode = settingsRef.current.liveMode;
      const sendThru = shouldSendMidiThru({
        liveMode: mode,
        fromHardwarePiano,
        isSameOutputAsPiano: isSameOutputAsPianoRef.current,
        samePianoThruMode: settingsRef.current.samePianoThruMode,
        hasExternalPedalPort:
          Boolean(externalPedalDeviceNameRef.current) &&
          settingsRef.current.pedalSourceMode !== 'piano',
        hasCustomPedalRouting: hasCustomPedalRouting(pedalsRef.current),
        transpose: settingsRef.current.transpose,
        velocityCurve: settingsRef.current.velocityCurve,
        midiOutProgram: settingsRef.current.midiOutProgram,
        isTransformedPedal,
      });

      if (fn === 'sustain') {
        const effVal = settingsRef.current.halfDamperEnabled ? v : v >= 64 ? 127 : 0;
        livePedalMeters.current.set('sustain', effVal);
        localVoices.apply('live', [0xb0, 64, effVal]);
        if (sendThru) sendThruDamper(effVal);
        if (!skipRecord) recordEventRef.current(0xb0, 64, effVal, timestamp);
      } else if (fn === 'sostenuto') {
        const isOn = v >= 64;
        const binVal = isOn ? 127 : 0;
        livePedalMeters.current.set('sostenuto', binVal);
        localVoices.apply('live', [0xb0, 66, binVal]);
        if (sendThru) sendThruSostenuto(isOn);
        if (!skipRecord) recordEventRef.current(0xb0, 66, binVal, timestamp);
      } else if (fn === 'soft') {
        livePedalMeters.current.set('soft', v);
        localVoices.apply('live', [0xb0, 67, v]);
        if (sendThru) sendThruSoft(v);
        if (!skipRecord) recordEventRef.current(0xb0, 67, v, timestamp);
      }
    },
    [
      localVoices,
      pedalsRef,
      sendThruDamper,
      sendThruSoft,
      sendThruSostenuto,
    ]
  );

  // 5. Dedicated MIDI Recorder & Playback Hook
  const releaseRecordingVoices = useCallback(() => {
    audio.cancelRecordingAudio();
    recordingVisual.allNotesOff();
    midi.releaseVoices('recording');
    for (const fn of recordingPedalMeters.current) {
      syncGaugeByFunction(fn, livePedalMeters.current.get(fn) ?? 0);
    }
    recordingPedalMeters.current.clear();
  }, [audio.cancelRecordingAudio, recordingVisual.allNotesOff, midi.releaseVoices, syncGaugeByFunction]);

  const playbackMessage = ({ status, data1, data2 }: RecordedMidiEvent): number[] | null => {
    const command = status & 0xf0;
    if (command === 0x90 || command === 0x80) {
      return [command, Math.max(21, Math.min(108, data1)), command === 0x80 ? 0 : data2];
    }
    if (command !== 0xb0 || (data1 !== 64 && data1 !== 66 && data1 !== 67)) return null;
    const binary = data1 === 66 || (data1 === 64 && !settingsRef.current.halfDamperEnabled);
    return [0xb0, data1, binary ? (data2 >= 64 ? 127 : 0) : data2];
  };

  const recorder = useRecorder({
    deletions: deletionQueue,
    waitForNote: settings.waitForNote,
    halfDamper: settings.halfDamperEnabled,
    scheduleEvent: (event, deadline) => {
      const message = playbackMessage(event);
      if (!message) return;
      if (settingsRef.current.liveMode !== 'hw-thru') audio.scheduleRecordingAudio(message, deadline);
      if (settingsRef.current.liveMode !== 'app-audio') midi.scheduleRecordingMidi(message, deadline);
    },
    presentEvent: (event) => {
      const message = playbackMessage(event);
      if (!message) return;
      const [status, pitch, value] = message;
      if (status === 0x90 && value > 0) {
        recordingVisual.noteOn(pitch);
        if (settingsRef.current.liveMode !== 'app-audio') recentlySentMidiOutAtRef.current.set(pitch, performance.now());
      } else if (status === 0x80 || status === 0x90) {
        recordingVisual.noteOff(pitch);
      } else {
        const fn = pitch === 64 ? 'sustain' : pitch === 66 ? 'sostenuto' : 'soft';
        if (fn === 'sustain') recordingVisual.setDamper(value);
        if (fn === 'sostenuto') recordingVisual.setSostenuto(value);
        recordingPedalMeters.current.add(fn);
        syncGaugeByFunction(fn, value);
      }
      if (settingsRef.current.liveMode !== 'app-audio') midi.presentRecordingMidi(message);
    },
    onStopAllSound: releaseRecordingVoices,
    onNotify: showToast,
    onLog: midi.appendLog,
  });

  const { expire: expireDeletions } = deletionQueue;
  const { discardTake } = recorder;
  const { discardPiece, discardRuns, discardAttachment } = training;
  const { discardProfile } = deviceProfiles;
  useEffect(() => {
    expireDeletions((entry, finish) => {
      switch (entry.kind) {
        case 'take':
          discardTake(entry.id, finish);
          break;
        case 'score': {
          const versions = entry.versionIds ?? [entry.id];
          discardPiece(entry.id, versions, () => {
            void editAnnotations(strokes => strokes.filter(stroke => !versions.includes(stroke.documentId)), finish);
          });
          break;
        }
        case 'attachment':
          discardAttachment(entry.entryId, entry.id, finish);
          break;
        case 'history':
          discardRuns(entry.runIds, finish);
          break;
        case 'profile':
          void discardProfile(entry.id, entry.updatedAt).then(removed => {
            if (removed) finish();
            else showToast('Unable to remove the device profile. Reopening the studio will retry.');
          });
          break;
      }
    }, (entry) => (entry.kind !== 'score' && entry.kind !== 'attachment') || training.pieceStorage.hydrated);
  }, [discardAttachment, discardPiece, discardProfile, discardRuns, discardTake, editAnnotations, expireDeletions, showToast, training.pieceStorage.hydrated]);

  useEffect(() => {
    recordEventRef.current = recorder.recordEventIfActive;
  }, [recorder.recordEventIfActive]);

  // Wire incoming hardware MIDI routing (Notes, Detect Wizard, MIDI Learn, Smart Pedal Auto-Detect, Program Sync, Thru)
  useEffect(() => {
    handleIncomingMidiRef.current = (source, data, fromExternalPedalPort, packet) => {
      const status = data[0];
      const cmd = status & 0xf0;
      const d1 = data[1] ?? 0;
      const d2 = data[2] ?? 0;
      const isFromPianoPort = !fromExternalPedalPort;

      if (cmd === 0x90 || cmd === 0x80) {
        const noteKey = `${packet.portId}:${status & 0x0f}:${d1}`;
        const isNoteOn = cmd === 0x90 && d2 > 0;
        if (isNoteOn) {
          const transposed = Math.max(21, Math.min(108, d1 + settingsRef.current.transpose));
          const shapedVel = applyVelocityCurve(d2, settingsRef.current.velocityCurve);
          // Ignore MIDI Out loopback echoes (e.g. hardware Thru or Auto-Accompaniment echoing back within 55ms)
          const sentAt = recentlySentMidiOutAtRef.current.get(transposed);
          if (sentAt !== undefined && performance.now() - sentAt < 55) {
            return;
          }
          const prevLatched = activeHardwareNoteMapRef.current.get(noteKey);
          if (prevLatched !== undefined && prevLatched !== transposed) {
            dispatchNote(prevLatched, 0, false, isFromPianoPort, packet.timestamp);
          }
          activeHardwareNoteMapRef.current.set(noteKey, transposed);
          if (activeViewRef.current === 'train' && isFromPianoPort) {
            document.dispatchEvent(new CustomEvent<StandMidiNote>(STAND_MIDI_NOTE, {
              detail: { key: noteKey, pitch: transposed, pressed: true, timestamp: packet.timestamp },
            }));
          }
          if (activeViewRef.current === 'settings' && isFromPianoPort) {
            document.dispatchEvent(new CustomEvent<LatencyTap>(LATENCY_TAP_EVENT, {
              detail: { portId: packet.portId, timestamp: packet.timestamp },
            }));
          }
          const timingOffset = !isFromPianoPort ? 0
            : packet.portId.startsWith('ble:') ? (timingDevice?.offset ?? 0)
            : packet.portId === usbKeyboardPort?.id ? (usbTimingOffset ?? 0) : 0;
          dispatchNote(transposed, shapedVel, false, isFromPianoPort, packet.timestamp, timingOffset);
          midi.appendLog(source, describeMidiMessage([status, transposed, shapedVel]));
        } else {
          const latched =
            activeHardwareNoteMapRef.current.get(noteKey) ??
            Math.max(21, Math.min(108, d1 + settingsRef.current.transpose));
          activeHardwareNoteMapRef.current.delete(noteKey);
          if (activeViewRef.current === 'train' && isFromPianoPort) {
            document.dispatchEvent(new CustomEvent<StandMidiNote>(STAND_MIDI_NOTE, {
              detail: { key: noteKey, pitch: latched, pressed: false, timestamp: packet.timestamp },
            }));
          }
          dispatchNote(latched, 0, false, isFromPianoPort, packet.timestamp);
          midi.appendLog(source, describeMidiMessage([status, latched, 0]));
        }
        return;
      }

      if (cmd === 0xc0) {
        const program = Math.max(0, Math.min(127, d1));
        updateSettings({ midiOutProgram: program });
        midi.appendLog(source, describeMidiMessage([status, program]));
        return;
      }

      if (cmd === 0xb0) {
        if (activeViewRef.current === 'train' && !document.dispatchEvent(new CustomEvent<StandMidiControl>(STAND_MIDI_CONTROL, {
          cancelable: true,
          detail: { portId: packet.portId, cc: d1, channel: status & 0x0f, value: d2 },
        }))) return;
        const incomingSource: PedalInputSource = fromExternalPedalPort ? 'external' : 'piano';
        const sourceMode = settingsRef.current.pedalSourceMode;
        const sourceAllowed = isIncomingSourceAllowed(incomingSource, sourceMode);

        // 1. Guided Auto-Detect captures raw CC telemetry only from allowed source(s)
        if (dualPedals.isDetectingRef.current) {
          if (sourceAllowed) {
            dualPedals.recordDetectionCc(d1, d2, incomingSource);
          }
          midi.appendLog(source, describeMidiMessage(data));
          return;
        }

        // 2. Single-pedal MIDI Learn (captures source too in Both mode, marks autoDetected)
        const learnId = dualPedals.learningRef.current;
        if (learnId !== null && d2 > 10) {
          if (!sourceAllowed) {
            return;
          }
          dualPedals.updatePedal(
            learnId,
            {
              cc: d1,
              autoDetected: true,
              ...(sourceMode === 'both' ? { source: incomingSource } : {}),
            },
            sourceMode
          );
          dualPedals.setLearningPedalId(null);
          const sourceSuffix =
            sourceMode === 'both'
              ? ` (${incomingSource === 'external' ? 'Adapter' : 'Piano'})`
              : '';
          showToast(`Pedal ${learnId} learned CC ${d1}${sourceSuffix}`);
          midi.appendLog('sys', `MIDI Learn: Pedal ${learnId} mapped to CC ${d1}${sourceSuffix}`);
          return;
        }

        // 3. Always-on smart pedal auto-expansion (up to 3 pedals)
        dualPedals.autoDetectIncomingCc(d1, d2, incomingSource, sourceMode);

        let matched = false;
        for (const p of dualPedals.pedalsRef.current) {
          if (doesPedalMatchIncoming(p, incomingSource, d1, sourceMode)) {
            matched = true;
            const val = resolveConfiguredPedalValue(p, d2, settingsRef.current.halfDamperEnabled);
            dualPedals.setRawPedalReadings((prev) => {
              const old = prev[p.id];
              if (old?.cc === d1 && old.source === incomingSource && old.value === d2) return prev;
              return { ...prev, [p.id]: { cc: d1, source: incomingSource, value: d2 } };
            });
            dualPedals.setPedalValues((prev) =>
              prev[p.id] === val ? prev : { ...prev, [p.id]: val }
            );
            const targetCc = p.fn === 'sustain' ? 64 : p.fn === 'sostenuto' ? 66 : 67;
            const isTransformedPedal =
              p.invert ||
              Boolean(p.calibration) ||
              p.cc !== targetCc ||
              (p.fn === 'sostenuto' && settingsRef.current.hwSostenutoEmulation);
            dispatchPedalFunction(p.fn, val, false, isFromPianoPort, isTransformedPedal, packet.timestamp);
          }
        }

        midi.appendLog(source, describeMidiMessage(data));

        const mode = settingsRef.current.liveMode;
        const isIgnoredStandardPedalCc =
          !sourceAllowed && (d1 === 64 || d1 === 66 || d1 === 67);
        const sendUnmatchedThru = shouldSendMidiThru({
          liveMode: mode,
          fromHardwarePiano: isFromPianoPort,
          isSameOutputAsPiano: isSameOutputAsPianoRef.current,
          samePianoThruMode: settingsRef.current.samePianoThruMode,
          hasExternalPedalPort:
            Boolean(externalPedalDeviceNameRef.current) &&
            settingsRef.current.pedalSourceMode !== 'piano',
          hasCustomPedalRouting: hasCustomPedalRouting(dualPedals.pedalsRef.current),
          transpose: settingsRef.current.transpose,
          velocityCurve: settingsRef.current.velocityCurve,
          midiOutProgram: settingsRef.current.midiOutProgram,
        });
        if (!matched && !isIgnoredStandardPedalCc && sendUnmatchedThru) {
          midi.sendRawOut([status, d1, d2], undefined, 'live');
        }
      }
    };
  }, [dispatchNote, dispatchPedalFunction, dualPedals, midi, showToast, timingDevice, updateSettings, usbKeyboardPort?.id, usbTimingOffset]);

  const handleVirtualPedalChange = useCallback(
    (id: PedalId, rawValue: number) => {
      ensureAudioReady();
      const pedal = pedalsRef.current.find((p) => p.id === id);
      if (!pedal || pedal.fn === 'off') return;
      const val = resolvePedalValue(
        pedal.fn,
        rawValue,
        false,
        settingsRef.current.halfDamperEnabled
      );
      setPedalValues((prev) => ({ ...prev, [id]: val }));
      dispatchPedalFunction(pedal.fn, val, false);
    },
    [dispatchPedalFunction, ensureAudioReady, pedalsRef, setPedalValues]
  );

  const handleVirtualNoteOn = useCallback(
    (note: number, velocity = 92) => {
      ensureAudioReady();
      dispatchNote(note, velocity, false);
    },
    [dispatchNote, ensureAudioReady]
  );

  const handleVirtualNoteOff = useCallback(
    (note: number) => {
      dispatchNote(note, 0, false);
    },
    [dispatchNote]
  );

  const silenceStudio = useCallback((preservePractice = false) => {
    clearAuditionTimers();
    document.dispatchEvent(new Event('studio-stop-reference'));
    activeHardwareNoteMapRef.current.clear();
    sentThruNotesRef.current.clear();
    localVoices.releaseAll();
    if (preservePractice) {
      training.pauseTransport();
      recorder.stopRecording();
    } else {
      training.interruptPractice();
      training.stopListenPlayback();
    }
    recorder.stopPlayback();
    recorder.resetRecordingPedals();
    livePedalMeters.current.clear();
    audio.allNotesOff();
    visualKb.allNotesOff();
    dualPedals.resetPedalValues();
    midi.sendHardwarePanic();
  }, [audio, clearAuditionTimers, dualPedals, localVoices, midi, recorder, training, visualKb]);

  useEffect(() => {
    interruptMidiRef.current = () => silenceStudio(isIosShell());
  }, [silenceStudio]);

  const handlePanic = useCallback(() => {
    silenceStudio();
    showToast('All notes silenced & pedals reset');
  }, [showToast, silenceStudio]);

  const handleAuditionSingleNote = useCallback(
    (note: number) => {
      audio.ensureAudioReady();
      audio.noteOn(note, 84);
      const offTimer = window.setTimeout(() => {
        audio.noteOff(note);
      }, 480);
      auditionTimersRef.current.push(offTimer);
    },
    [audio]
  );

  const handleEnableDeviceAudio = useCallback(() => {
    audio.ensureAudioReady();
    if (settingsRef.current.volume < 0.05) {
      updateSettings({ volume: 0.85 });
    }
    handleAuditionSingleNote(60);
    showToast('Device Audio enabled');
  }, [audio, handleAuditionSingleNote, showToast, updateSettings]);

  const handleChangeTrainingPlaybackTarget = useCallback(
    (target: 'piano' | 'device' | 'both') => {
      setTrainingPlaybackTarget(target);
      const nextLiveMode =
        target === 'device' ? 'app-audio' : target === 'piano' ? 'hw-thru' : 'hybrid';
      if (target !== 'piano') {
        audio.ensureAudioReady();
      }
      if (settingsRef.current.liveMode !== nextLiveMode) {
        updateSettings({ liveMode: nextLiveMode });
      }
    },
    [audio, updateSettings]
  );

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

  // Audition Device Audio preset directly inside Sound Settings
  const handleAuditionDeviceAudio = useCallback(() => {
    clearAuditionTimers();
    audio.ensureAudioReady();
    if (settingsRef.current.volume < 0.05) {
      updateSettings({ volume: 0.85 });
    }

    const notes = [60, 64, 67, 71];
    const velocities = [80, 76, 82, 86];
    const presetInfo = getDeviceSoundPreset(settingsRef.current.soundPreset);

    audio.setDamper(96);
    notes.forEach((note, index) => {
      const onTimer = window.setTimeout(() => {
        audio.noteOn(note, velocities[index]);
      }, index * 85);
      auditionTimersRef.current.push(onTimer);

      const offTimer = window.setTimeout(() => {
        audio.noteOff(note);
      }, 1150 + index * 30);
      auditionTimersRef.current.push(offTimer);
    });

    const damperOffTimer = window.setTimeout(() => {
      audio.setDamper(0);
    }, 1500);
    auditionTimersRef.current.push(damperOffTimer);

    showToast(`Auditioning ${presetInfo.name}`);
  }, [audio, clearAuditionTimers, showToast, updateSettings]);

  // Audition MIDI Out instrument directly inside Sound Settings
  const handleAuditionMidiOut = useCallback(() => {
    if (!activeMidiOutName) {
      showToast('Connect a MIDI device in Connections and check the MIDI output in Sound');
      return;
    }

    clearAuditionTimers();
    const program = settingsRef.current.midiOutProgram;
    const soundName = getMidiSoundName(program);

    midi.sendRawOut([0xc0, program], describeMidiMessage([0xc0, program]));
    midi.sendRawOut([0xb0, 64, 96]);

    const notes = [60, 64, 67, 71];
    const velocities = [80, 76, 82, 86];

    notes.forEach((note, index) => {
      const onTimer = window.setTimeout(() => {
        midi.sendThruNote(note, velocities[index]);
      }, 30 + index * 85);
      auditionTimersRef.current.push(onTimer);

      const offTimer = window.setTimeout(() => {
        midi.sendThruNote(note, 0);
      }, 1150 + index * 30);
      auditionTimersRef.current.push(offTimer);
    });

    const damperOffTimer = window.setTimeout(() => {
      midi.sendRawOut([0xb0, 64, 0]);
    }, 1500);
    auditionTimersRef.current.push(damperOffTimer);

    showToast(`Auditioning MIDI Out: ${soundName}`);
  }, [activeMidiOutName, clearAuditionTimers, midi, showToast]);

  const testNoteTimer = useRef<number | undefined>(undefined);
  const releaseMidiTest = midi.releaseVoices;
  const stopTestNote = useCallback(() => {
    window.clearTimeout(testNoteTimer.current);
    testNoteTimer.current = undefined;
    localVoices.release('test');
    releaseMidiTest('test');
  }, [localVoices, releaseMidiTest]);

  useEffect(() => stopTestNote, [stopTestNote]);

  const handleTestNote = useCallback((destination: 'device' | 'wired' | 'bluetooth') => {
    stopTestNote();
    if (destination === 'device') {
      audio.ensureAudioReady();
      if (settingsRef.current.volume < 0.05) updateSettings({ volume: 0.85 });
      localVoices.apply('test', [0x90, 60, 88]);
    } else if (!midi.testOutput(destination)) {
      return false;
    }
    testNoteTimer.current = window.setTimeout(stopTestNote, 320);
    return true;
  }, [audio, localVoices, midi.testOutput, stopTestNote, updateSettings]);

  const handleChangePedalSourceMode = useCallback(
    (mode: PedalSourceMode) => {
      if (dualPedals.isDetectingPedals) {
        dualPedals.cancelPedalDetection();
      }
      dualPedals.setLearningPedalId(null);
      updateSettings({ pedalSourceMode: mode });
      dualPedals.syncPedalsForSourceMode(mode);
      if (mode !== 'piano' && !midi.usbConnected) {
        void midi.connectUsbMidi();
      }
    },
    [dualPedals, midi, updateSettings]
  );

  const handleUpdatePortRouting = useCallback(
    (
      partial: Partial<{ keyboardInputId: string; pedalInputId: string; outputId: string }>,
      options?: { syncSourceModeOnClear?: boolean }
    ) => {
      midi.updatePortRouting(partial);
      if (partial.pedalInputId) {
        if (settingsRef.current.pedalSourceMode === 'piano') {
          const nextMode: PedalSourceMode = activePianoName ? 'both' : 'external';
          updateSettings({ pedalSourceMode: nextMode });
          if (nextMode === 'both') {
            dualPedals.syncPedalsForSourceMode('both');
          }
        }
      } else if (
        partial.pedalInputId === '' &&
        options?.syncSourceModeOnClear &&
        settingsRef.current.pedalSourceMode !== 'piano'
      ) {
        updateSettings({ pedalSourceMode: 'piano' });
      }
    },
    [activePianoName, dualPedals, midi, updateSettings]
  );

  const handleUpdatePedal = useCallback(
    (id: PedalId, partial: Partial<PedalConfig>) => {
      dualPedals.updatePedal(id, partial, settingsRef.current.pedalSourceMode);
    },
    [dualPedals]
  );

  const handleDeleteDeviceProfile = useCallback(
    (profileId: string) => {
      const profile = deviceProfiles.getProfileById(profileId);
      if (profile) {
        deletionQueue.stage({ kind: 'profile', id: profileId, label: profile.deviceName, updatedAt: profile.updatedAt });
      }
    },
    [deletionQueue.stage, deviceProfiles.getProfileById]
  );

  const handleResetAllSettings = useCallback(() => {
    preserveProfilesOnReset();
    setSettings((prev) => ({
      ...DEFAULT_SETTINGS,
      theme: prev.theme,
      keyboardZoom: getDefaultKeyboardZoom(),
    }));
    dualPedals.resetPedalsToDefault();
    midi.resetPreferredPorts();
    showToast('Restored default studio settings');
  }, [dualPedals, midi, preserveProfilesOnReset, setSettings, showToast]);

  const handleSelectThemePreference = useCallback((pref: ThemePreference) => {
    if (cloudAccountId) googleSync.patchPreferences(cloudAccountId, { themePreference: pref });
    else setDeviceThemePreference(pref);
  }, [cloudAccountId]);

  const handleToggleKeyboardZoom = useCallback(() => {
    setSettings((prev) => ({
      ...prev,
      keyboardZoom: prev.keyboardZoom === 'touch' ? 'full' : 'touch',
    }));
  }, [setSettings]);

  // 6. Desktop QWERTY & Space/Shift/Alt Shortcuts Hook
  useKeyboardShortcuts({
    transpose: settings.transpose,
    onNoteOn: handleVirtualNoteOn,
    onNoteOff: handleVirtualNoteOff,
    onPedalChange: handleVirtualPedalChange,
  });

  const combinedKeyboardState = useMemo<KeyboardVisualState>(() => {
    const keyboards = [audio.keyboardState, visualKb.keyboardState, recordingVisual.keyboardState];
    return {
      activeNotes: new Set(keyboards.flatMap((state) => [...state.activeNotes])),
      sostenutoNotes: new Set(keyboards.flatMap((state) => [...state.sostenutoNotes])),
      sustainNotes: new Set(keyboards.flatMap((state) => [...state.sustainNotes])),
      voiceCount: keyboards.reduce((total, state) => total + state.voiceCount, 0),
    };
  }, [audio.keyboardState, visualKb.keyboardState, recordingVisual.keyboardState]);


  return (
    <div
      id="top"
      className="min-h-screen bg-[#f5f7fb] text-slate-900 transition-colors duration-150 dark:bg-[#0a0c10] dark:text-slate-100"
    >
      <MIDIStatusHeader
        activeView={activeView}
        onNavigate={(view) => navigateTo(view)}
        onPanic={handlePanic}
      />

      <main className="mx-auto flex max-w-[1220px] flex-col gap-4 px-3 py-4 pb-16 sm:gap-5 sm:px-6 sm:py-5">
        <DeletionRecovery {...deletionQueue} />
        <StorageWarning
          affected={[
            recorder.storage.error && 'recordings',
            training.pieceStorage.error && 'scores',
            training.historyStorage.error && 'practice history',
            annotationStorage.error && 'stand annotations',
          ].filter((label): label is string => Boolean(label))}
          retry={() => {
            if (recorder.storage.error) void recorder.storage.retry();
            if (training.pieceStorage.error) void training.pieceStorage.retry();
            if (training.historyStorage.error) void training.historyStorage.retry();
            if (annotationStorage.error) void annotationStorage.retry();
          }}
          takes={recorder.takes}
          scores={training.backupScores}
          library={training.libraryEntries}
          positions={[...training.getPracticePositions()]}
          history={training.historyStorage.items}
          annotations={annotationStorage.items}
        />
        {activeView === 'play' ? (
          <PlayView
            settings={settings}
            audioState={audio.audioState}
            sampleStatus={audio.sampleStatus}
            sampleProgress={audio.sampleProgress}
            connected={midi.usbConnected || midi.bleConnected}
            pianoName={activePianoName}
            pedalDeviceName={externalPedalDeviceName}
            outputName={activeMidiOutName}
            ledState={midi.ledState}
            onPanic={handlePanic}
            onOpenConnections={() => navigateTo('settings', 'connections')}
            onOpenSound={() => navigateTo('settings', 'sound')}
            onEnableAudio={handleEnableDeviceAudio}
            onUnlockAudio={audio.ensureAudioReady}
            onClickBeat={audio.playMetronomeClick}
            onSelectSound={handleSelectSoundPreset}
            onChangeMode={(liveMode) => {
              if (liveMode !== 'hw-thru') audio.ensureAudioReady();
              updateSettings({ liveMode });
            }}
            onUpdateSettings={updateSettings}
            onStartRecord={() => {
              audio.ensureAudioReady();
              recorder.startRecording();
            }}
            liveNotes={{ device: audio.keyboardState, midi: visualKb.keyboardState }}
            keyboard={{
              keyboardState: combinedKeyboardState,
              showWaterfall: settings.showWaterfall,
              keyboardZoom: settings.keyboardZoom,
              theme: resolvedTheme,
              onToggleWaterfall: () => updateSettings({ showWaterfall: !settings.showWaterfall }),
              onToggleKeyboardZoom: handleToggleKeyboardZoom,
              onNoteOn: handleVirtualNoteOn,
              onNoteOff: handleVirtualNoteOff,
            }}
            pedals={{
              pedals: dualPedals.pedals,
              pedalValues: dualPedals.pedalValues,
              halfDamperEnabled: settings.halfDamperEnabled,
              onVirtualPedalChange: handleVirtualPedalChange,
              onOpenPedalSettings: () => navigateTo('settings', 'pedals'),
            }}
            recorder={{
              takes: recorder.takes,
              saving: recorder.storage.saving,
              selectedTakeId: recorder.selectedTakeId,
              activePlaybackTake: recorder.activePlaybackTake,
              recState: recorder.recState,
              isPlaying: recorder.isPlaying,
              transportMs: recorder.transportMs,
              playbackDurationMs: recorder.playbackDurationMs,
              playbackRate: recorder.playbackRate,
              loop: recorder.loop,
              onChangePlaybackRate: recorder.changePlaybackRate,
              onChangeLoop: recorder.changeLoop,
              recordedEventCount: recorder.recordedEventCount,
              onStopRecord: recorder.stopRecording,
              onPlayTake: (take, offset) => {
                audio.ensureAudioReady();
                recorder.playTake(take, offset);
              },
              onSeekTake: (targetMs, fallbackTake) => {
                audio.ensureAudioReady();
                recorder.seekTo(targetMs, fallbackTake);
              },
              onStopPlayback: recorder.stopPlayback,
              onPlayDemo: () => {
                audio.ensureAudioReady();
                recorder.playDemoEtude();
              },
              onSelectTake: recorder.setSelectedTakeId,
              onDeleteTake: recorder.deleteTake,
              onRenameTake: recorder.renameTake,
              onDownloadMidi: recorder.downloadTakeMidi,
              onRenderWav: audio.renderRecordingWav,
              overdubTakeId: recorder.overdubTakeId,
              onStartOverdub: (take, offset) => {
                audio.ensureAudioReady();
                recorder.startOverdub(take, offset);
              },
              onCancelOverdub: recorder.cancelOverdub,
              onMuteTrack: recorder.muteTrack,
            }}
          />
        ) : activeView === 'train' ? (
          <Suspense
            fallback={
              <div className="flex min-h-[260px] items-center justify-center rounded-2xl border border-slate-200 bg-white text-xs font-medium text-slate-500 dark:border-[#232b3d] dark:bg-[#11151e] dark:text-slate-400">
                Loading Training Studio…
              </div>
            }
          >
            <TrainingView
              referenceAudio={{
                prepare: () => {
                  audio.ensureAudioReady();
                  recorder.stopPlayback();
                  if (training.isPracticing) training.stopPractice(true);
                  training.stopListenPlayback();
                },
                schedule: audio.scheduleReferenceAudio,
                release: audio.cancelReferenceAudio,
              }}
              configureGuidedPractice={training.applyGuidedPractice}
              restoreManualPractice={training.exitGuidedPractice}
              keyboardTranspose={settings.transpose}
              annotationStorage={annotationStorage}
              hasStandMidi={midi.bleConnected || midi.midiInputs.length > 0}
              hasStandKeyboard={Boolean(midi.bleConnected || midi.selectedPorts.keyboardInputId)}
              standMetronome={{
                bpm: Math.round(training.activePiece.bpm * training.practiceSettings.tempoScale),
                meter: training.activePiece.timeSignatureBeats,
                enableAudio: audio.ensureAudioReady,
                click: audio.playMetronomeClick,
              }}
              theme={resolvedTheme}
              keyboardZoom={settings.keyboardZoom}
              showWaterfall={settings.showWaterfall}
              keyboardState={combinedKeyboardState}
              activePianoName={activePianoName}
              activeMidiOutName={activeMidiOutName}
              audioState={audio.audioState}
              playbackTarget={trainingPlaybackTarget}
              pieces={training.pieces}
              userPieces={training.userPieces}
              library={{
                scores: training.libraryScores,
                entries: training.libraryEntries,
                ready: training.pieceStorage.hydrated,
                history: training.history,
                pendingFiles: new Set(deletionQueue.entries.filter(entry => entry.kind === 'attachment').map(entry => entry.id)),
                save: training.saveLibraryEntry,
                metadata: training.updateLibraryMetadata,
                delete: training.deletePiece,
                removeFile: training.stageAttachmentRemoval,
                saving: training.pieceStorage.saving,
                getResumeBeat: training.getResumeBeat,
                archive: training.archiveScore,
                open: (id, fromBeginning) => {
                  audio.ensureAudioReady();
                  training.openLibraryScore(id, fromBeginning);
                },
              }}
              activePiece={training.activePiece}
              practiceSettings={training.practiceSettings}
              isPracticing={training.isPracticing}
              isPlayingPiece={training.isPlayingPiece}
              countInBeat={training.countInBeat}
              playheadBeat={training.playheadBeat}
              activeMeasure={training.activeMeasure}
              activeStepNoteIds={training.activeStepNoteIds}
              noteStatuses={training.noteStatuses}
              liveErrors={training.liveErrors}
              liveStepFeedback={training.liveStepFeedback}
              lastRunReport={training.lastRunReport}
              pieceHistory={training.pieceHistory}
              practiceHistory={training.history}
              pianoGuideState={training.pianoGuideState}
              onEnableAudio={handleEnableDeviceAudio}
              onChangePlaybackTarget={handleChangeTrainingPlaybackTarget}
              onSelectPiece={training.selectPiece}
              onUpdatePracticeSettings={training.updatePracticeSettings}
              onUpdateNote={training.updateNoteInActivePiece}
              onDeleteNote={training.deleteNoteInActivePiece}
              onSetFingering={training.setNoteFingering}
              onUndoScoreEdit={training.undoActiveScoreEdit}
              onRestoreScore={training.restoreActiveScore}
              onUpdatePieceBpm={training.updateActivePieceBpm}
              onStartListenPlayback={(fromMeasure) => {
                audio.ensureAudioReady();
                training.startListenPlayback(fromMeasure);
              }}
              onStopListenPlayback={training.stopListenPlayback}
              onStartPractice={(fromMeasure) => {
                audio.ensureAudioReady();
                training.startPractice(fromMeasure);
              }}
              onStopPractice={training.stopPractice}
              navigation={{
                isPaused: training.isPaused,
                startMarkerBeat: training.startMarkerBeat,
                onTogglePause: training.togglePause,
                onRestartPractice: training.restartPractice,
                onFromBeginning: training.fromBeginning,
              }}
              onJumpToMeasure={training.jumpToMeasure}
              onLoopProblemMeasures={(startM, endM) => {
                audio.ensureAudioReady();
                training.loopProblemMeasures(startM, endM);
              }}
              onClearHistory={training.clearHistoryForActivePiece}
              onToggleWaterfall={() =>
                updateSettings({ showWaterfall: !settings.showWaterfall })
              }
              onToggleKeyboardZoom={handleToggleKeyboardZoom}
              onNoteOn={handleVirtualNoteOn}
              onNoteOff={handleVirtualNoteOff}
              onAuditionNote={handleAuditionSingleNote}
              onNotify={showToast}
            />
          </Suspense>
        ) : (
          <Suspense
            fallback={
              <div className="flex min-h-[260px] items-center justify-center rounded-2xl border border-slate-200 bg-white text-xs font-medium text-slate-500 dark:border-[#232b3d] dark:bg-[#11151e] dark:text-slate-400">
                Loading Settings…
              </div>
            }
          >
            <SettingsView
              timingCalibration={{
                device: timingDevice,
                enableAudio: audio.ensureAudioReady,
                click: audio.playMetronomeClick,
                save: (device, offset) => deviceProfiles.setTimingOffset(device.name, device.transport, offset),
              }}
              backup={{
                data: {
                  takes: recorder.takes, scores: training.backupScores,
                  library: training.libraryEntries, positions: [...training.getPracticePositions()],
                  history: training.history, profiles: deviceProfiles.backupProfiles, annotations: annotationStorage.items,
                },
                existing: {
                  takes: recorder.storage.items,
                  scores: [...training.pieceStorage.items.flatMap(entry => entry.versions.map(version => version.score)), ...training.pieces.filter(piece => piece.sourceType === 'builtin')],
                  library: training.pieceStorage.items, positions: [...training.getPracticePositions()],
                  history: training.historyStorage.items,
                  profiles: deviceProfiles.storedProfiles,
                  annotations: annotationStorage.items,
                },
                restore: async (data, originals) => {
                  const { restoreStudioBackup } = await import('./utils/studioBackup');
                  return restoreStudioBackup(data, originals, {
                    takes: (takes) => restoreCollection(recorder.storage, takes),
                    library: (entries) => restoreCollection(training.pieceStorage, entries),
                    positions: (positions) => training.restorePracticePositions(new Map(positions)),
                    history: (history) => restoreCollection(training.historyStorage, history),
                    profiles: deviceProfiles.importProfiles,
                    annotations: (strokes) => restoreCollection(annotationStorage, strokes),
                  });
                },
              }}
              activeTab={settingsTab}
              themePreference={themePreference}
              systemTheme={systemTheme}
              bleConnected={midi.bleConnected}
              bleDeviceName={midi.bleDeviceName}
              usbConnected={midi.usbConnected}
              midiInputs={midi.midiInputs}
              midiOutputs={midi.midiOutputs}
              selectedPorts={midi.selectedPorts}
              preferredPorts={midi.preferredPorts}
              ledState={midi.ledState}
              keyboardActivity={midi.keyboardActivity}
              onTestNote={handleTestNote}
              activePianoName={activePianoName}
              externalPedalDeviceName={externalPedalDeviceName}
              activeProfileDeviceName={activeProfileDeviceName}
              deviceProfiles={deviceProfiles.profiles}
              sampleStatus={audio.sampleStatus}
              sampleProgress={audio.sampleProgress}
              settings={settings}
              activeMidiOutName={activeMidiOutName}
              pedals={dualPedals.pedals}
              pedalValues={dualPedals.pedalValues}
              rawPedalReadings={dualPedals.rawPedalReadings}
              learningPedalId={dualPedals.learningPedalId}
              isDetectingPedals={dualPedals.isDetectingPedals}
              detectedCandidates={dualPedals.detectedCandidates}
              logs={midi.logs}
              onChangeTab={handleChangeSettingsTab}
              onSelectThemePreference={handleSelectThemePreference}
              onBackToPlay={() => navigateTo('play')}
              onOpenTraining={() => navigateTo('train')}
              onConnectBle={() => {
                audio.ensureAudioReady();
                return midi.connectBluetooth();
              }}
              onDisconnectBle={midi.disconnectBluetooth}
              onConnectUsb={() => {
                audio.ensureAudioReady();
                return midi.connectUsbMidi();
              }}
              onUpdatePortRouting={handleUpdatePortRouting}
              onLoadDeviceProfile={handleLoadDeviceProfile}
              onDeleteDeviceProfile={handleDeleteDeviceProfile}
              onUpdateSettings={updateSettings}
              onSelectSoundPreset={handleSelectSoundPreset}
              onSelectMidiOutProgram={handleSelectMidiOutProgram}
              onAuditionDeviceAudio={handleAuditionDeviceAudio}
              onAuditionMidiOut={handleAuditionMidiOut}
              onChangePedalSourceMode={handleChangePedalSourceMode}
              onSetPedalCount={(count) =>
                dualPedals.setPedalCount(count, settingsRef.current.pedalSourceMode)
              }
              onUpdatePedal={handleUpdatePedal}
              onToggleLearn={(id) => {
                if (dualPedals.isDetectingPedals) {
                  dualPedals.cancelPedalDetection();
                }
                dualPedals.setLearningPedalId((curr) => (curr === id ? null : id));
              }}
              onStartPedalDetection={dualPedals.startPedalDetection}
              onCancelPedalDetection={dualPedals.cancelPedalDetection}
              onApplyDetectedPedals={dualPedals.applyDetectedPedals}
              onClearLogs={midi.clearLogs}
              onResetAllSettings={handleResetAllSettings}
            />
          </Suspense>
        )}

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-4 text-xs text-slate-600 dark:border-[#1a2030] dark:text-slate-400">
          <span>Concert MIDI Studio · Settings saved locally in browser</span>
          <span>Web Bluetooth MIDI · Web MIDI API · Device Audio &amp; MIDI Out</span>
        </footer>
      </main>

      <StudioNotifications {...notifications} />
    </div>
  );
}
