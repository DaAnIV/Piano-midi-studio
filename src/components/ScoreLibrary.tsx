import { ChevronDown } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { TrainingPiece } from '../types/training';
import { measureAtBeat } from '../utils/scoreTimeline';
import { searchScoreLibrary } from '../utils/scoreLibrary';
import { getRawMusicXml } from '../utils/musicXmlCache';
import { trainingPieceToMusicXml } from '../utils/musicXmlSerializer';

export interface ScoreLibraryControls {
  scores: TrainingPiece[];
  saving: boolean;
  getResumeBeat: (pieceId: string) => number;
  open: (pieceId: string, fromBeginning: boolean) => void;
  archive: (pieceId: string, archived: boolean) => void;
}

function formatImportTime(timestamp: number) {
  return new Date(timestamp).toLocaleString(undefined, {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit',
  });
}

async function downloadScore(piece: TrainingPiece) {
  const raw = piece.hasRawMusicXml ? await getRawMusicXml(piece.id).catch(() => null) : null;
  const data = raw ?? trainingPieceToMusicXml(piece);
  const url = URL.createObjectURL(new Blob([data], { type: 'application/vnd.recordare.musicxml+xml' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${piece.title.replace(/[^\p{L}\p{N}._-]+/gu, '-').slice(0, 100) || 'score'}.musicxml`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ScoreLibrary({ scores, getResumeBeat, open, archive, activePieceId, saving }: ScoreLibraryControls & {
  activePieceId: string;
}) {
  const searchId = useId();
  const archiveId = useId();
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [archived, setArchived] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [lowSpace, setLowSpace] = useState(false);
  const matches = searchScoreLibrary(scores, query, archived);
  const showRecent = !showAll && !archived && !query.trim();
  const results = showRecent ? matches.slice(0, 6) : matches;

  useEffect(() => {
    if (!expanded || typeof navigator.storage?.estimate !== 'function') return;
    let cancelled = false;
    void navigator.storage.estimate().then(({ usage, quota }) => {
      if (!cancelled) setLowSpace(Boolean(usage && quota && usage / quota >= 0.8));
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [expanded, scores.length]);

  const action = 'min-h-11 rounded-lg border border-slate-300 px-3 text-xs font-semibold hover:bg-slate-100 dark:border-[#2a3347] dark:hover:bg-[#1a2234]';

  return (
    <details className="group rounded-xl border border-slate-200 dark:border-[#2a3347]" onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary className="flex min-h-11 cursor-pointer items-center justify-between px-3 text-sm font-semibold">
        Score library
        <ChevronDown aria-hidden="true" className="size-4 group-open:rotate-180" />
      </summary>
      <div className="space-y-3 border-t border-slate-200 p-3 dark:border-[#2a3347]">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex min-w-44 flex-1 flex-col gap-1">
            <label htmlFor={searchId} className="text-xs font-semibold">Search scores</label>
            <input
              ref={search}
              id={searchId}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="min-h-11 rounded-lg border border-slate-300 bg-transparent px-2.5 text-sm dark:border-slate-600"
            />
          </div>
          <label htmlFor={archiveId} className="inline-flex min-h-11 items-center gap-2 text-sm">
            <input id={archiveId} type="checkbox" checked={archived} onChange={(event) => setArchived(event.target.checked)} />
            Archived scores
          </label>
          {!archived && !query.trim() && matches.length > 6 && (
            <button type="button" onClick={() => setShowAll(!showAll)} className={action}>
              {showAll ? 'Show recent' : 'Show all'}
            </button>
          )}
        </div>

        <p role="status" className={saving ? 'text-xs text-slate-600 dark:text-slate-300' : 'sr-only'}>
          {saving ? 'Saving scores…' : ''}
        </p>
        {lowSpace && <p role="status" className="text-sm text-amber-700 dark:text-amber-300">
          Browser storage is nearly full. Download a copy of scores you want to keep.
        </p>}
        {results.length === 0 ? (
          <p role="status" className="text-sm text-slate-600 dark:text-slate-300">
            {query.trim() ? 'No matching scores.' : archived ? 'No archived scores.' : 'Upload a score to add it to your library.'}
          </p>
        ) : (
          <>
            <p role="status" className="text-xs text-slate-600 dark:text-slate-300">
              {showRecent ? 'Recent scores' : `${results.length} ${results.length === 1 ? 'score' : 'scores'}`}
            </p>
            <ul className="divide-y divide-slate-200 dark:divide-slate-800">
              {results.map((score) => {
                const resume = getResumeBeat(score.id);
                const measure = measureAtBeat(score, resume);
                return (
                  <li key={score.id} aria-current={activePieceId === score.id ? 'true' : undefined} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <div className="min-w-44">
                      <p className="text-sm font-semibold">{score.title}</p>
                      <p className="text-xs text-slate-600 dark:text-slate-300">
                        {formatImportTime(score.createdAt)} · {score.totalMeasures} {score.totalMeasures === 1 ? 'measure' : 'measures'}
                        {resume > 0 && ` · Saved at M${measure}`}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {!archived && (
                        <>
                          <button type="button" onClick={() => open(score.id, false)} className={action}>
                            {resume > 0 ? `Resume M${measure}` : 'Practice'}
                          </button>
                          {resume > 0 && <button type="button" onClick={() => open(score.id, true)} className={action}>Start over</button>}
                        </>
                      )}
                      <button type="button" onClick={() => void downloadScore(score)} className={action}>
                        Download MusicXML
                      </button>
                      <button type="button" onClick={() => {
                        archive(score.id, !archived);
                        search.current?.focus();
                      }} className={action}>
                        {archived ? 'Restore' : 'Archive'}
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
    </details>
  );
}
