import { useState } from 'react';
import type { TrainingPiece } from '../types/training';
import { beatInMeasure, measureAtBeat } from '../utils/scoreTimeline';

export interface PracticeNavigationProps {
  isPaused: boolean;
  startMarkerBeat: number;
  onTogglePause: () => void;
  onRestartPractice: () => void;
  onFromBeginning: () => void;
}

export function PracticeNavigationControls({
  active,
  activeMeasure,
  totalMeasures,
  piece,
  isPaused,
  startMarkerBeat,
  onTogglePause,
  onRestartPractice,
  onFromBeginning,
  onJumpToMeasure,
  showMeasureJump = true,
}: PracticeNavigationProps & {
  active: boolean;
  activeMeasure: number;
  totalMeasures: number;
  piece: TrainingPiece;
  onJumpToMeasure: (measure: number) => void;
  showMeasureJump?: boolean;
}) {
  const [destination, setDestination] = useState('');
  const measure = measureAtBeat(piece, startMarkerBeat);
  const beat = Math.round(beatInMeasure(piece, startMarkerBeat) * 10) / 10;
  const style = 'min-h-11 rounded-xl border border-slate-300 px-3 text-xs font-semibold hover:bg-slate-100 dark:border-[#2a3347] dark:hover:bg-[#1a2234]';

  return (
    <div role="group" aria-label="Practice position" className="flex flex-wrap items-center gap-2">
      <span className="font-mono text-xs text-slate-600 dark:text-slate-300">
        Start M{measure} · Beat {beat}
      </span>
      {active && (
        <>
          <button type="button" onClick={onTogglePause} className={style}>
            {isPaused ? 'Resume' : 'Pause'}
          </button>
          <button type="button" onClick={onRestartPractice} className={style}>Restart</button>
          {showMeasureJump && (
            <button
              type="button"
              disabled={activeMeasure >= totalMeasures}
              onClick={() => onJumpToMeasure(activeMeasure + 1)}
              className={`${style} disabled:opacity-50`}
            >
              Next measure
            </button>
          )}
        </>
      )}
      {showMeasureJump && (
        <form className="flex min-w-0 flex-wrap items-center gap-2" onSubmit={(event) => {
          event.preventDefault();
          const selected = Number(destination);
          if (Number.isInteger(selected) && selected >= 1 && selected <= totalMeasures) onJumpToMeasure(selected);
        }}>
          <label className="flex items-center gap-1.5 text-xs">
            Measure
            <input
              type="number" min={1} max={totalMeasures} step={1}
              aria-label="Go to measure number"
              placeholder={String(activeMeasure)}
              value={destination}
              onChange={(event) => setDestination(event.target.value)}
              className="min-h-11 w-16 rounded-lg border border-slate-300 bg-white px-1.5 dark:border-slate-600 dark:bg-[#11151e]"
            />
          </label>
          <button type="submit" className={style}>Go to measure</button>
        </form>
      )}
      <button type="button" onClick={onFromBeginning} className={style}>From beginning</button>
    </div>
  );
}
