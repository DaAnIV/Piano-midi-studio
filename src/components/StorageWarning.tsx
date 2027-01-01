import type { ScoreLibraryEntry } from '../types/scoreLibrary';
import type { StandStroke } from '../types/standInk';
import type { RecordingTake } from '../types/midi';
import type { PracticeRunRecord, TrainingPiece } from '../types/training';

interface StorageWarningProps {
  affected: string[];
  retry: () => void;
  takes: RecordingTake[];
  scores: TrainingPiece[];
  history: PracticeRunRecord[];
  annotations?: StandStroke[];
  library?: ScoreLibraryEntry[];
  positions?: Array<[string, number]>;
}

async function downloadRecovery({ takes, scores, history, annotations, library, positions }: StorageWarningProps) {
  const { createStudioBackup, downloadStudioBackup } = await import('../utils/studioBackup');
  const backup = await createStudioBackup({ takes, scores, history, profiles: [], annotations, library, positions }, 'library');
  downloadStudioBackup(backup, 'concert-midi-studio-recovery.json');
}

export function StorageWarning(props: StorageWarningProps) {
  const { affected, retry } = props;
  const message = affected.length
    ? `Browser storage is unavailable for ${affected.join(', ')}. Download the data available in this session before leaving.`
    : '';

  return (
    <div className={message ? 'rounded-xl border border-amber-500 p-3' : 'sr-only'}>
      <p className="text-sm" role="status">{message}</p>
      <div hidden={!message}>
        <div className="mt-2 flex flex-wrap gap-3 text-sm">
          <button type="button" className="min-h-11 underline" onClick={retry}>Retry storage</button>
          <button type="button" className="min-h-11 underline" onClick={() => void downloadRecovery(props)}>
            Download recovery data
          </button>
        </div>
      </div>
    </div>
  );
}
