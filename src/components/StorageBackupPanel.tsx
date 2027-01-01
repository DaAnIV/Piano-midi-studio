import { useEffect, useId, useState } from 'react';
import {
  additionsForBackup,
  createStudioBackup,
  downloadStudioBackup,
  parseStudioBackup,
  type BackupCollections,
  type StudioBackup,
} from '../utils/studioBackup';

export interface StorageBackupProps {
  data: BackupCollections;
  existing: BackupCollections;
  restore: (data: BackupCollections, musicXml: StudioBackup['musicXml']) => Promise<{ count: number; pending: number }>;
}

const collections = [
  ['takes', 'Recordings'],
  ['library', 'Library pieces'],
  ['history', 'Practice runs'],
  ['profiles', 'Device profiles'],
  ['annotations', 'Stand annotations'],
  ['positions', 'Resume positions'],
] as const;

function megabytes(bytes: number) {
  return `${(bytes / 1024 ** 2).toLocaleString(undefined, { maximumFractionDigits: 1 })} MiB`;
}

export function StorageBackupPanel({ data, existing, restore }: StorageBackupProps) {
  const [estimate, setEstimate] = useState<StorageEstimate>();
  const [persistent, setPersistent] = useState<boolean>();
  const [backup, setBackup] = useState<StudioBackup | null>(null);
  const [profilesOnly, setProfilesOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const inputId = useId();
  const errorId = useId();

  useEffect(() => {
    void navigator.storage?.estimate?.().then(setEstimate).catch(() => {});
    void navigator.storage?.persisted?.().then(setPersistent).catch(() => {});
  }, []);

  async function requestPersistence() {
    try {
      const granted = await navigator.storage.persist();
      setPersistent(granted);
      setNotice(granted ? 'Persistent storage is enabled.' : 'The browser declined persistent storage.');
    } catch {
      setNotice('The browser could not change storage persistence.');
    }
  }

  async function exportData(kind: StudioBackup['kind']) {
    setBusy(true);
    setNotice('');
    try {
      const backup = await createStudioBackup(data, kind);
      downloadStudioBackup(backup, kind === 'profiles' ? 'concert-midi-studio-profiles.json' : 'concert-midi-studio-backup.json');
      const missing = backup.scores.filter((score) => score.hasRawMusicXml && !Object.hasOwn(backup.musicXml, score.id)).length;
      setNotice(missing ? `Backup downloaded. Original MusicXML was unavailable for ${missing} ${missing === 1 ? 'score' : 'scores'}.` : 'Backup downloaded.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Unable to export the backup.');
    } finally {
      setBusy(false);
    }
  }

  async function inspectFile(file: File) {
    setBackup(null);
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const parsed = parseStudioBackup(await file.text());
      setBackup(parsed);
      setProfilesOnly(parsed.kind === 'profiles');
    } catch (error) {
      setError(error instanceof SyntaxError ? 'The selected file does not contain valid JSON.'
        : error instanceof Error ? error.message : 'Unable to read this backup.');
    } finally {
      setBusy(false);
    }
  }

  const additions = backup ? additionsForBackup(existing, backup, profilesOnly) : null;
  const hasAdditions = additions && collections.some(([key]) => (additions[key]?.length ?? 0) > 0);

  async function restoreData() {
    if (!backup || !additions || !hasAdditions) return;
    setBusy(true);
    setNotice('');
    try {
      const result = await restore(additions, backup.musicXml);
      const saved = `${result.count} ${result.count === 1 ? 'record' : 'records'}`;
      if (result.pending > 0) {
        setNotice(`Saved ${saved}. ${result.pending} could not be saved. Retry browser storage and restore the remaining records from this file.`);
      } else {
        setNotice(`Restored ${saved}.`);
        setBackup(null);
      }
      if (navigator.storage?.estimate) void navigator.storage.estimate().then(setEstimate).catch(() => {});
    } catch {
      setNotice('The restore was interrupted. Reopen this file to check remaining records.');
    } finally {
      setBusy(false);
    }
  }

  const action = 'min-h-11 rounded-lg border border-slate-300 px-3 text-sm font-semibold hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:hover:bg-slate-800';
  return (
    <details className="rounded-xl border border-slate-200 bg-white p-3 sm:p-4 dark:border-[#232b3d] dark:bg-[#11151e]">
      <summary className="cursor-pointer font-semibold">Storage and backups</summary>
      <div className="mt-3 grid gap-3">
        <dl className="grid gap-1 text-sm">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <dt>Estimated browser storage</dt>
            <dd>{estimate?.usage !== undefined && estimate.quota !== undefined
              ? `${megabytes(estimate.usage)} of ${megabytes(estimate.quota)}` : 'Unavailable'}</dd>
          </div>
          <div className="flex flex-wrap items-baseline gap-x-2">
            <dt>Persistent storage</dt>
            <dd>{persistent === undefined ? 'Unavailable' : persistent ? 'Enabled' : 'Off'}</dd>
          </div>
        </dl>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={action} disabled={busy} onClick={() => void exportData('library')}>Export library</button>
          <button type="button" className={action} disabled={busy} onClick={() => void exportData('profiles')}>Export device profiles</button>
          {persistent === false && typeof navigator.storage?.persist === 'function' && (
            <button type="button" className={action} onClick={() => void requestPersistence()}>Request persistent storage</button>
          )}
        </div>
        <div className="grid min-w-0 gap-1 text-sm">
          <label htmlFor={inputId} className="font-semibold">Open backup file</label>
          <input
            className="min-w-0 max-w-full py-2 file:mr-2 file:rounded file:border-0 file:bg-slate-100 file:px-2 file:py-1 dark:file:bg-slate-700"
            id={inputId}
            type="file"
            accept=".json,application/json"
            disabled={busy}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void inspectFile(file);
            }}
          />
          <p role="status" id={errorId} className="text-rose-700 dark:text-rose-300">{error}</p>
        </div>
        {backup && additions && (
          <div className="grid gap-2 text-sm">
            {backup.kind === 'library' && (
              <label className="inline-flex min-h-11 items-center gap-2">
                <input type="checkbox" checked={profilesOnly} onChange={(event) => setProfilesOnly(event.target.checked)} disabled={busy} />
                Import device profiles only
              </label>
            )}
            <p>Records with matching IDs stay as they are in this studio.</p>
            <table className="w-full text-left tabular-nums">
              <caption className="sr-only">Backup import preview</caption>
              <thead>
                <tr><th scope="col">Collection</th><th scope="col">New</th><th scope="col">Already here</th></tr>
              </thead>
              <tbody>
                {collections.filter(([key]) => !profilesOnly || key === 'profiles').map(([key, label]) => (
                  <tr key={key} className="border-t border-slate-200 dark:border-slate-700">
                    <th scope="row" className="py-1.5 font-medium">{label}</th>
                    <td>{(additions[key]?.length ?? 0)}</td>
                    <td>{(backup[key]?.length ?? 0) - (additions[key]?.length ?? 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button type="button" className={`${action} justify-self-start`} disabled={busy || !hasAdditions} onClick={() => void restoreData()}>
              Restore new records
            </button>
          </div>
        )}
        <p role="status" className={notice ? 'text-sm' : 'sr-only'}>{notice}</p>
      </div>
    </details>
  );
}
