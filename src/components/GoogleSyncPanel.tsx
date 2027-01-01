import { useEffect, useState } from 'react';
import { useGoogleSync } from '../hooks/useGoogleSync';
import { authorizationConfigured, prepareAuthorization } from '../services/googleSync/authorization';
import { googleSync } from '../services/googleSync/controller';
import type { Preferences } from '../services/googleSync/model';
import type { DeviceProfile } from '../types/midi';
import type { ScoreLibraryEntry } from '../types/scoreLibrary';

const button = 'min-h-11 rounded-lg border border-slate-300 px-3 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 disabled:opacity-55 dark:border-slate-600';
const statuses = {
  local: 'Sync is off.',
  connecting: 'Connecting to Google…',
  syncing: 'Syncing…',
  synced: 'Up to date.',
  offline: 'Offline. Changes are saved on this device.',
  reconnect: 'Reconnect your Google account to sync.',
  error: 'Sync needs attention.',
};

export function GoogleSyncPanel({ preferences, scores, profiles }: {
  preferences: Preferences;
  scores: ScoreLibraryEntry[];
  profiles: DeviceProfile[];
}) {
  const sync = useGoogleSync();
  const [open, setOpen] = useState(false);
  const [ready, setReady] = useState(false);
  const [preparationError, setPreparationError] = useState('');
  const [includeLocal, setIncludeLocal] = useState(true);
  const busy = sync.status === 'syncing' || sync.status === 'connecting';
  const configured = authorizationConfigured();

  function prepare() {
    setPreparationError('');
    void prepareAuthorization().then(() => setReady(true), error => setPreparationError(error.message));
  }

  useEffect(() => {
    if (open && configured) prepare();
  }, [open, configured]);

  return (
    <details className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 dark:border-[#232b3d] dark:bg-[#11151e]"
      onToggle={event => setOpen(event.currentTarget.open)}>
      <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold">Google Sync</summary>
      <div className="grid gap-2 pb-2 text-sm">
        <p>Sync general settings, saved MIDI and pedal profiles, and score files through your Google account.</p>
        {configured ? (
          <>
            <p role="status" className="text-slate-700 dark:text-slate-300">
              {sync.account && <><span className="break-all">{sync.account.label}</span> · </>}{statuses[sync.status]}
              {sync.pending > 0 && <> {sync.pending} pending {sync.pending === 1 ? 'change' : 'changes'}.</>}
            </p>
            {sync.lastSync !== null && <p>Last sync <time dateTime={new Date(sync.lastSync).toISOString()}>{new Date(sync.lastSync).toLocaleString()}</time></p>}
            {(preparationError || sync.error) && <p role="alert" className="text-rose-800 dark:text-rose-300">{preparationError || sync.error}</p>}
            {!sync.account && (
              <label className="flex min-h-11 items-center gap-2">
                <input type="checkbox" checked={includeLocal} disabled={busy} onChange={event => setIncludeLocal(event.target.checked)} />
                Include existing settings, profiles, and scores from this device
              </label>
            )}
            <div className="flex flex-wrap gap-2">
              {preparationError && <button type="button" className={button} onClick={prepare}>Retry loading Google sign-in</button>}
              {(!sync.account || sync.status === 'reconnect') &&
                <button type="button" className={button} disabled={busy || !ready} onClick={() =>
                  void googleSync.connect(!sync.account && includeLocal ? { preferences, scores, profiles } : undefined)}>
                  {sync.account ? 'Reconnect' : 'Connect Google account'}
                </button>}
              {sync.account && (
                <>
                  <button type="button" className={button} disabled={busy || sync.status === 'reconnect'}
                    onClick={() => void googleSync.sync()}>Sync now</button>
                  <button type="button" className={button} onClick={() => void googleSync.disconnect()}>Disconnect</button>
                </>
              )}
            </div>
            {!sync.account && <p className="text-slate-600 dark:text-slate-400">Sign in with an account on the Google Sync test-user list.</p>}
          </>
        ) : <p>Google Sync hasn’t been configured for this build.</p>}
      </div>
    </details>
  );
}
