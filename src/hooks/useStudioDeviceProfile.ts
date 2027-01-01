import { useCallback, useEffect, useRef, type RefObject } from 'react';
import type { DeviceProfile, StudioSettings } from '../types/midi';
import { googleSync } from '../services/googleSync/controller';
import { sharedPreferences } from '../services/googleSync/model';
import { googleProfilePrefix, normalizeDeviceProfileId, type useDeviceProfiles } from './useDeviceProfiles';
import type { useDualPedals } from './useDualPedals';

interface StudioDeviceProfileOptions {
  pianoName: string | null;
  pedalDeviceName: string | null;
  settings: StudioSettings;
  settingsRef: RefObject<StudioSettings>;
  hydrate: (settings: StudioSettings) => StudioSettings;
  setSettings: (settings: StudioSettings) => void;
  updateSettings: (settings: Partial<StudioSettings>) => void;
  profileStore: Pick<ReturnType<typeof useDeviceProfiles>, 'getProfileById' | 'getProfileByName' | 'saveProfile'>;
  pedalStore: Pick<ReturnType<typeof useDualPedals>, 'pedals' | 'pedalsRef' | 'replacePedals' | 'syncPedalsForSourceMode'>;
  notify: (message: string) => void;
}

export function useStudioDeviceProfile({
  pianoName, pedalDeviceName, settings, settingsRef, hydrate, setSettings,
  updateSettings, profileStore, pedalStore, notify,
}: StudioDeviceProfileOptions) {
  const lastLoadedId = useRef<string | null>(null);
  const skipNextSave = useRef(false);
  const resetting = useRef(false);
  const hasExplicitPedalSource = useRef(false);
  const previousPedalDevice = useRef(pedalDeviceName);
  const profileName = pianoName ?? pedalDeviceName;
  const { getProfileById, getProfileByName, saveProfile } = profileStore;
  const { pedals, pedalsRef, replacePedals, syncPedalsForSourceMode } = pedalStore;

  const applyProfile = useCallback((profile: DeviceProfile, automatic: boolean) => {
    skipNextSave.current = true;
    const current = settingsRef.current;
    const storedPedalMode = profile.settings.pedalSourceMode;
    const hasAdapter = profile.pedalDeviceName || pedalDeviceName;
    hasExplicitPedalSource.current = storedPedalMode !== undefined;
    const synced = profile.id.startsWith(googleProfilePrefix);
    const { themePreference: _theme, ...personal } = sharedPreferences(current, 'system');
    const next = {
      ...hydrate(profile.settings),
      ...(googleSync.getSnapshot().account ? personal : {}),
      ...(synced ? {
        liveMode: current.liveMode,
        mutePianoLocalControl: current.mutePianoLocalControl,
        samePianoThruMode: current.samePianoThruMode,
        midiOutProgram: current.midiOutProgram,
      } : {}),
      ...(automatic ? { liveMode: current.liveMode } : {}),
      pedalSourceMode: storedPedalMode ?? (hasAdapter ? (pianoName ? 'both' : 'external') : 'piano'),
      theme: current.theme,
      keyboardZoom: current.keyboardZoom,
    };
    setSettings(next);
    replacePedals(profile.pedals);
    if (synced && profileName) {
      saveProfile(profileName, { settings: next, pedals: profile.pedals, pedalDeviceName }, false);
    }
    notify(`Loaded profile: ${profile.deviceName}`);
  }, [hydrate, notify, pedalDeviceName, pianoName, profileName, replacePedals, saveProfile, setSettings, settingsRef]);

  useEffect(() => {
    if (resetting.current) {
      lastLoadedId.current = profileName ? normalizeDeviceProfileId(profileName) : null;
      hasExplicitPedalSource.current = false;
      return;
    }
    if (!profileName) {
      lastLoadedId.current = null;
      hasExplicitPedalSource.current = false;
      return;
    }
    const id = normalizeDeviceProfileId(profileName);
    if (id === lastLoadedId.current) return;
    lastLoadedId.current = id;
    const existing = getProfileByName(profileName);
    if (existing) applyProfile(existing, true);
    else saveProfile(profileName, { settings: settingsRef.current, pedals: pedalsRef.current, pedalDeviceName });
  }, [applyProfile, getProfileByName, pedalDeviceName, pedalsRef, profileName, saveProfile, settingsRef]);

  useEffect(() => {
    const previous = previousPedalDevice.current;
    previousPedalDevice.current = pedalDeviceName;
    if (resetting.current) return;
    if (previous || !pedalDeviceName) return;
    if (hasExplicitPedalSource.current) {
      hasExplicitPedalSource.current = false;
      return;
    }
    if (settingsRef.current.pedalSourceMode !== 'piano') return;
    const pedalSourceMode = pianoName ? 'both' : 'external';
    updateSettings({ pedalSourceMode });
    if (pedalSourceMode === 'both') syncPedalsForSourceMode('both');
    notify(pianoName
      ? `Detected pedal adapter (${pedalDeviceName}) — using Piano + Adapter`
      : `Connected pedal adapter: ${pedalDeviceName}`);
  }, [notify, pedalDeviceName, pianoName, settingsRef, syncPedalsForSourceMode, updateSettings]);

  useEffect(() => {
    if (resetting.current) {
      resetting.current = false;
      skipNextSave.current = false;
      return;
    }
    if (!profileName) return;
    if (skipNextSave.current) {
      skipNextSave.current = false;
      return;
    }
    saveProfile(profileName, { settings, pedals, pedalDeviceName });
  }, [pedalDeviceName, pedals, profileName, saveProfile, settings]);

  const loadProfile = useCallback((id: string) => {
    const profile = getProfileById(id);
    if (profile) applyProfile(profile, false);
  }, [applyProfile, getProfileById]);

  const preserveProfilesOnReset = useCallback(() => { resetting.current = true; }, []);

  return { loadProfile, preserveProfilesOnReset };
}
