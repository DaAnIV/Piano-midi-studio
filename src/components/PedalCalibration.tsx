import { useRef, useState } from 'react';
import { resolveConfiguredPedalValue } from '../hooks/useDualPedals';
import type { PedalConfig } from '../types/midi';

interface CalibrationDraft {
  rest: number | null;
  pressed: number | null;
  invert: boolean;
  continuous: boolean;
}

const button = 'min-h-11 rounded-lg border border-slate-300 px-3 text-xs font-semibold enabled:hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:enabled:hover:bg-slate-800';

export function PedalCalibration({
  pedal, raw, effective, halfDamperEnabled, onChange,
}: {
  pedal: PedalConfig;
  raw: number | null;
  effective: number;
  halfDamperEnabled: boolean;
  onChange: (partial: Partial<PedalConfig>) => void;
}) {
  const [draft, setDraft] = useState<CalibrationDraft | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const instructions = useRef<HTMLParagraphElement>(null);
  const calibration = draft && draft.rest !== null && draft.pressed !== null && draft.rest !== draft.pressed
    ? { rest: draft.rest, pressed: draft.pressed }
    : undefined;
  const preview = calibration && draft && raw !== null
    ? resolveConfiguredPedalValue({ ...pedal, calibration, invert: draft.invert, continuous: draft.continuous }, raw, halfDamperEnabled)
    : null;

  function capture(position: 'rest' | 'pressed') {
    if (!draft || raw === null) return;
    const next = { ...draft, [position]: raw };
    if (next.rest !== null && next.pressed !== null && next.rest !== next.pressed) {
      next.invert = next.pressed < next.rest;
    }
    setDraft(next);
  }

  function close() {
    setDraft(null);
    requestAnimationFrame(() => trigger.current?.focus());
  }

  return (
    <section aria-label={`Calibration for ${pedal.label}`} className="mt-2 grid gap-2 border-t border-slate-200 pt-2 text-xs dark:border-slate-700">
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="grid grid-cols-[1fr_auto] items-center gap-x-2">
          <span>Raw MIDI</span>
          <span className="font-mono">{raw ?? 'Waiting for pedal'}</span>
          <meter value={raw ?? 0} min={0} max={127} aria-label={`${pedal.label} raw MIDI value`} className="col-span-2 h-3 w-full" />
        </div>
        <div className="grid grid-cols-[1fr_auto] items-center gap-x-2">
          <span>Effective travel</span>
          <span className="font-mono">{effective}</span>
          <meter value={effective} min={0} max={127} aria-label={`${pedal.label} effective value`} className="col-span-2 h-3 w-full" />
        </div>
      </div>
      {!draft ? (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={button} ref={trigger} onClick={() => {
            setDraft({
              rest: pedal.calibration?.rest ?? null,
              pressed: pedal.calibration?.pressed ?? null,
              invert: pedal.invert,
              continuous: pedal.continuous,
            });
            requestAnimationFrame(() => instructions.current?.focus());
          }}>
            Calibrate {pedal.label}
          </button>
          {pedal.calibration && (
            <button type="button" className={button} onClick={() => {
              onChange({ calibration: undefined, invert: false, continuous: pedal.fn === 'sustain' });
              trigger.current?.focus();
            }}>
              Reset calibration
            </button>
          )}
        </div>
      ) : (
        <div className="grid gap-2">
          <p tabIndex={-1} ref={instructions}>Release the pedal and capture rest. Then press it fully and capture full travel.</p>
          {raw === null && <p>Press and release the connected pedal once to receive its resting value.</p>}
          <div className="flex flex-wrap items-center gap-2">
            <button className={button} type="button" disabled={raw === null} onClick={() => capture('rest')}>
              Capture rest {draft.rest === null ? '' : `(${draft.rest})`}
            </button>
            <button className={button} type="button" disabled={raw === null || draft.rest === null} onClick={() => capture('pressed')}>
              Capture full travel {draft.pressed === null ? '' : `(${draft.pressed})`}
            </button>
          </div>
          {draft.rest !== null && draft.rest === draft.pressed && <p role="status">Rest and full travel need different MIDI values.</p>}
          <div className="flex flex-wrap gap-x-4">
            <label className="flex min-h-11 items-center gap-2">
              <input type="checkbox" checked={draft.invert} onChange={(event) => setDraft({ ...draft, invert: event.target.checked })} />
              Invert polarity
            </label>
            {pedal.fn !== 'sostenuto' && (
              <label className="flex min-h-11 items-center gap-2">
                <input type="checkbox" checked={draft.continuous} onChange={(event) => setDraft({ ...draft, continuous: event.target.checked })} />
                Continuous travel
              </label>
            )}
          </div>
          {pedal.fn === 'sustain' && draft.continuous && !halfDamperEnabled && <p>Enable Half-Damper Sustain to use continuous travel.</p>}
          {preview !== null && (
            <div className="grid grid-cols-[1fr_auto] items-center gap-x-2">
              <span>Preview</span>
              <span className="font-mono">{preview}</span>
              <meter value={preview} min={0} max={127} aria-label={`${pedal.label} preview value`} className="col-span-2 h-3 w-full" />
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} disabled={!calibration} onClick={() => {
              if (!calibration) return;
              onChange({ calibration, invert: draft.invert, continuous: draft.continuous });
              close();
            }}>
              Save calibration
            </button>
            <button type="button" className={button} onClick={close}>Cancel calibration</button>
          </div>
        </div>
      )}
    </section>
  );
}
