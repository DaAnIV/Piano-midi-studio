import { useId, type ReactNode } from 'react';

export function SegmentedRadioGroup<T extends string>({
  label, options, value, onChange,
}: {
  label: string;
  options: readonly { id: T; label: ReactNode; title?: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  const name = useId();
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1 text-xs font-semibold">{label}</legend>
      <div className="inline-flex max-w-full flex-wrap gap-0.5 rounded-xl border border-slate-300 bg-slate-100 p-0.5 dark:border-[#2a3347] dark:bg-[#0d1017]">
        {options.map((option) => (
          <label key={option.id} title={option.title} className="min-w-0 cursor-pointer">
            <input
              type="radio"
              name={name}
              checked={value === option.id}
              onChange={() => onChange(option.id)}
              className="peer sr-only"
            />
            <span className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-transparent px-2.5 py-1 text-xs font-medium text-slate-700 peer-checked:border-sky-400 peer-checked:bg-white peer-checked:text-sky-800 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-sky-500 forced-colors:peer-checked:border-[Highlight] dark:text-slate-200 dark:peer-checked:bg-[#182032] dark:peer-checked:text-sky-200">
              {option.label}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
