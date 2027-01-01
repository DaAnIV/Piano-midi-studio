import type { PracticeMode } from '../types/training';

export function PracticeToolbar({ mode, onChangeMode }: {
  mode: PracticeMode;
  onChangeMode: (mode: PracticeMode) => void;
}) {
  return (
    <div
      role="group"
      aria-label="Practice tracking mode"
      className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-[#232b3d] dark:bg-[#0d1017]"
    >
      {(
        [
          ['wait', 'Wait Mode'],
          ['tempo', 'Tempo Mode'],
        ] as Array<[PracticeMode, string]>
      ).map(([id, label]) => {
        const active = mode === id;
        return (
          <button
            key={id}
            type="button"
            aria-pressed={active}
            onClick={() => onChangeMode(id)}
            className={`min-h-[38px] whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              active
                ? 'bg-white text-sky-700 shadow-xs dark:bg-sky-500/20 dark:text-sky-200 dark:shadow-none'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}
