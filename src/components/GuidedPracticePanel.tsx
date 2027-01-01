import { useCallback, useEffect, useRef, useState } from 'react';
import type { PracticeRunRecord, PracticeSettings } from '../types/training';
import { guidedPracticeDecision, suggestedPracticeRange, type GuidedRange } from '../utils/guidedPractice';

export interface GuidedPracticeTransport {
  configure: (range: GuidedRange, speed: number, guideId: string, target: number) => void;
  restore: () => void;
  practice: (measure: number) => void;
  stopPractice: (save?: boolean) => void;
  listen: (measure: number) => void;
  stopListening: () => void;
  pause: () => void;
}

interface Exercise {
  id: string;
  range: GuidedRange;
  limit: GuidedRange;
  originalSpeed: number;
  speed: number;
  target: number;
  baseline: PracticeRunRecord | null;
}

const control = 'min-h-11 rounded-lg border border-slate-300 px-3 text-sm font-semibold disabled:opacity-50 dark:border-slate-600';
const field = `${control} w-24 bg-white dark:bg-[#11151e]`;

export function GuidedPracticePanel({
  settings, activeMeasure, totalMeasures, history, lastPass, isPracticing, isListening, isPaused,
  countInBeat, beat, transport, onActive,
}: {
  settings: PracticeSettings;
  activeMeasure: number;
  totalMeasures: number;
  history: PracticeRunRecord[];
  lastPass: PracticeRunRecord | null;
  isPracticing: boolean;
  isListening: boolean;
  isPaused: boolean;
  countInBeat: number;
  beat: number;
  transport: GuidedPracticeTransport;
  onActive: (active: boolean) => void;
}) {
  const [exercise, setExercise] = useState<Exercise | null>(null);
  const [target, setTarget] = useState(90);
  const [from, setFrom] = useState<number | null>(null);
  const [until, setUntil] = useState<number | null>(null);
  const [feedback, setFeedback] = useState('');
  const [readyForNext, setReadyForNext] = useState(false);
  const [retry, setRetry] = useState<Exercise | null>(null);
  const [lastDecision, setLastDecision] = useState<PracticeRunRecord | null>(null);
  const processed = useRef<string | null>(null);
  const attempted = useRef(false);
  const latest = useRef(transport);
  latest.current = transport;
  const limit = settings.sectionEnabled
    ? { start: settings.loopStartMeasure, end: settings.loopEndMeasure }
    : { start: 1, end: totalMeasures };
  const suggestion = suggestedPracticeRange(history.filter(run => run.handFilter === settings.handFilter), activeMeasure, limit);
  const start = from ?? suggestion.start;
  const end = until ?? Math.max(start, Math.min(limit.end, start + 3));

  useEffect(() => () => latest.current.restore(), []);

  const startAttempt = useCallback((plan: Exercise) => {
    const controls = latest.current;
    if (isListening) controls.stopListening();
    controls.configure(plan.range, plan.speed, plan.id, plan.target);
    setRetry(null);
    setReadyForNext(false);
    attempted.current = true;
    controls.practice(plan.range.start);
  }, [isListening]);

  useEffect(() => {
    if (!retry || isPracticing || isListening) return;
    const timer = window.setTimeout(() => startAttempt(retry), 1250);
    return () => window.clearTimeout(timer);
  }, [isListening, isPracticing, retry, startAttempt]);

  useEffect(() => {
    if (!exercise || isPracticing || !lastPass || lastPass.guidedPracticeId !== exercise.id || processed.current === lastPass.id) return;
    processed.current = lastPass.id;
    attempted.current = false;
    setLastDecision(lastPass);
    const accuracy = `${lastPass.accuracyPct}% at ${Math.round(lastPass.tempoScale * 100)}% speed`;
    if (lastPass.finishReason !== 'completed') {
      setFeedback(`Partial attempt · ${accuracy}. Resume this passage when ready.`);
      return;
    }
    const decision = guidedPracticeDecision(lastPass.accuracyPct, exercise.target, exercise.speed, exercise.originalSpeed);
    if (decision.decision === 'next') {
      setReadyForNext(true);
      setFeedback(`${accuracy}. Target reached at your original speed.`);
    } else {
      const next = { ...exercise, speed: decision.speed };
      setExercise(next);
      setRetry(next);
      setFeedback(`${accuracy}. Repeating at ${Math.round(decision.speed * 100)}% speed.`);
    }
  }, [exercise, isPracticing, lastPass]);

  function finish() {
    setRetry(null);
    setExercise(null);
    setFeedback('');
    setReadyForNext(false);
    setLastDecision(null);
    processed.current = null;
    onActive(false);
    transport.restore();
  }

  if (!exercise) {
    return (
      <details className="rounded-xl border border-slate-200 bg-white px-3 py-1 dark:border-[#232b3d] dark:bg-[#11151e]">
        <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold">Guided practice</summary>
        <p className="text-sm">Practice a short passage at an adjustable accuracy target. The next pass changes speed based on your result.</p>
        <form className="flex flex-wrap items-end gap-2 py-2" onSubmit={event => {
          event.preventDefault();
          if (isPracticing || isListening || start > end) return;
          const baseline = history.find(run => run.handFilter === settings.handFilter &&
            run.measureStart <= start && run.measureEnd >= end) ?? null;
          const plan = {
            id: crypto.randomUUID(), range: { start, end }, limit,
            originalSpeed: settings.tempoScale, speed: settings.tempoScale, target, baseline,
          };
          transport.configure(plan.range, plan.speed, plan.id, plan.target);
          onActive(true);
          setExercise(plan);
        }}>
          <label className="grid text-xs">First measure
            <input className={field} type="number" min={limit.start} max={limit.end} value={start}
              onChange={event => { setFrom(Number(event.target.value)); setUntil(null); }} />
          </label>
          <label className="grid text-xs">Last measure
            <input className={field} type="number" min={start} max={Math.min(limit.end, start + 3)} value={end}
              onChange={event => setUntil(Number(event.target.value))} />
          </label>
          <label className="grid text-xs">Accuracy target (%)
            <input className={field} type="number" min={40} max={100} value={target} onChange={event => setTarget(Number(event.target.value))} />
          </label>
          <button type="submit" className={control} disabled={isPracticing || isListening}>Set guided section</button>
        </form>
      </details>
    );
  }

  const { range, speed, baseline } = exercise;
  return (
    <section aria-label="Guided practice transport" className="rounded-xl border border-sky-300 bg-white p-3 dark:border-sky-900 dark:bg-[#11151e]">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-sm font-semibold">Guided practice · {range.start === range.end ? `Measure ${range.start}` : `Measures ${range.start}–${range.end}`}</h2>
        <span className="text-sm">{Math.round(speed * 100)}% speed · {exercise.target}% target</span>
      </div>
      {baseline && <p className="mt-1 text-xs">Previous passage · {baseline.accuracyPct}% accuracy at {Math.round(baseline.tempoScale * 100)}% speed</p>}
      {lastDecision && <p className="mt-1 text-xs">Latest guided pass · {lastDecision.accuracyPct}% accuracy at {Math.round(lastDecision.tempoScale * 100)}% speed</p>}
      <p role="status" className="mt-1 text-sm">{isPracticing
        ? countInBeat > 0 ? `Count-in: ${countInBeat}` : `Measure ${activeMeasure} · Beat ${beat}`
        : feedback}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        <button className={control} type="button" onClick={() => {
          setRetry(null);
          if (isListening) transport.stopListening();
          else {
            transport.configure(range, speed, exercise.id, exercise.target);
            transport.listen(range.start);
          }
        }} disabled={isPracticing}>{isListening ? 'Stop preview' : 'Listen to section'}</button>
        {isPracticing ? (
          <>
            <button type="button" className={control} onClick={transport.pause}>{isPaused ? 'Resume guided practice' : 'Pause guided practice'}</button>
            <button type="button" className={control} onClick={() => transport.stopPractice(true)}>Stop guided attempt</button>
          </>
        ) : (
          <button type="button" className={control} onClick={() => startAttempt(exercise)}>
            {attempted.current || lastDecision ? 'Practice again' : 'Practice section'}
          </button>
        )}
        {retry && <button type="button" className={control} onClick={() => setRetry(null)}>Hold next attempt</button>}
        {!isPracticing && readyForNext && range.end < exercise.limit.end && (
          <button type="button" className={control} onClick={() => {
            const nextRange = { start: range.end + 1, end: Math.min(exercise.limit.end, range.end + 4) };
            const next = { ...exercise, range: nextRange };
            if (isListening) transport.stopListening();
            transport.configure(nextRange, speed, exercise.id, exercise.target);
            setExercise(next);
            setReadyForNext(false);
            setFeedback('');
          }}>Next section</button>
        )}
        <button type="button" className={control} onClick={finish}>Return to manual practice</button>
      </div>
    </section>
  );
}
