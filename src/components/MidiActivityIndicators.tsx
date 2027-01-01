import type { MidiActivity } from '../types/midi';

const indicators = [
  { id: 'keys', label: 'Keys In', active: 'text-sky-700 dark:text-sky-300' },
  { id: 'pedal', label: 'Pedal In', active: 'text-violet-700 dark:text-violet-300' },
  { id: 'out', label: 'MIDI Out', active: 'text-amber-700 dark:text-amber-300' },
] as const;

export function MidiActivityIndicators({ activity }: { activity: MidiActivity }) {
  return (
    <div role="group" aria-label="MIDI activity" className="flex max-w-full flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-slate-600 dark:text-slate-400">
      {indicators.map(({ id, label, active }) => (
        <span
          key={id}
          data-active={activity[id]}
          className={`inline-flex items-center gap-1.5 whitespace-nowrap ${activity[id] ? active : ''}`}
        >
          <span aria-hidden="true" className={`size-2 shrink-0 rounded-full border border-current ${activity[id] ? 'bg-current' : ''}`} />
          {label}
        </span>
      ))}
    </div>
  );
}
