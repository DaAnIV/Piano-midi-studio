import { useEffect, useRef, useState } from 'react';
import { LATENCY_TAP_EVENT, summarizeLatency, type LatencyDevice, type LatencyTap } from '../utils/latencyCalibration';

const clickCount = 10;
const warmup = 2;
const interval = 600;
const maxTapDistance = 255;
const action = 'min-h-11 rounded-lg border border-slate-300 px-3 text-sm font-semibold disabled:opacity-50 dark:border-slate-600';

interface CalibrationRun {
  deadlines: number[];
  taps: Map<number, number>;
  timers: number[];
  cancelClicks: Array<() => void>;
}

export interface TimingCalibrationProps {
  device: LatencyDevice | null;
  enableAudio: () => void;
  click: (accent: boolean, deadline: number) => void | (() => void);
  save: (device: LatencyDevice, offset: number | undefined) => boolean;
}

function cancelCalibration(run: CalibrationRun | null) {
  if (!run) return;
  run.timers.forEach(timer => window.clearTimeout(timer));
  run.cancelClicks.forEach(cancel => cancel());
}

export function TimingCalibration({
  device, enableAudio, click, save,
}: TimingCalibrationProps) {
  const [running, setRunning] = useState(false);
  const [beat, setBeat] = useState(0);
  const [samples, setSamples] = useState<number[]>([]);
  const [status, setStatus] = useState('');
  const runRef = useRef<CalibrationRun | null>(null);
  const summary = summarizeLatency(samples);

  function cancel() {
    cancelCalibration(runRef.current);
    runRef.current = null;
    setRunning(false);
  }

  useEffect(() => () => cancelCalibration(runRef.current), []);

  useEffect(() => {
    if (!device) return;
    const tap = (event: Event) => {
      const run = runRef.current;
      if (!run) return;
      const { portId, timestamp } = (event as CustomEvent<LatencyTap>).detail;
      if (device.portId === null ? !portId.startsWith('ble:') : device.portId !== portId) return;
      let closest = -1;
      let delta = Infinity;
      for (let i = warmup; i < run.deadlines.length; i++) {
        const difference = timestamp - run.deadlines[i];
        if (Math.abs(difference) <= maxTapDistance && Math.abs(difference) < Math.abs(delta)) {
          delta = difference;
          closest = i;
        }
      }
      if (closest < 0 || run.taps.has(closest)) return;
      run.taps.set(closest, delta);
      setSamples([...run.taps.values()]);
    };
    document.addEventListener(LATENCY_TAP_EVENT, tap);
    return () => document.removeEventListener(LATENCY_TAP_EVENT, tap);
  }, [device]);

  function begin() {
    cancel();
    setSamples([]);
    setBeat(0);
    setStatus('');
    enableAudio();
    const start = performance.now() + 500;
    const run: CalibrationRun = {
      deadlines: Array.from({length: clickCount}, (_, index) => start + index * interval),
      taps: new Map(), timers: [], cancelClicks: [],
    };
    runRef.current = run;
    setRunning(true);
    for (const [index, deadline] of run.deadlines.entries()) {
      // Queue only the next click so cancellation releases the scheduled audio immediately.
      run.timers.push(window.setTimeout(() => {
        const stop = click(index === 0 || index === warmup, deadline);
        if (stop) run.cancelClicks.push(stop);
      }, Math.max(0, deadline - performance.now() - 45)));
      run.timers.push(window.setTimeout(() => setBeat(index + 1), Math.max(0, deadline - performance.now())));
    }
    run.timers.push(window.setTimeout(() => {
      if (runRef.current !== run) return;
      runRef.current = null;
      setRunning(false);
      setStatus(run.taps.size < 6 ? 'Capture at least six taps to save a result.' : '');
    }, run.deadlines.at(-1)! - performance.now() + maxTapDistance + 40));
  }

  return (
    <section aria-labelledby="timing-calibration-heading" className="rounded-xl border border-slate-200 bg-white p-4 dark:border-[#232b3d] dark:bg-[#11151e]">
      <h2 id="timing-calibration-heading" className="text-sm font-semibold">Input timing calibration</h2>
      {!device ? <p className="mt-1 text-sm">Connect a MIDI keyboard to calibrate its timing.</p> : (
        <div className="mt-1 grid gap-2 text-sm">
          <p className="wrap-anywhere">{device.name} · {device.transport === 'bluetooth' ? 'Bluetooth' : 'MIDI port'}</p>
          <p>Listen to two warm-up clicks, then play one key with each of the next eight clicks.</p>
          <p>Saved correction · {device.offset === undefined ? 'None' : `${device.offset} ms`}</p>
          {running && <p data-calibration-beat={beat}>{beat <= warmup ? `Warm-up ${beat} of 2` : `Tap ${beat - warmup} of 8`}</p>}
          {summary && (
            <p>
              {samples.length} taps · suggested correction {summary.offset} ms · spread {summary.spread} ms.
              Tempo practice shifts input by {Math.abs(summary.offset)} ms {summary.offset >= 0 ? 'earlier' : 'later'}.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {running
              ? <button type="button" className={action} onClick={cancel}>Cancel timing test</button>
              : <button type="button" className={action} onClick={begin}>Start timing test</button>}
            {!running && summary && samples.length >= 6 && (
              <button type="button" className={action} onClick={() => {
                setStatus(save(device, summary.offset) ? 'Timing correction saved.' : 'Could not save the timing correction.');
              }}>Save timing correction</button>
            )}
            {device.offset !== undefined && !running && (
              <button type="button" className={action} onClick={() => {
                setSamples([]);
                setStatus(save(device, undefined) ? 'Timing correction reset.' : 'Could not reset the timing correction.');
              }}>Reset timing correction</button>
            )}
          </div>
          <p role="status" className="empty:hidden">{status}</p>
        </div>
      )}
    </section>
  );
}
