import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DeviceProfile, PedalConfig, StudioSettings } from '../types/midi';
import { DEFAULT_PEDALS, isLegacyDefaultTwoPedals } from './useDualPedals';
import { clampLatencyOffset } from '../utils/latencyCalibration';
import type { PendingDeletion } from './useDeletionQueue';

const STORAGE_PROFILES_KEY = 'concert_midi_studio_profiles_v1';
const STORAGE_PROFILES_MIGRATED_KEY = 'concert_midi_studio_profiles_migrated_v2';

export function normalizeDeviceProfileId(deviceName: string): string {
  return deviceName.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function useDeviceProfiles(pending: PendingDeletion[]) {
  const [profileMap, setProfileMap] = useState<Record<string, DeviceProfile>>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_PROFILES_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, DeviceProfile>;
        if (parsed && typeof parsed === 'object') {
          const alreadyMigrated = localStorage.getItem(STORAGE_PROFILES_MIGRATED_KEY) === '1';
          if (!alreadyMigrated) {
            localStorage.setItem(STORAGE_PROFILES_MIGRATED_KEY, '1');
            const migrated: Record<string, DeviceProfile> = {};
            for (const [id, profile] of Object.entries(parsed)) {
              if (!profile.pedalDeviceName && isLegacyDefaultTwoPedals(profile.pedals)) {
                migrated[id] = {
                  ...profile,
                  pedals: DEFAULT_PEDALS.map((p) => ({ ...p })),
                };
              } else {
                migrated[id] = profile;
              }
            }
            return migrated;
          }
          return parsed;
        }
      }
      localStorage.setItem(STORAGE_PROFILES_MIGRATED_KEY, '1');
    } catch {
      // Ignore storage errors
    }
    return {};
  });

  const profileMapRef = useRef(profileMap);
  const hidden = useMemo(() => new Set(pending.flatMap((entry) =>
    entry.kind === 'profile' && profileMap[entry.id]?.updatedAt === entry.updatedAt ? [entry.id] : []
  )), [pending, profileMap]);
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;

  useEffect(() => {
    profileMapRef.current = profileMap;
    try {
      localStorage.setItem(STORAGE_PROFILES_KEY, JSON.stringify(profileMap));
    } catch {
      // Ignore storage errors
    }
  }, [profileMap]);

  const profiles = useMemo(
    () => Object.values(profileMap).filter((profile) => !hidden.has(profile.id)).sort((a, b) => b.updatedAt - a.updatedAt),
    [hidden, profileMap]
  );

  const getProfileByName = useCallback((deviceName: string): DeviceProfile | null => {
    const id = normalizeDeviceProfileId(deviceName);
    if (!id || hiddenRef.current.has(id)) return null;
    return profileMapRef.current[id] ?? null;
  }, []);

  const getProfileById = useCallback((id: string): DeviceProfile | null => {
    return hiddenRef.current.has(id) ? null : profileMapRef.current[id] ?? null;
  }, []);

  const saveProfile = useCallback(
    (
      deviceName: string,
      data: {
        settings: StudioSettings;
        pedals: PedalConfig[];
        pedalDeviceName?: string | null;
      }
    ) => {
      const id = normalizeDeviceProfileId(deviceName);
      if (!id) return;

      const entry: DeviceProfile = {
        id,
        deviceName: deviceName.trim(),
        pedalDeviceName:
          data.pedalDeviceName && data.pedalDeviceName.trim() !== deviceName.trim()
            ? data.pedalDeviceName.trim()
            : undefined,
        updatedAt: Date.now(),
        settings: { ...data.settings },
        pedals: data.pedals.map((p) => ({ ...p })),
      };

      setProfileMap((prev) => ({
        ...prev,
        [id]: { ...entry, timingOffsets: prev[id]?.timingOffsets },
      }));
    },
    []
  );

  const setTimingOffset = useCallback((deviceName: string, transport: 'usb' | 'bluetooth' | 'virtual', offset?: number) => {
    const id = normalizeDeviceProfileId(deviceName);
    const current = profileMapRef.current;
    const profile = current[id];
    if (!profile || hiddenRef.current.has(id)) return false;
    const timingOffsets = { ...profile.timingOffsets };
    if (offset === undefined) delete timingOffsets[transport];
    else timingOffsets[transport] = clampLatencyOffset(offset);
    const next = { ...current, [id]: { ...profile, timingOffsets, updatedAt: Date.now() } };
    try { localStorage.setItem(STORAGE_PROFILES_KEY, JSON.stringify(next)); }
    catch { return false; }
    profileMapRef.current = next;
    setProfileMap(next);
    return true;
  }, []);

  const discardProfile = useCallback((id: string, updatedAt: number) => {
    const current = profileMapRef.current;
    if (current[id]?.updatedAt !== updatedAt) return true;
    const next = { ...current };
    delete next[id];
    try {
      localStorage.setItem(STORAGE_PROFILES_KEY, JSON.stringify(next));
    } catch {
      return false;
    }
    profileMapRef.current = next;
    setProfileMap(next);
    return true;
  }, []);

  const importProfiles = useCallback((incoming: DeviceProfile[]) => {
    const current = profileMapRef.current;
    const added = incoming.filter((profile) => !Object.hasOwn(current, profile.id));
    const next = Object.fromEntries([...Object.entries(current), ...added.map((profile) => [profile.id, profile] as const)]);
    try {
      localStorage.setItem(STORAGE_PROFILES_KEY, JSON.stringify(next));
    } catch {
      return false;
    }
    profileMapRef.current = next;
    setProfileMap(next);
    return true;
  }, []);

  return {
    profiles,
    storedProfiles: Object.values(profileMap),
    getProfileByName,
    getProfileById,
    saveProfile,
    setTimingOffset,
    discardProfile,
    importProfiles,
  };
}
