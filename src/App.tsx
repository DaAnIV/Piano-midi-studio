import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { CompactPedalMeters } from './components/CompactPedalMeters';
import { DeletionRecovery } from './components/DeletionRecovery';
import { MIDIStatusHeader } from './components/MIDIStatusHeader';
import { ModeSelectorBar } from './components/ModeSelectorBar';
import { PianoRoll } from './components/PianoRoll';
import { Recorder } from './components/Recorder';
import { useAudioEngine } from './hooks/useAudioEngine';

const TrainingView = lazy(() =>
  import('./components/TrainingView').then((m) => ({ default: m.TrainingView }))
);
const SettingsView = lazy(() =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView }))
);
import { normalizeDeviceProfileId, useDeviceProfiles } from './hooks/useDeviceProfiles';
import {
  doesPedalMatchIncoming,
  isIncomingSourceAllowed,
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
import type { useStoredCollection } from './hooks/useStoredCollection';
import { useRecorder } from './hooks/useRecorder';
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
    return { view: 'play', tab: 'connections' };
  }
  const hash = window.location.hash;
  if (hash === '#train') return { view: 'train', tab: 'connections' };
  if (hash === '#settings-sound') return { view: 'settings', tab: 'sound' };
  if (hash === '#settings-pedals') return { view: 'settings', tab: 'pedals' };
  if (hash === '#settings-connections' || hash === '#settings') {
    return { view: 'settings', tab: 'connections' };
  }
  return { view: 'play', tab: 'connections' };
}

export default function App() {
  const initialHash = parseHashState();
  const [activeView, setActiveView] = useState<StudioView>(initialHash.view);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>(initialHash.tab);

  const [settings, setSettings] = useState<StudioSettings>(() => {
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

  const [themePreference, setThemePreference] = useState<ThemePreference>(readStoredThemePreference);
  const [systemTheme, setSystemTheme] = useState<ThemeMode>(readSystemTheme);
  const resolvedTheme: ThemeMode = themePreference === 'system' ? systemTheme : themePreference;

  const [toast, setToast] = useState<string | null>(null);
  const settingsRef = useRef(settings);
  const toastTimerRef = useRef<number | null>(null);
  const toastPopoverRef = useRef<HTMLDivElement | null>(null);
  const toastTriggerFocusRef = useRef<HTMLElement | null>(null);
  const toastHoveredOrFocusedRef = useRef(false);
  const auditionTimersRef = useRef<number[]>([]);

  const clearAuditionTimers = useCallback(() => {
    for (const timer of auditionTimersRef.current) {
      window.clearTimeout(timer);
    }
    auditionTimersRef.current = [];
  }, []);

  useEffect(() => {
    return () => {
      clearAuditionTimers();
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, [clearAuditionTimers]);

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
        setThemePreference(readStoredThemePreference());
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  // Persist studio settings locally
  useEffect(() => {
    settingsRef.current = settings;
    try {
      localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // Ignore storage errors
    }
  }, [settings]);

  // Sync color-scheme meta, localStorage override, <html> .dark class, and browser theme-color bar
  useEffect(() => {
    try {
      if (themePreference === 'system') {
        localStorage.removeItem(STORAGE_COLOR_SCHEME_KEY);
      } else {
        localStorage.setItem(STORAGE_COLOR_SCHEME_KEY, themePreference);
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
  }, [themePreference, resolvedTheme]);

  // Keep view & Settings sub-tab synced with URL hash for GitHub Pages & browser back/forward
  useEffect(() => {
    const onHashChange = () => {
      const next = parseHashState();
      setActiveView(next.view);
      if (next.view === 'settings') {
        setSettingsTab(next.tab);
      }
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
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
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [settingsTab]);

  const handleChangeSettingsTab = useCallback((tab: SettingsTab) => {
    setSettingsTab(tab);
    if (typeof window !== 'undefined') {
      const targetHash = `#settings-${tab}`;
      if (window.location.hash !== targetHash) {
        window.history.replaceState(null, '', targetHash);
      }
    }
  }, []);

  const startToastTimer = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    if (toastHoveredOrFocusedRef.current) return;
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToast(null);
    }, 3200);
  }, []);

  const showToast = useCallback(
    (message: string) => {
      const activeEl = document.activeElement;
      if (
        activeEl instanceof HTMLElement &&
        !toastPopoverRef.current?.contains(activeEl)
      ) {
        toastTriggerFocusRef.current = activeEl;
      }
      setToast(message);
      startToastTimer();
    },
    [startToastTimer]
  );

  const handleDismissToast = useCallback(() => {
    const popoverEl = toastPopoverRef.current;
    const focusWasInside = Boolean(
      popoverEl && document.activeElement && popoverEl.contains(document.activeElement)
    );
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    toastHoveredOrFocusedRef.current = false;
    setToast(null);
    if (focusWasInside && toastTriggerFocusRef.current?.isConnected) {
      toastTriggerFocusRef.current.focus();
    }
  }, []);

  // Promote active toast to the Top Layer via manual popover and re-promote across fullscreen changes
  useEffect(() => {
    const el = toastPopoverRef.current as
      | (HTMLDivElement & { showPopover?: () => void; hidePopover?: () => void })
      | null;
    if (!el || !Object.hasOwn(HTMLElement.prototype, 'popover')) return;

    if (toast) {
      try {
        el.showPopover?.();
      } catch {
        // Ignore if already open
      }
    } else {
      try {
        if (el.matches(':popover-open')) {
          el.hidePopover?.();
        }
      } catch {
        // Ignore if already closed
      }
    }
  }, [toast]);

  useEffect(() => {
    if (!toast) return;
    const handleFullscreenChange = () => {
      const el = toastPopoverRef.current as
        | (HTMLDivElement & { showPopover?: () => void; hidePopover?: () => void })
        | null;
      if (!el || !Object.hasOwn(HTMLElement.prototype, 'popover')) return;
      try {
        if (el.matches(':popover-open')) {
          el.hidePopover?.();
        }
        el.showPopover?.();
      } catch {
        // Ignore popover promotion errors
      }
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, [toast]);

  const updateSettings = useCallback((partial: Partial<StudioSettings>) => {
    setSettings((prev) => ({ ...prev, ...partial }));
  }, []);

  // 1. Dedicated Web Audio Engine Hook (always mounted so view switching never cuts sound)
  const audio = useAudioEngine(settings);

  // 1b. Zero-audio visual tracker so Piano Roll & keyboard stay live in MIDI Out Thru & Piano Out modes
  const visualKb = useVisualKeyboard(settings.halfDamperEnabled);
  const recordingVisual = useVisualKeyboard(settings.halfDamperEnabled);

  // 2. Dynamic 1–3 Pedal State, Auto-Detection & Presets Hook
  const dualPedals = useDualPedals(showToast);

  // 3. Per-Device Saved Profiles Hook
  const deletionQueue = useDeletionQueue(showToast);
  const deviceProfiles = useDeviceProfiles(deletionQueue.entries);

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
    onPlaybackInterrupted: () => interruptMidiRef.current(),
  });

  // Derive real connected piano (keyboard + built-in pedal) & separate external pedal interface names
  const usbKeyboardName =
    midi.midiInputs.find((i) => i.id === midi.selectedPorts.keyboardInputId)?.name ?? null;
  const usbPedalName =
    midi.midiInputs.find((i) => i.id === midi.selectedPorts.pedalInputId)?.name ?? null;
  const activePianoName =
    (midi.bleConnected ? midi.bleDeviceName ?? 'Bluetooth MIDI' : null) ?? usbKeyboardName;
  const externalPedalDeviceName = usbPedalName;
  const activeProfileDeviceName = activePianoName ?? externalPedalDeviceName;

  // Automatic per-device profile recall on connect
  const lastLoadedProfileIdRef = useRef<string | null>(null);
  const skipNextAutoSaveRef = useRef(false);
  const profileExplicitlySetSourceRef = useRef(false);
  const prevExternalPedalNameRef = useRef<string | null>(externalPedalDeviceName);
  const { getProfileByName, saveProfile } = deviceProfiles;
  const { replacePedals, syncPedalsForSourceMode } = dualPedals;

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
      const inferredPedalSourceMode: PedalSourceMode =
        existing.settings.pedalSourceMode ??
        (existing.pedalDeviceName || externalPedalDeviceName
          ? activePianoName
            ? 'both'
            : 'external'
          : 'piano');
      if (existing.settings.pedalSourceMode !== undefined) {
        profileExplicitlySetSourceRef.current = true;
      }
      setSettings({
        ...hydrateStudioSettings(existing.settings),
        pedalSourceMode: inferredPedalSourceMode,
        liveMode: settingsRef.current.liveMode,
        theme: settingsRef.current.theme,
        keyboardZoom: settingsRef.current.keyboardZoom,
      });
      replacePedals(existing.pedals);
      showToast(`Loaded profile: ${existing.deviceName}`);
    } else {
      saveProfile(activeProfileDeviceName, {
        settings: settingsRef.current,
        pedals: dualPedals.pedalsRef.current,
        pedalDeviceName: externalPedalDeviceName,
      });
    }
  }, [
    activePianoName,
    externalPedalDeviceName,
    activeProfileDeviceName,
    dualPedals.pedalsRef,
    getProfileByName,
    replacePedals,
    saveProfile,
    showToast,
  ]);

  // Auto-promote Pedal Source when a dedicated USB adapter (e.g. MPC-10) is newly connected
  useEffect(() => {
    const prev = prevExternalPedalNameRef.current;
    prevExternalPedalNameRef.current = externalPedalDeviceName;
    if (!prev && externalPedalDeviceName) {
      if (profileExplicitlySetSourceRef.current) {
        profileExplicitlySetSourceRef.current = false;
        return;
      }
      if (settingsRef.current.pedalSourceMode === 'piano') {
        const nextMode: PedalSourceMode = activePianoName ? 'both' : 'external';
        updateSettings({ pedalSourceMode: nextMode });
        if (nextMode === 'both') {
          syncPedalsForSourceMode('both');
        }
        showToast(
          nextMode === 'both'
            ? `Detected pedal adapter (${externalPedalDeviceName}) — using Piano + Adapter`
            : `Connected pedal adapter: ${externalPedalDeviceName}`
        );
      }
    }
  }, [activePianoName, externalPedalDeviceName, showToast, syncPedalsForSourceMode, updateSettings]);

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
      pedalDeviceName: externalPedalDeviceName,
    });
  }, [
    externalPedalDeviceName,
    activeProfileDeviceName,
    dualPedals.pedals,
    saveProfile,
    settings,
  ]);

  // Forward-declared ref for recorder event capture & training grader
  const recordEventRef = useRef<(status: number, d1: number, d2: number, timestamp?: number) => void>(() => {});
  const trainingNoteHandlerRef = useRef<(midi: number, timestamp?: number) => void>(() => {});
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
    (note: number, velocity: number, skipRecord = false, fromHardwarePiano = false, timestamp?: number) => {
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
            trainingNoteHandlerRef.current(clampedNote, timestamp);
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
  const { discardPiece, discardRuns } = training;
  const { discardProfile } = deviceProfiles;
  useEffect(() => {
    expireDeletions((entry, finish) => {
      switch (entry.kind) {
        case 'take':
          discardTake(entry.id, finish);
          break;
        case 'score':
          discardPiece(entry.id, finish);
          break;
        case 'history':
          discardRuns(entry.runIds, finish);
          break;
        case 'profile':
          if (discardProfile(entry.id, entry.updatedAt)) finish();
          else showToast('Unable to remove the device profile. Reopening the studio will retry.');
          break;
      }
    });
  }, [discardPiece, discardProfile, discardRuns, discardTake, expireDeletions, showToast]);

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
          dispatchNote(transposed, shapedVel, false, isFromPianoPort, packet.timestamp);
          midi.appendLog(source, describeMidiMessage([status, transposed, shapedVel]));
        } else {
          const latched =
            activeHardwareNoteMapRef.current.get(noteKey) ??
            Math.max(21, Math.min(108, d1 + settingsRef.current.transpose));
          activeHardwareNoteMapRef.current.delete(noteKey);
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
            const val = resolvePedalValue(
              p.fn,
              d2,
              p.invert,
              settingsRef.current.halfDamperEnabled
            );
            dualPedals.setPedalValues((prev) =>
              prev[p.id] === val ? prev : { ...prev, [p.id]: val }
            );
            const targetCc = p.fn === 'sustain' ? 64 : p.fn === 'sostenuto' ? 66 : 67;
            const isTransformedPedal =
              p.invert ||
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
  }, [dispatchNote, dispatchPedalFunction, dualPedals, midi, showToast, updateSettings]);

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
      showToast('Connect a Bluetooth or USB MIDI Output in Connections to audition');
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

  const handleLoadDeviceProfile = useCallback(
    (profileId: string) => {
      const profile = deviceProfiles.getProfileById(profileId);
      if (!profile) return;
      skipNextAutoSaveRef.current = true;
      const inferredPedalSourceMode: PedalSourceMode =
        profile.settings.pedalSourceMode ??
        (profile.pedalDeviceName || externalPedalDeviceName
          ? activePianoName
            ? 'both'
            : 'external'
          : 'piano');
      if (profile.settings.pedalSourceMode !== undefined) {
        profileExplicitlySetSourceRef.current = true;
      }
      setSettings({
        ...hydrateStudioSettings(profile.settings),
        pedalSourceMode: inferredPedalSourceMode,
        theme: settingsRef.current.theme,
        keyboardZoom: settingsRef.current.keyboardZoom,
      });
      dualPedals.replacePedals(profile.pedals);
      showToast(`Loaded profile: ${profile.deviceName}`);
    },
    [activePianoName, deviceProfiles, dualPedals, externalPedalDeviceName, showToast]
  );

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
    setSettings((prev) => ({
      ...DEFAULT_SETTINGS,
      theme: prev.theme,
      keyboardZoom: getDefaultKeyboardZoom(),
    }));
    dualPedals.resetPedalsToDefault();
    midi.resetPreferredPorts();
    showToast('Restored default settings (saved recordings preserved)');
  }, [dualPedals, midi, showToast]);

  const handleToggleTheme = useCallback(() => {
    const target: ThemeMode = resolvedTheme === 'dark' ? 'light' : 'dark';
    setThemePreference(target === systemTheme ? 'system' : target);
  }, [resolvedTheme, systemTheme]);

  const handleSelectThemePreference = useCallback((pref: ThemePreference) => {
    setThemePreference(pref);
  }, []);

  const handleToggleKeyboardZoom = useCallback(() => {
    setSettings((prev) => ({
      ...prev,
      keyboardZoom: prev.keyboardZoom === 'touch' ? 'full' : 'touch',
    }));
  }, []);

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

  const isThreePedalLayout = dualPedals.pedals.length === 3;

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
          ].filter((label): label is string => Boolean(label))}
          retry={() => {
            if (recorder.storage.error) void recorder.storage.retry();
            if (training.pieceStorage.error) void training.pieceStorage.retry();
            if (training.historyStorage.error) void training.historyStorage.retry();
          }}
          takes={recorder.takes}
          scores={training.pieceStorage.items}
          history={training.historyStorage.items}
        />
        {activeView === 'play' ? (
          <>
            {/* 1. Compact Mode Selector, Connected Piano Name, Sound Output & Theme Toggle */}
            <ModeSelectorBar
              liveMode={settings.liveMode}
              soundPreset={settings.soundPreset}
              theme={resolvedTheme}
              sampleStatus={audio.sampleStatus}
              sampleProgress={audio.sampleProgress}
              audioState={audio.audioState}
              midiOutProgram={settings.midiOutProgram}
              activePianoName={activePianoName}
              externalPedalDeviceName={externalPedalDeviceName}
              activeMidiOutName={activeMidiOutName}
              bleConnected={midi.bleConnected}
              usbConnected={midi.usbConnected}
              onChangeLiveMode={(liveMode) => {
                if (liveMode !== 'hw-thru') {
                  audio.ensureAudioReady();
                }
                updateSettings({ liveMode });
              }}
              onEnableAudio={handleEnableDeviceAudio}
              onToggleTheme={handleToggleTheme}
              onOpenConnections={() => navigateTo('settings', 'connections')}
              onOpenSoundSettings={() => navigateTo('settings', 'sound')}
            />

            {/* 2. Focal Anchor: 88-Key Piano Roll Stage (Middle-C Centered + Touch Zoom) */}
            <PianoRoll
              keyboardState={combinedKeyboardState}
              showWaterfall={settings.showWaterfall}
              keyboardZoom={settings.keyboardZoom}
              theme={resolvedTheme}
              onToggleWaterfall={() =>
                updateSettings({ showWaterfall: !settings.showWaterfall })
              }
              onToggleKeyboardZoom={handleToggleKeyboardZoom}
              onNoteOn={handleVirtualNoteOn}
              onNoteOff={handleVirtualNoteOff}
            />

            {/* 3. Performance Deck: Live Pedal Meters (1–3) + Seekable Quick Record */}
            <div className="grid grid-cols-1 items-stretch gap-4 sm:gap-5 lg:grid-cols-12">
              <div
                className={`flex flex-col [&>section]:flex-1 ${
                  isThreePedalLayout ? 'lg:col-span-12' : 'lg:col-span-7'
                }`}
              >
                <CompactPedalMeters
                  pedals={dualPedals.pedals}
                  pedalValues={dualPedals.pedalValues}
                  halfDamperEnabled={settings.halfDamperEnabled}
                  onVirtualPedalChange={handleVirtualPedalChange}
                  onOpenPedalSettings={() => navigateTo('settings', 'pedals')}
                />
              </div>

              <div
                className={`flex flex-col [&>section]:flex-1 ${
                  isThreePedalLayout ? 'lg:col-span-12' : 'lg:col-span-5'
                }`}
              >
                <Recorder
                  takes={recorder.takes}
                  selectedTakeId={recorder.selectedTakeId}
                  activePlaybackTake={recorder.activePlaybackTake}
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
                  onSeekTake={(targetMs, fallbackTake) => {
                    audio.ensureAudioReady();
                    recorder.seekTo(targetMs, fallbackTake);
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
        ) : activeView === 'train' ? (
          <Suspense
            fallback={
              <div className="flex min-h-[260px] items-center justify-center rounded-2xl border border-slate-200 bg-white text-xs font-medium text-slate-500 dark:border-[#232b3d] dark:bg-[#11151e] dark:text-slate-400">
                Loading Training Studio…
              </div>
            }
          >
            <TrainingView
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
              pianoGuideState={training.pianoGuideState}
              onEnableAudio={handleEnableDeviceAudio}
              onChangePlaybackTarget={handleChangeTrainingPlaybackTarget}
              onSelectPiece={training.selectPiece}
              onAddPiece={training.addPiece}
              onDeletePiece={training.deletePiece}
              onUpdatePracticeSettings={training.updatePracticeSettings}
              onUpdateNote={training.updateNoteInActivePiece}
              onDeleteNote={training.deleteNoteInActivePiece}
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
              backup={{
                data: {
                  takes: recorder.takes, scores: training.backupScores,
                  history: training.history, profiles: deviceProfiles.profiles,
                },
                existing: {
                  takes: recorder.storage.items,
                  scores: [...training.pieceStorage.items, ...training.pieces.filter((piece) => piece.sourceType === 'builtin')],
                  history: training.historyStorage.items,
                  profiles: deviceProfiles.storedProfiles,
                },
                restore: async (data, originals) => {
                  const { restoreStudioBackup } = await import('./utils/studioBackup');
                  return restoreStudioBackup(data, originals, {
                    takes: (takes) => restoreCollection(recorder.storage, takes),
                    scores: (scores) => restoreCollection(training.pieceStorage, scores),
                    history: (history) => restoreCollection(training.historyStorage, history),
                    profiles: deviceProfiles.importProfiles,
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
              learningPedalId={dualPedals.learningPedalId}
              isDetectingPedals={dualPedals.isDetectingPedals}
              detectedCandidates={dualPedals.detectedCandidates}
              logs={midi.logs}
              onChangeTab={handleChangeSettingsTab}
              onSelectThemePreference={handleSelectThemePreference}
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

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-4 text-xs text-slate-500 dark:border-[#1a2030]">
          <span>Concert MIDI Studio · Settings saved locally in browser</span>
          <span>Web Bluetooth MIDI · Web MIDI API · Device Audio &amp; MIDI Out</span>
        </footer>
      </main>

      <div role="region" aria-label="Notifications">
        <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
          {toast ?? ''}
        </div>
        <div
          ref={toastPopoverRef}
          {...({ popover: 'manual' } as Record<string, unknown>)}
          onMouseEnter={() => {
            toastHoveredOrFocusedRef.current = true;
            if (toastTimerRef.current !== null) {
              window.clearTimeout(toastTimerRef.current);
              toastTimerRef.current = null;
            }
          }}
          onMouseLeave={() => {
            toastHoveredOrFocusedRef.current = false;
            if (toast) startToastTimer();
          }}
          onFocusCapture={() => {
            toastHoveredOrFocusedRef.current = true;
            if (toastTimerRef.current !== null) {
              window.clearTimeout(toastTimerRef.current);
              toastTimerRef.current = null;
            }
          }}
          onBlurCapture={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              toastHoveredOrFocusedRef.current = false;
              if (toast) startToastTimer();
            }
          }}
          className={`fixed top-auto right-auto bottom-5 left-1/2 z-50 m-0 flex max-w-[min(92vw,32rem)] -translate-x-1/2 items-center gap-2.5 rounded-xl border border-slate-300 bg-slate-900 px-4 py-2.5 text-xs font-medium text-white shadow-lg transition-opacity duration-200 motion-reduce:transition-none dark:border-[#2c364d] dark:bg-[#151b28] dark:text-slate-100 ${
            toast ? 'pointer-events-auto opacity-100' : 'hidden pointer-events-none opacity-0'
          }`}
        >
          <span className="min-w-0 whitespace-normal break-words">{toast}</span>
          <button
            type="button"
            onClick={handleDismissToast}
            aria-label="Dismiss notification"
            className="inline-flex min-h-[28px] min-w-[28px] shrink-0 items-center justify-center rounded-lg text-slate-300 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
