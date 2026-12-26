import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DeviceProfile, PedalConfig, StudioSettings } from '../types/midi';
import { DEFAULT_PEDALS, isLegacyDefaultTwoPedals } from './useDualPedals';

const STORAGE_PROFILES_KEY = 'concert_midi_studio_profiles_v1';
const STORAGE_PROFILES_MIGRATED_KEY = 'concert_midi_studio_profiles_migrated_v2';

export function normalizeDeviceProfileId(deviceName: string): string {
  return deviceName.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function useDeviceProfiles() {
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

  useEffect(() => {
    profileMapRef.current = profileMap;
    try {
      localStorage.setItem(STORAGE_PROFILES_KEY, JSON.stringify(profileMap));
    } catch {
      // Ignore storage errors
    }
  }, [profileMap]);

  const profiles = useMemo(
    () => Object.values(profileMap).sort((a, b) => b.updatedAt - a.updatedAt),
    [profileMap]
  );

  const getProfileByName = useCallback((deviceName: string): DeviceProfile | null => {
    const id = normalizeDeviceProfileId(deviceName);
    if (!id) return null;
    return profileMapRef.current[id] ?? null;
  }, []);

  const getProfileById = useCallback((id: string): DeviceProfile | null => {
    return profileMapRef.current[id] ?? null;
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
        [id]: entry,
      }));
    },
    []
  );

  const deleteProfile = useCallback((id: string) => {
    setProfileMap((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }, []);

  return {
    profiles,
    getProfileByName,
    getProfileById,
    saveProfile,
    deleteProfile,
  };
}
