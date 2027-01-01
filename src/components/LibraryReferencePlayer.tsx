import { useEffect, useMemo, useRef, useState } from 'react';
import type { RecordedMidiEvent } from '../types/midi';
import type { ScoreFileAttachment } from '../types/scoreLibrary';
import { schedulePlayback } from '../utils/playbackScheduler';
import { restoreRecordingState } from '../utils/recordingState';
import { parseMidiFile } from '../utils/sheetParsers';

export interface LibraryReferenceAudio {
  prepare: () => void;
  schedule: (message: number[], deadline: number) => void;
  release: () => void;
}

const control = 'min-h-11 rounded-lg border border-slate-300 px-3 text-sm font-semibold disabled:opacity-50 dark:border-slate-600';

export function LibraryReferencePlayer({
  file, audio, onClose,
}: {
  file: ScoreFileAttachment;
  audio: LibraryReferenceAudio;
  onClose: () => void;
}) {
  const source = useMemo(() => {
    let events: RecordedMidiEvent[] = [];
    let length = 0;
    try {
      if (!file.bytes) throw new Error('The original MIDI file is unavailable.');
      parseMidiFile(file.bytes, file.name, (captured, duration) => {
        events = captured;
        length = duration;
      });
      return { events, length, error: '' };
    } catch (error) {
      return { events, length, error: error instanceof Error ? error.message : 'Could not read the reference MIDI.' };
    }
  }, [file]);
  const [position, setPosition] = useState(0);
  const [playing, setPlaying] = useState(false);
  const engine = useRef(audio);
  engine.current = audio;
  const clock = useRef<ReturnType<typeof schedulePlayback> | null>(null);
  const frame = useRef(0);

  function cancel() {
    cancelAnimationFrame(frame.current);
    if (!clock.current) return;
    clock.current.cancel();
    clock.current = null;
    engine.current.release();
  }

  useEffect(() => {
    const stop = () => {
      cancel();
      setPlaying(false);
    };
    document.addEventListener('studio-stop-reference', stop);
    return () => {
      document.removeEventListener('studio-stop-reference', stop);
      cancel();
    };
  }, []);

  function pause() {
    if (clock.current) setPosition(clock.current.position());
    cancel();
    setPlaying(false);
  }

  function start(from: number) {
    if (source.error || !source.events.length) return;
    cancel();
    engine.current.prepare();
    const startAt = performance.now() + 24;
    const replay = restoreRecordingState(source.events, from, true);
    function submit(event: RecordedMidiEvent, deadline: number) {
      if ((event.status & 0xf0) === 0xb0 && ![64, 66, 67].includes(event.data1)) return;
      engine.current.schedule([event.status, event.data1, event.data2], deadline);
    }
    for (const event of replay.prelude) submit(event, startAt);
    clock.current = schedulePlayback({
      events: source.events,
      firstEvent: replay.next,
      eventLimit: source.events.length,
      position: from,
      startAt,
      end: source.length,
      rate: 1,
      tailMs: 100,
      schedule: submit,
      present: () => {},
      finish: () => {
        cancel();
        setPosition(source.length);
        setPlaying(false);
      },
    });
    setPlaying(true);
    function tick() {
      if (!clock.current) return;
      setPosition(clock.current.position());
      frame.current = requestAnimationFrame(tick);
    }
    frame.current = requestAnimationFrame(tick);
  }

  return (
    <section aria-label="MIDI reference playback" className="grid gap-2 rounded-xl border border-slate-300 p-3 dark:border-slate-700">
      <h2 className="wrap-anywhere text-sm font-semibold">{file.name} · MIDI reference</h2>
      {source.error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{source.error}</p>}
      <label className="flex flex-wrap items-center gap-2 text-sm">
        Reference position
        <input type="range" aria-label="Reference position" className="studio-slider max-w-64"
          min={0} max={Math.max(1, source.length)} step={1} value={Math.round(position)}
          disabled={Boolean(source.error)} onChange={event => {
            const next = Number(event.target.value);
            setPosition(next);
            if (playing) start(next);
          }} />
        <span>{(position / 1000).toFixed(1)} s</span>
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={control} disabled={Boolean(source.error)} onClick={() =>
          playing ? pause() : start(position >= source.length ? 0 : position)}>
          {playing ? 'Pause MIDI' : 'Play MIDI'}
        </button>
        <button type="button" className={control} onClick={onClose}>Close reference player</button>
      </div>
    </section>
  );
}
