import type { MeasureReview } from './PracticeProgressPanel';
import { groupPracticeErrors } from '../utils/practiceErrorGroups';
import { useMemo, useState } from 'react';
import { Repeat, Trash2 } from 'lucide-react';
import type {
  PracticeRunRecord,
  TrainingError,
  TrainingErrorKind,
} from '../types/training';
import { summarizePracticeSession } from '../utils/practiceGrading';
import { midiToNoteName } from '../utils/midiProtocol';

interface TrainingReportPanelProps {
  lastRunReport: PracticeRunRecord | null;
  liveErrors: TrainingError[];
  isPracticing: boolean;
  pieceHistory: PracticeRunRecord[];
  measureReview?: MeasureReview | null;
  onClearMeasureReview?: () => void;
  onLoopProblemMeasures: (startMeasure: number, endMeasure: number) => void;
  onClearHistory: () => void;
}

type ErrorFilter = 'all' | 'wrong-note' | 'missed-note' | 'timing';

function formatRunDate(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function describeErrorKind(kind: TrainingErrorKind): { label: string; colorClass: string } {
  switch (kind) {
    case 'wrong-note':
      return {
        label: '× Wrong Note',
        colorClass: 'text-rose-700 dark:text-rose-400',
      };
    case 'missed-note':
      return {
        label: '− Missed',
        colorClass: 'text-rose-700 dark:text-rose-400',
      };
    case 'early':
      return {
        label: '◂ Early',
        colorClass: 'text-amber-700 dark:text-amber-400',
      };
    case 'late':
      return {
        label: '▸ Late',
        colorClass: 'text-amber-700 dark:text-amber-400',
      };
  }
}

export function TrainingReportPanel({
  lastRunReport,
  liveErrors,
  isPracticing,
  pieceHistory,
  measureReview,
  onClearMeasureReview,
  onLoopProblemMeasures,
  onClearHistory,
}: TrainingReportPanelProps) {
  const [selectedHistoryId, setSelectedHistoryId] = useState<string | null>(null);
  const [errorFilter, setErrorFilter] = useState<ErrorFilter>('all');

  const inspectedRun = useMemo(() => {
    if (selectedHistoryId) {
      const found = pieceHistory.find((r) => r.id === selectedHistoryId);
      if (found) return found;
    }
    return lastRunReport ?? pieceHistory[0] ?? null;
  }, [lastRunReport, pieceHistory, selectedHistoryId]);

  const sessions = useMemo(() => {
    const groups = new Map<string, PracticeRunRecord[]>();
    for (const run of pieceHistory) {
      const id = run.guidedPracticeId ?? run.sessionId ?? run.id;
      const group = groups.get(id);
      if (group) group.push(run);
      else groups.set(id, [run]);
    }
    return [...groups.values()];
  }, [pieceHistory]);
  const attempted = inspectedRun
    ? (inspectedRun.attemptedNotes ?? inspectedRun.correctNotes + inspectedRun.missedNotes + inspectedRun.timingErrors)
    : 0;
  const finished = inspectedRun?.finishReason === 'completed' || inspectedRun?.finishReason === 'loop';
  const summary = inspectedRun?.sessionId
    ? summarizePracticeSession(pieceHistory.filter((run) => run.sessionId === inspectedRun.sessionId))
    : null;

  const activeErrors = isPracticing ? liveErrors : measureReview?.events ?? inspectedRun?.errors ?? [];

  const filteredErrors = useMemo(() => {
    if (errorFilter === 'all') return activeErrors;
    if (errorFilter === 'timing') {
      return activeErrors.filter((e) => e.kind === 'early' || e.kind === 'late');
    }
    return activeErrors.filter((e) => e.kind === errorFilter);
  }, [activeErrors, errorFilter]);

  const errorGroups = useMemo(() => groupPracticeErrors(filteredErrors), [filteredErrors]);

  // Rank problem measures to power one-tap "Loop Problem Measures"
  const problemMeasures = useMemo(() => {
    const counts = new Map<number, number>();
    for (const err of activeErrors) {
      counts.set(err.measure, (counts.get(err.measure) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([measure, count]) => ({ measure, count }))
      .sort((a, b) => b.count - a.count || a.measure - b.measure)
      .slice(0, 6);
  }, [activeErrors]);

  const suggestedLoop = useMemo(() => {
    if (problemMeasures.length === 0) return null;
    const worst = problemMeasures[0].measure;
    const start = Math.max(1, worst - 1);
    const end = worst + 1;
    return { start, end, worst };
  }, [problemMeasures]);

  return (
    <section
      aria-label="Practice error breakdown and history"
      className="grid grid-cols-1 gap-5 lg:grid-cols-12"
    >
      {/* Left 7 Cols: Error Breakdown & Problem Measures */}
      <div className="flex flex-col rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5 lg:col-span-7 dark:border-[#232b3d] dark:bg-[#11151e] dark:shadow-none">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {isPracticing ? 'Live Error Log' : 'Error Breakdown'}
          </h2>

          {inspectedRun && !isPracticing && (
            <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
              {inspectedRun.mode === 'wait' ? 'Wait Mode' : 'Tempo Mode'} ·{' '}
              {inspectedRun.finishReason && <>{finished ? 'Completed passage' : 'Partial attempt'} · </>}
              M{inspectedRun.measureStart}{inspectedRun.measureEnd !== inspectedRun.measureStart && `–${inspectedRun.measureEnd}`} ·{' '}
              Speed {inspectedRun.startTempoScale !== undefined &&
                inspectedRun.startTempoScale !== inspectedRun.tempoScale &&
                `${Math.round(inspectedRun.startTempoScale * 100)}% → `}
              {Math.round(inspectedRun.tempoScale * 100)}%
            </span>
          )}
        </div>

        {/* Summary KPI Strip */}
        {inspectedRun && !isPracticing && (
          <div className="mb-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 dark:border-[#232b3d] dark:bg-[#0d1017]">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Progress</div>
              <div className="mt-0.5 font-mono text-lg font-bold tabular-nums">
                {attempted}/{inspectedRun.totalExpectedNotes}
              </div>
              <progress
                className="block w-full accent-sky-600"
                aria-label="Attempted targets"
                value={attempted}
                max={Math.max(1, inspectedRun.totalExpectedNotes)}
              />
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 dark:border-[#232b3d] dark:bg-[#0d1017]">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                {inspectedRun.attemptedNotes === undefined ? 'Saved Accuracy' : 'Attempted Accuracy'}
              </div>
              <div
                className={`mt-0.5 font-mono text-lg font-bold tabular-nums ${
                  inspectedRun.accuracyPct >= 90
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : inspectedRun.accuracyPct >= 70
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-rose-700 dark:text-rose-400'
                }`}
              >
                {inspectedRun.accuracyPct}%
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 dark:border-[#232b3d] dark:bg-[#0d1017]">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Exact Hits
              </div>
              <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-slate-900 dark:text-slate-100">
                {inspectedRun.correctNotes}/{attempted}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 dark:border-[#232b3d] dark:bg-[#0d1017]">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Wrong / Missed
              </div>
              <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-rose-700 dark:text-rose-400">
                {inspectedRun.wrongNotes} / {inspectedRun.missedNotes}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 dark:border-[#232b3d] dark:bg-[#0d1017]">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Timing Offsets
              </div>
              <div className="mt-0.5 font-mono text-lg font-bold tabular-nums text-amber-700 dark:text-amber-400">
                {inspectedRun.timingErrors}
              </div>
            </div>
          </div>
        )}

        {summary && summary.count > 1 && !isPracticing && (
          <p className="mb-4 text-xs tabular-nums">
            {summary.count} completed passes · Last {summary.last}% · Best {summary.best}% · Average {summary.average}%
          </p>
        )}

        {/* Problem Measures Action Strip */}
        {suggestedLoop && problemMeasures.length > 0 && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-sky-200 bg-sky-50/70 px-3.5 py-2.5 dark:border-sky-500/35 dark:bg-sky-500/10">
            <div className="text-xs text-slate-700 dark:text-slate-300">
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                Hotspot Measures:{' '}
              </span>
              {problemMeasures.map((pm, idx) => (
                <span key={pm.measure} className="font-mono tabular-nums">
                  {idx > 0 ? ' · ' : ''}M{pm.measure} ({pm.count})
                </span>
              ))}
            </div>

            <button
              type="button"
              onClick={() => onLoopProblemMeasures(suggestedLoop.start, suggestedLoop.end)}
              className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-sky-600 bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-sky-500"
            >
              <Repeat className="h-3.5 w-3.5" aria-hidden="true" />
              Loop M{suggestedLoop.start}–M{suggestedLoop.end}
            </button>
          </div>
        )}

        {/* Error Type Filter */}
        {activeErrors.length > 0 && (
          <div
            role="group"
            aria-label="Filter recorded errors"
            className="mb-3 flex flex-wrap items-center gap-1.5"
          >
            {(
              [
                ['all', `All (${activeErrors.length})`],
                [
                  'wrong-note',
                  `Wrong (${activeErrors.filter((e) => e.kind === 'wrong-note').length})`,
                ],
                [
                  'missed-note',
                  `Missed (${activeErrors.filter((e) => e.kind === 'missed-note').length})`,
                ],
                [
                  'timing',
                  `Timing (${
                    activeErrors.filter((e) => e.kind === 'early' || e.kind === 'late').length
                  })`,
                ],
              ] as Array<[ErrorFilter, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setErrorFilter(id)}
                className={`min-h-[34px] whitespace-nowrap rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                  errorFilter === id
                    ? 'border-sky-400 bg-sky-50 text-sky-800 dark:border-sky-500/50 dark:bg-sky-500/15 dark:text-sky-200'
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:text-slate-900 dark:border-[#232b3d] dark:bg-[#0d1017] dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {!isPracticing && measureReview && (
          <div className="mb-2 flex flex-wrap items-center gap-2 text-sm">
            <span>Review measure {measureReview.measure}</span>
            <button type="button" className="min-h-11 text-xs underline" onClick={onClearMeasureReview}>Clear measure review</button>
          </div>
        )}
        {inspectedRun?.detailsPruned && !measureReview && (
          <p className="mb-2 text-xs">This pass retains its summary. The individual events have expired.</p>
        )}
        {/* Recorded Error List */}
        {filteredErrors.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 p-4 text-xs text-slate-500 dark:border-[#232b3d] dark:bg-[#0d1017]/60 dark:text-slate-400">
            {isPracticing
              ? 'Clean run so far — no errors recorded.'
              : measureReview ? 'No individual error events are available for this measure.'
              : inspectedRun?.detailsPruned ? 'Only summary data is available for this pass.'
              : inspectedRun
                ? activeErrors.length === 0
                  ? (finished ? 'No errors in this completed passage.' : 'No errors on the notes attempted.')
                  : 'No errors match this filter.'
                : 'Start practicing on your MIDI piano or touch keys to record pitch, missed-note, and timing errors here.'}
          </div>
        ) : (
          <div className="studio-scroll max-h-64 divide-y divide-slate-200 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50/50 dark:divide-[#1f2636] dark:border-[#232b3d] dark:bg-[#0d1017]">
            {errorGroups.toReversed().map((group) => (
              <details key={group.key} className="px-3 py-2">
                <summary className="min-h-10 cursor-pointer py-1 text-sm">
                  <span className="font-semibold">Measure {group.measure} · Beat {group.beat}</span>
                  <span className="ml-2 text-xs text-slate-700 dark:text-slate-300">
                    {group.events.length} {group.events.length === 1 ? 'event' : 'events'}
                  </span>
                  {group.expected.size > 0 && (
                    <span className="ml-2 text-xs text-sky-800 dark:text-sky-200">
                      Expected {[...group.expected].map(midiToNoteName).join(' + ')}
                    </span>
                  )}
                  {group.played.size > 0 && (
                    <span className="ml-2 text-xs text-slate-700 dark:text-slate-300">
                      Played {[...group.played].map(midiToNoteName).join(' + ')}
                    </span>
                  )}
                </summary>
                <ul className="grid gap-1 pb-1 pl-3 text-xs">
                  {group.events.map((error) => {
                    const meta = describeErrorKind(error.kind);
                    const timing = error.timingDeltaMs;
                    return (
                      <li key={error.id} className="flex flex-wrap items-baseline gap-2">
                        <span className={`font-semibold ${meta.colorClass}`}>{meta.label}</span>
                        {error.expectedMidi.length > 0 && (
                          <span>Expected {error.expectedMidi.map(midiToNoteName).join(' + ')}</span>
                        )}
                        {error.playedMidi !== undefined && <span>Played {midiToNoteName(error.playedMidi)}</span>}
                        {timing !== undefined && (
                          <span className="font-mono tabular-nums">{timing > 0 ? '+' : ''}{timing} ms</span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </details>
            ))}
          </div>
        )}
      </div>

      {/* Right 5 Cols: Practice History for Active Piece */}
      <div className="flex flex-col rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5 lg:col-span-5 dark:border-[#232b3d] dark:bg-[#11151e] dark:shadow-none">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Practice History ({pieceHistory.length})
          </h2>

          {pieceHistory.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setSelectedHistoryId(null);
                onClearHistory();
              }}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2 text-xs font-medium text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-300"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Clear
            </button>
          )}
        </div>

        {pieceHistory.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 p-4 text-xs leading-relaxed text-slate-500 dark:border-[#232b3d] dark:bg-[#0d1017]/60 dark:text-slate-400">
            Graded attempts and completed loop passes appear here.
          </div>
        ) : (
          <div className="studio-scroll flex max-h-72 flex-col gap-2 overflow-y-auto pr-0.5">
            {sessions.map((session) => (
              <div key={session[0].guidedPracticeId ?? session[0].sessionId ?? session[0].id} className="flex flex-col gap-1.5">
                {session.length > 1 && (
                  <p className="px-1 text-xs font-medium">{session[0].guidedPracticeId ? 'Guided practice' : 'Session'} · {formatRunDate(session.at(-1)!.completedAt)}</p>
                )}
                {session.map((run) => {
                  const isSelected = inspectedRun?.id === run.id && !isPracticing;
                  return (
                    <button
                      key={run.id}
                      type="button"
                      onClick={() => setSelectedHistoryId(run.id)}
                      className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors ${
                        isSelected
                          ? 'border-sky-400 bg-sky-50/80 dark:border-sky-500/60 dark:bg-sky-500/15'
                          : 'border-slate-200 bg-slate-50/60 hover:border-slate-300 dark:border-[#232b3d] dark:bg-[#0d1017] dark:hover:border-slate-600'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {run.mode === 'wait' ? 'Wait Mode' : 'Tempo Mode'} ·{' '}
                          {run.handFilter === 'both'
                            ? 'Both Hands'
                            : run.handFilter === 'rh'
                              ? 'Right Hand'
                              : 'Left Hand'}
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                          {session.length > 1 && !run.guidedPracticeId ? `Pass ${run.passNumber}` : formatRunDate(run.completedAt)} ·{' '}
                          Speed {Math.round(run.tempoScale * 100)}% · M{run.measureStart}
                          {run.measureEnd !== run.measureStart && `–${run.measureEnd}`}
                          {run.guidedTargetPct !== undefined && ` · ${run.guidedTargetPct}% target`}
                          {(run.finishReason === 'stopped' || run.finishReason === 'interrupted') && ' · Partial'}
                        </div>
                      </div>

                      <div className="shrink-0 text-right font-mono tabular-nums">
                        <div
                          className={`text-sm font-bold ${
                            run.accuracyPct >= 90
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : run.accuracyPct >= 70
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-rose-700 dark:text-rose-400'
                          }`}
                        >
                          {run.accuracyPct}%
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {run.detailsPruned ? 'Summary' : `${run.errors.length} ${run.errors.length === 1 ? 'err' : 'errs'}`}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
