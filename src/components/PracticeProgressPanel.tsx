import { useEffect, useMemo, useState } from 'react';
import type { HandFilter, PracticeMeasureSummary, PracticeRunRecord, TrainingError } from '../types/training';
import { completionLabel, DETAILED_PASSES_PER_PIECE, localPracticeDay, practiceMeasureAccuracy, summarizeMeasures } from '../utils/practiceProgress';

export interface MeasureReview {
  measure: number;
  events: TrainingError[];
}

const dailyGoalKey = 'concert_midi_studio_practice_goal_v1';
const control = 'min-h-11 rounded-lg border border-slate-300 bg-white px-2 text-sm text-slate-900 dark:border-slate-600 dark:bg-[#11151e] dark:text-slate-100';

export function PracticeProgressPanel({
  runs, history, isPracticing, heatmap, onHeatmap, onMeasures, onReview,
}: {
  runs: PracticeRunRecord[];
  history: PracticeRunRecord[];
  isPracticing: boolean;
  heatmap: boolean;
  onHeatmap: (enabled: boolean) => void;
  onMeasures: (summaries: PracticeMeasureSummary[]) => void;
  onReview: (review: MeasureReview) => void;
}) {
  const [startDate, setStartDate] = useState('');
  const [hand, setHand] = useState<HandFilter | 'all'>('all');
  const [minimumSpeed, setMinimumSpeed] = useState('');
  const [minimumAccuracy, setMinimumAccuracy] = useState('');
  const [completion, setCompletion] = useState('All');
  const [goal, setGoal] = useState(() => {
    try { return localStorage.getItem(dailyGoalKey) ?? ''; }
    catch { return ''; }
  });
  const [today, setToday] = useState(() => localPracticeDay(Date.now()));
  const [visibleRows, setVisibleRows] = useState(10);

  const filtered = useMemo(() => runs.filter(run =>
    (!startDate || localPracticeDay(run.completedAt) >= startDate) &&
    (hand === 'all' || run.handFilter === hand) &&
    (!minimumSpeed || Math.round(run.tempoScale * 100) >= Number(minimumSpeed)) &&
    (!minimumAccuracy || run.accuracyPct >= Number(minimumAccuracy)) &&
    (completion === 'All' || completionLabel(run) === completion)
  ), [completion, hand, minimumAccuracy, minimumSpeed, runs, startDate]);
  const bars = useMemo(() => summarizeMeasures(filtered, hand === 'all' ? 'both' : hand), [filtered, hand]);
  const minutes = history.reduce((total, run) => total + (run.activeDays?.reduce((sum, entry) =>
    sum + (entry.day === today ? entry.milliseconds : 0), 0) ?? 0), 0) / 60000;

  useEffect(() => {
    onMeasures(heatmap ? bars : []);
  }, [bars, heatmap, onMeasures]);

  useEffect(() => {
    const update = () => setToday(localPracticeDay(Date.now()));
    const timer = window.setInterval(update, 30_000);
    window.addEventListener('focus', update);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', update);
    };
  }, []);

  return (
    <details className="rounded-xl border border-slate-200 bg-white p-3 dark:border-[#232b3d] dark:bg-[#11151e]">
      <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold">Practice progress</summary>
      <div className="grid gap-4">
        <div className="flex flex-wrap gap-2">
          <label className="grid gap-1 text-xs">From date<input type="date" className={control} value={startDate} onChange={event => setStartDate(event.target.value)} /></label>
          <label className="grid gap-1 text-xs">Practice hands
            <select className={control} value={hand} onChange={event => setHand(event.target.value as HandFilter | 'all')}>
              <option value="all">All hands</option><option value="both">Both hands</option><option value="rh">Right hand</option><option value="lh">Left hand</option>
            </select>
          </label>
          <label className="grid gap-1 text-xs">Minimum speed (%)
            <input type="number" className={`${control} w-24`} min={40} max={125} value={minimumSpeed} onChange={event => setMinimumSpeed(event.target.value)} />
          </label>
          <label className="grid gap-1 text-xs">Minimum accuracy (%)
            <input type="number" className={`${control} w-24`} min={0} max={100} value={minimumAccuracy} onChange={event => setMinimumAccuracy(event.target.value)} />
          </label>
          <label className="grid gap-1 text-xs">Completion
            <select className={control} value={completion} onChange={event => setCompletion(event.target.value)}>
              <option>All</option><option>Completed</option><option>Partial</option><option>Unspecified</option>
            </select>
          </label>
        </div>
        <p role="status" className="text-sm">{filtered.length} {filtered.length === 1 ? 'pass' : 'passes'} · {filtered.filter(run => completionLabel(run) === 'Completed').length} completed</p>
        <p className="text-xs text-slate-700 dark:text-slate-300">
          The latest {DETAILED_PASSES_PER_PIECE} passes per piece keep individual events. Older summaries retain speed, accuracy, and available measure counts.
        </p>
        {filtered.length > 0 && (
          <div className="max-w-full overflow-auto">
            <table className="w-full min-w-[27rem] text-left text-sm">
              <caption className="sr-only">Practice passes</caption>
              <thead><tr><th scope="col">Date</th><th scope="col">Hands</th><th scope="col">Speed</th><th scope="col">Accuracy</th><th scope="col">Completion</th></tr></thead>
              <tbody>
                {filtered.slice(0, visibleRows).map(run => (
                  <tr key={run.id} className="border-t border-slate-200 dark:border-slate-700">
                    <td className="min-h-10 py-2">{new Date(run.completedAt).toLocaleDateString()}</td>
                    <td>{run.handFilter === 'rh' ? 'Right' : run.handFilter === 'lh' ? 'Left' : 'Both'}</td>
                    <td>{Math.round(run.tempoScale * 100)}%</td>
                    <td>{run.accuracyPct}%</td><td>{completionLabel(run)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {visibleRows < filtered.length && (
              <button type="button" className="min-h-11 text-sm underline" onClick={() => setVisibleRows(value => value + 20)}>
                Show older passes
              </button>
            )}
          </div>
        )}
        <div>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={heatmap} onChange={event => onHeatmap(event.target.checked)} />
            Show measure heatmap on score
          </label>
          {filtered.length > 0 && bars.length === 0 && <p className="text-xs">Measure summaries are unavailable for these passes.</p>}
          {bars.length > 0 && (
            <ul aria-label="Practice by measure" className="grid gap-1 sm:grid-cols-2">
              {bars.map(bar => (
                <li key={bar.measure}>
                  <button
                    type="button"
                    disabled={isPracticing}
                    className={`${control} w-full text-left disabled:opacity-60`}
                    onClick={() => onReview({
                      measure: bar.measure,
                      events: filtered.flatMap(run => run.errors.filter(error => error.measure === bar.measure &&
                        (hand === 'all' || hand === 'both' || error.hand === hand))),
                    })}
                  >
                    <strong>Measure {bar.measure} · {practiceMeasureAccuracy(bar)}%</strong>
                    <span className="block text-xs">{bar.correct} correct · {bar.missed} missed · {bar.wrong} wrong · {bar.timing} timing</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="grid gap-2">
          <label className="flex flex-wrap items-center gap-2 text-sm">
            Daily practice goal (minutes)
            <input type="number" min={1} max={480} placeholder="Off" value={goal} className={`${control} w-24`}
              onChange={(event) => {
                const value = event.target.value;
                setGoal(value);
                try {
                  if (value && event.target.validity.valid) localStorage.setItem(dailyGoalKey, value);
                  else localStorage.removeItem(dailyGoalKey);
                } catch { /* Keep the goal for this session. */ }
              }}
            />
          </label>
          <p className="text-sm">Today · {minutes.toFixed(1)} active minutes saved</p>
          {Number(goal) > 0 && (
            <progress className="w-full max-w-sm" value={Math.min(minutes, Number(goal))} max={Number(goal)} aria-label="Daily practice goal progress" />
          )}
        </div>
      </div>
    </details>
  );
}
