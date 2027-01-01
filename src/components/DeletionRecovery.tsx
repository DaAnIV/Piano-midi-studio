import type { PendingDeletion } from '../hooks/useDeletionQueue';

interface DeletionRecoveryProps {
  upcoming: PendingDeletion[];
  undo: (key: string) => void;
  focus: (key: string) => void;
  blur: (key: string) => void;
}

function removalMessage(entry: PendingDeletion) {
  const item = entry.kind === 'history'
    ? `Cleared history for ${entry.label}`
    : `Removed ${entry.label}`;
  if (entry.runCount === undefined) return item;
  return `${item} · ${entry.runCount} practice ${entry.runCount === 1 ? 'run' : 'runs'}`;
}

export function DeletionRecovery({ upcoming, undo, focus, blur }: DeletionRecoveryProps) {
  const latest = upcoming.at(-1);
  return (
    <>
      <p role="status" className="sr-only">
        {latest && `${removalMessage(latest)}. Undo available.`}
      </p>
      {upcoming.length > 0 && (
        <section aria-label="Pending removals" className="grid gap-2">
          {upcoming.map((entry) => (
            <div key={entry.key} className="flex flex-wrap items-center justify-between gap-x-3 rounded-xl border border-slate-300 bg-white px-3 py-1 text-sm dark:border-slate-700 dark:bg-[#11151e]">
              <p className="min-w-0 break-words">{removalMessage(entry)}</p>
              <button
                type="button"
                aria-label={`Undo removal of ${entry.kind === 'history' ? `history for ${entry.label}` : entry.label}`}
                onClick={() => undo(entry.key)}
                onFocus={() => focus(entry.key)}
                onBlur={() => blur(entry.key)}
                className="min-h-11 rounded-lg px-3 font-semibold text-sky-700 hover:bg-sky-50 focus-visible:outline-2 focus-visible:outline-sky-600 dark:text-sky-300 dark:hover:bg-sky-950"
              >
                Undo
              </button>
            </div>
          ))}
        </section>
      )}
    </>
  );
}
