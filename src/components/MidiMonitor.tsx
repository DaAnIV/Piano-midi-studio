import { ChevronDown, Trash2 } from 'lucide-react';
import type { MidiLogEntry } from '../types/midi';

interface MidiMonitorProps {
  logs: MidiLogEntry[];
  onClearLogs: () => void;
}

export function MidiMonitor({ logs, onClearLogs }: MidiMonitorProps) {
  return (
    <section
      aria-label="Live MIDI event monitor"
      className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:px-5 dark:border-[#232b3d] dark:bg-[#11151e] dark:shadow-none"
    >
      <details className="group">
        <summary className="flex min-h-[40px] cursor-pointer list-none items-center justify-between gap-2 text-xs font-semibold text-slate-700 hover:text-slate-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 dark:text-slate-300 dark:hover:text-white [&::-webkit-details-marker]:hidden">
          <span className="inline-flex items-center gap-2">
            <ChevronDown
              className="h-4 w-4 text-slate-500 transition-transform group-open:rotate-180 dark:text-slate-400"
              aria-hidden="true"
            />
            Live MIDI Event Monitor
            <span className="font-mono text-[11px] font-normal tabular-nums text-slate-500">
              ({logs.length} events)
            </span>
          </span>
        </summary>

        <div className="mt-2.5 flex flex-col gap-2">
          {logs.length > 0 && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClearLogs}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg px-2 text-xs font-medium text-slate-500 hover:text-slate-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 dark:text-slate-400 dark:hover:text-slate-200"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Clear Log
              </button>
            </div>
          )}

          <div className="studio-scroll h-40 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] leading-relaxed dark:border-[#1f2636] dark:bg-[#07090e]">
            {logs.length === 0 ? (
              <div className="text-slate-500">Waiting for MIDI input…</div>
            ) : (
              logs.toReversed().map((entry) => {
                const srcClass =
                  entry.source === 'keys'
                    ? 'text-sky-600 dark:text-sky-400'
                    : entry.source === 'pedal'
                      ? 'text-violet-600 dark:text-violet-400'
                      : entry.source === 'out'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-slate-500 dark:text-slate-400';

                return (
                  <div key={entry.id} className="truncate whitespace-nowrap">
                    <span className="text-slate-400 dark:text-slate-500">{entry.time}</span>{' '}
                    <span className={`font-semibold uppercase ${srcClass}`}>[{entry.source}]</span>{' '}
                    <span className="text-slate-700 dark:text-slate-300">{entry.message}</span>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </details>
    </section>
  );
}
