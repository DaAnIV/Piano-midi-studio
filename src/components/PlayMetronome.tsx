import { useEffect, useRef, useState } from 'react';
import { startMetronome } from '../utils/metronome';

interface PlayMetronomeProps {
  audioReady: boolean;
  onEnableAudio: () => void;
  onClickBeat: (accent: boolean, deadline: number) => void | (() => void);
}

export function PlayMetronome({ audioReady, onEnableAudio, onClickBeat }: PlayMetronomeProps) {
  const [enabled, setEnabled] = useState(false);
  const bpm = useRef(100);
  const beats = useRef(4);
  const pulse = useRef<ReturnType<typeof startMetronome> | null>(null);

  useEffect(() => {
    if (!enabled || !audioReady) return;
    const metronome = startMetronome(bpm.current, beats.current, onClickBeat);
    pulse.current = metronome;
    return () => {
      metronome.stop();
      pulse.current = null;
    };
  }, [audioReady, enabled, onClickBeat]);

  useEffect(() => {
    const stopWhenHidden = () => {
      if (document.hidden) setEnabled(false);
    };
    const stopOnInterruption = () => setEnabled(false);
    document.addEventListener('visibilitychange', stopWhenHidden);
    window.addEventListener('studio-native-suspend', stopOnInterruption);
    return () => {
      document.removeEventListener('visibilitychange', stopWhenHidden);
      window.removeEventListener('studio-native-suspend', stopOnInterruption);
    };
  }, []);

  const setTempo = (value: number) => {
    bpm.current = value;
    pulse.current?.setTempo(value);
  };

  const control = 'min-h-11 rounded-lg border border-slate-300 bg-white px-2 dark:border-slate-700 dark:bg-slate-950';
  return (
    <section aria-label="Metronome" className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-slate-200 bg-white p-2.5 text-sm dark:border-[#232b3d] dark:bg-[#11151e]">
      <button
        type="button"
        onClick={() => {
          if (!enabled) onEnableAudio();
          setEnabled(!enabled);
        }}
        className={`${control} px-3 font-semibold ${enabled ? 'text-sky-700 dark:text-sky-300' : ''}`}
      >
        {enabled ? 'Stop metronome' : 'Start metronome'}
      </button>
      <label className="inline-flex items-center gap-1.5">
        BPM
        <input
          type="number"
          min={30}
          max={300}
          step={1}
          defaultValue={bpm.current}
          onChange={(event) => {
            const value = event.currentTarget.valueAsNumber;
            if (value >= 30 && value <= 300) setTempo(Math.round(value));
          }}
          onBlur={({ currentTarget }) => {
            const proposed = currentTarget.valueAsNumber;
            const value = Number.isFinite(proposed) ? Math.min(300, Math.max(30, Math.round(proposed))) : bpm.current;
            currentTarget.value = String(value);
            if (value !== bpm.current) setTempo(value);
          }}
          className={`${control} w-20 tabular-nums`}
        />
      </label>
      <div className="inline-flex items-center gap-1.5">
        <label htmlFor="play-meter">Meter</label>
        <select
          id="play-meter"
          defaultValue="4"
          onChange={(event) => {
            beats.current = Number(event.currentTarget.value);
            pulse.current?.setMeter(beats.current);
          }}
          className={control}
        >
          <option value="2">2/4</option>
          <option value="3">3/4</option>
          <option value="4">4/4</option>
          <option value="6">6/8</option>
          <option value="9">9/8</option>
        </select>
      </div>
    </section>
  );
}
