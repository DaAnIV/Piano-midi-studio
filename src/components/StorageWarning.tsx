import { getRawMusicXml } from '../utils/musicXmlCache';
import type { RecordingTake } from '../types/midi';
import type { PracticeRunRecord, TrainingPiece } from '../types/training';

interface StorageWarningProps {
  affected: string[];
  retry: () => void;
  takes: RecordingTake[];
  scores: TrainingPiece[];
  history: PracticeRunRecord[];
}

async function downloadRecovery({ takes, scores, history }: StorageWarningProps) {
  const originals = await Promise.all(scores.filter((score) => score.hasRawMusicXml).map(async (score) => {
    try {
      const xml = await getRawMusicXml(score.id);
      return xml === null ? [] : [[score.id, xml]];
    } catch {
      return [];
    }
  }));
  const data = { takes, scores, history, musicXml: Object.fromEntries(originals.flat()) };
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'concert-midi-studio-recovery.json';
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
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
