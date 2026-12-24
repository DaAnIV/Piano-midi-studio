import { useState } from 'react';
import { ChevronDown, ChevronUp, Trash2 } from 'lucide-react';
import type { MidiLogEntry } from '../types/midi';

interface MidiMonitorProps {
  logs: MidiLogEntry[];
  onClearLogs: () => void;
}

export function MidiMonitor({ logs, onClearLogs }: MidiMonitorProps) {
  const [open, setOpen] = useState(false);

  return (
    <section
      aria-label="Live MIDI event monitor"
      className="rounded-xl border border-[#232b3d] bg-[#11151e] p-4 sm:px-5"
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="inline-flex items-center gap-2 text-xs font-semibold text-slate-300 hover:text-white"
        >
          {open ? (
            <ChevronUp className="h-4 w-4 text-slate-400" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-4 w-4 text-slate-400" aria-hidden="true" />
          )}
          Live MIDI Event Monitor
          <span className="font-mono text-[11px] font-normal tabular-nums text-slate-500">
            ({logs.length} events)
          </span>
        </button>

        {open && logs.length > 0 && (
          <button
            type="button"
            onClick={onClearLogs}
            className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            Clear Log
          </button>
        )}
      </div>

      {open && (
        <div className="studio-scroll mt-3 h-40 overflow-y-auto rounded-lg border border-[#1f2636] bg-[#07090e] p-3 font-mono text-[11px] leading-relaxed">
          {logs.length === 0 ? (
            <div className="text-slate-500">Waiting for MIDI input…</div>
          ) : (
            [...logs].reverse().map((entry) => {
              const srcClass =
                entry.source === 'keys'
                  ? 'text-sky-400'
                  : entry.source === 'pedal'
                    ? 'text-violet-400'
                    : entry.source === 'out'
                      ? 'text-amber-400'
                      : 'text-slate-400';

              return (
                <div key={entry.id} className="truncate whitespace-nowrap">
                  <span className="text-slate-500">{entry.time}</span>{' '}
                  <span className={`font-semibold uppercase ${srcClass}`}>[{entry.source}]</span>{' '}
                  <span className="text-slate-300">{entry.message}</span>
                </div>
              );
            })
          )}
        </div>
      )}
    </section>
  );
}
