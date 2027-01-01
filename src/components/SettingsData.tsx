import { useRef, useState } from 'react';
import { GoogleSyncPanel } from './GoogleSyncPanel';
import type { Preferences } from '../services/googleSync/model';
import type { DeviceProfile } from '../types/midi';
import { StorageBackupPanel, type StorageBackupProps } from './StorageBackupPanel';

interface SettingsDataProps {
  backup: StorageBackupProps;
  syncPreferences: Preferences;
  deviceProfiles: DeviceProfile[];
  activeProfileDeviceName: string | null;
  onLoadDeviceProfile: (id: string) => void;
  onDeleteDeviceProfile: (id: string) => void;
  onResetAllSettings: () => void;
}

const control = 'min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-sky-500 dark:border-[#2a3347] dark:bg-[#11151e]';

export function SettingsData({
  backup, syncPreferences, deviceProfiles, activeProfileDeviceName, onLoadDeviceProfile, onDeleteDeviceProfile, onResetAllSettings,
}: SettingsDataProps) {
  const [selectedProfileId, setSelectedProfileId] = useState('');
  const [confirm, setConfirm] = useState(false);
  const resetTrigger = useRef<HTMLButtonElement>(null);
  const selected = deviceProfiles.find((profile) => profile.id === selectedProfileId) ?? deviceProfiles[0];

  function closeReset() {
    setConfirm(false);
    requestAnimationFrame(() => resetTrigger.current?.focus());
  }

  return (
    <section tabIndex={-1} id="settings-data" aria-labelledby="settings-data-heading" className="grid min-w-0 grid-cols-1 scroll-mt-20 gap-3">
      <h2 id="settings-data-heading" className="text-sm font-semibold">Data</h2>
      <details open className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 dark:border-[#232b3d] dark:bg-[#11151e]">
        <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold">Device profiles</summary>
        {activeProfileDeviceName && (
          <p className="mb-2 wrap-anywhere text-sm text-slate-700 dark:text-slate-300">
            Active profile · {activeProfileDeviceName}
          </p>
        )}
        {selected ? (
          <div className="mb-2 flex min-w-0 flex-wrap items-end gap-2">
            <div className="grid min-w-0 w-full max-w-full gap-1 sm:w-80">
              <label htmlFor="saved-device-profile" className="text-xs font-medium">Saved device profiles</label>
              <select
                id="saved-device-profile"
                className={`${control} min-w-0 w-full truncate`}
                value={selected.id}
                onChange={(event) => setSelectedProfileId(event.target.value)}
              >
                {deviceProfiles.map((profile) => (
                  <option key={profile.id} value={profile.id}>{profile.deviceName}</option>
                ))}
              </select>
            </div>
            <button type="button" className={control} onClick={() => onLoadDeviceProfile(selected.id)}>Load</button>
            <button
              type="button"
              className={`${control} text-rose-700 dark:text-rose-300`}
              aria-label="Delete selected device profile"
              onClick={() => onDeleteDeviceProfile(selected.id)}
            >
              Delete
            </button>
          </div>
        ) : (
          <p className="mb-2 text-sm text-slate-700 dark:text-slate-300">Connect a MIDI device to save a profile for it.</p>
        )}
      </details>
      <GoogleSyncPanel preferences={syncPreferences} scores={backup.data.library ?? []} profiles={backup.data.profiles} />
      <StorageBackupPanel {...backup} />
      <div className="rounded-xl border border-slate-200 bg-white p-3 dark:border-[#232b3d] dark:bg-[#11151e]">
        <button
          ref={resetTrigger}
          type="button"
          className={control}
          aria-expanded={confirm}
          aria-controls="reset-settings-preview"
          onClick={() => setConfirm((open) => !open)}
        >
          Reset Defaults
        </button>
        <div id="reset-settings-preview" hidden={!confirm} className="mt-2 text-sm">
          <dl className="grid gap-1.5">
            <div><dt className="font-semibold">Reset to defaults</dt><dd>Sound, keyboard, pedal mappings, and preferred MIDI ports</dd></div>
            <div><dt className="font-semibold">Available after reset</dt><dd>Recordings, scores and edits, practice history, device profiles, and color theme</dd></div>
          </dl>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              className="min-h-11 rounded-lg bg-rose-700 px-3 text-sm font-semibold text-white hover:bg-rose-800"
              onClick={() => {
                onResetAllSettings();
                closeReset();
              }}
            >
              Confirm Reset
            </button>
            <button type="button" className={control} onClick={closeReset}>Cancel</button>
          </div>
        </div>
      </div>
    </section>
  );
}
