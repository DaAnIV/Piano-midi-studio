import { overdubTake, recordingEventCount, takePlaybackEvents } from '../utils/recordingTracks';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RecordedMidiEvent, RecordingTake } from '../types/midi';
import { createDemoEtude, exportTakeToSmf } from '../utils/midiProtocol';
import { isStudioPedal, pedalSnapshot, restoreRecordingState, type StudioPedal } from '../utils/recordingState';
import { schedulePlayback } from '../utils/playbackScheduler';
import { validateTakeLoop, type TakeLoop } from '../utils/takeLoop';
import { useStoredCollection } from './useStoredCollection';
import type { DeletionQueue } from './useDeletionQueue';

const STORAGE_TAKES_KEY = 'concert_midi_studio_takes_v1';
const IDB_TAKES_KEY = 'takes_v1';

interface UseRecorderOptions {
  deletions: DeletionQueue;
  waitForNote: boolean;
  halfDamper: boolean;
  scheduleEvent: (event: RecordedMidiEvent, deadline: number) => void;
  presentEvent: (event: RecordedMidiEvent) => void;
  onStopAllSound: () => void;
  onNotify?: (msg: string) => void;
  onLog?: (source: 'sys', message: string) => void;
}

export function useRecorder({
  deletions: { entries, stage },
  waitForNote,
  halfDamper,
  scheduleEvent,
  presentEvent,
  onStopAllSound,
  onNotify,
  onLog,
}: UseRecorderOptions) {
  const storage = useStoredCollection<RecordingTake>(IDB_TAKES_KEY, STORAGE_TAKES_KEY);
  const { items, edit: setTakes } = storage;
  const takes = useMemo(() => items.filter((take) => !entries.some(
    (entry) => entry.kind === 'take' && entry.id === take.id
  )), [entries, items]);
  const takesRef = useRef(items);

  useEffect(() => {
    takesRef.current = items;
  }, [items]);

  const [selectedTakeId, setSelectedTakeId] = useState<string | null>(null);
  const [activePlaybackTake, setActivePlaybackTake] = useState<RecordingTake | null>(null);
  const [recState, setRecState] = useState<'idle' | 'armed' | 'recording'>('idle');
  const [overdubTakeId, setOverdubTakeId] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [transportMs, setTransportMs] = useState(0);
  const [playbackDurationMs, setPlaybackDurationMs] = useState(0);
  const [recordedEventCount, setRecordedEventCount] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [loop, setLoop] = useState<TakeLoop | null>(null);
  const rateRef = useRef(1);
  const loopRef = useRef<TakeLoop | null>(null);

  const recStateRef = useRef(recState);
  const waitForNoteRef = useRef(waitForNote);
  const recStartPerfRef = useRef(0);
  const recEventsRef = useRef<RecordedMidiEvent[]>([]);
  const capturedInputRef = useRef(false);
  const overdubTarget = useRef<{ take: RecordingTake; startsAt: number; position: number } | null>(null);
  const livePedals = useRef(new Map<StudioPedal, number>());

  const resetRecordingPedals = useCallback(() => {
    livePedals.current.clear();
  }, []);

  const scheduleRef = useRef<ReturnType<typeof schedulePlayback> | null>(null);
  const playbackRafRef = useRef<number | null>(null);
  const activeTakeRef = useRef<RecordingTake | null>(null);

  useEffect(() => {
    recStateRef.current = recState;
  }, [recState]);

  useEffect(() => {
    waitForNoteRef.current = waitForNote;
  }, [waitForNote]);

  useEffect(() => {
    if (recState !== 'recording') return;
    let rafId = 0;
    const tick = () => {
      setTransportMs(Math.max(0, performance.now() - recStartPerfRef.current));
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [recState]);

  const clearPlaybackTimers = useCallback(() => {
    scheduleRef.current?.cancel();
    scheduleRef.current = null;
    if (playbackRafRef.current !== null) {
      cancelAnimationFrame(playbackRafRef.current);
      playbackRafRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearPlaybackTimers();
      onStopAllSound();
    };
  }, [clearPlaybackTimers, onStopAllSound]);

  const recordEventIfActive = useCallback((status: number, data1: number, data2: number, timestamp = performance.now()) => {
    const state = recStateRef.current;
    const overdub = overdubTarget.current;
    // Include lead-in changes, but keep the first recorded pedal event at its actual time.
    if (overdub && timestamp >= overdub.startsAt && !capturedInputRef.current) {
      recEventsRef.current = pedalSnapshot(livePedals.current).map(event => ({ ...event, t: Math.round(overdub.position) }));
    }
    if ((status & 0xf0) === 0xb0 && isStudioPedal(data1)) livePedals.current.set(data1, data2);
    if (state === 'idle' || (overdub && timestamp < overdub.startsAt)) return;

    const isNoteOn = (status & 0xf0) === 0x90 && data2 > 0;
    if (state === 'armed') {
      if (!isNoteOn) return;
      recStateRef.current = 'recording';
      setRecState('recording');
      recStartPerfRef.current = timestamp;
      recEventsRef.current = pedalSnapshot(livePedals.current);
    }

    const t = Math.max(recEventsRef.current.at(-1)?.t ?? 0, Math.round(timestamp - recStartPerfRef.current));
    recEventsRef.current.push({ t, status, data1, data2 });
    capturedInputRef.current = true;
    setRecordedEventCount(recEventsRef.current.length);
  }, []);

  const stopPlayback = useCallback(() => {
    clearPlaybackTimers();
    setIsPlaying(false);
    setActivePlaybackTake(null);
    activeTakeRef.current = null;
    onStopAllSound();
  }, [clearPlaybackTimers, onStopAllSound]);

  const startRecording = useCallback(() => {
    stopPlayback();
    overdubTarget.current = null;
    setOverdubTakeId(null);
    recEventsRef.current = [];
    capturedInputRef.current = false;
    setRecordedEventCount(0);
    setTransportMs(0);

    if (waitForNoteRef.current) {
      recStateRef.current = 'armed';
      setRecState('armed');
      onNotify?.('Recording armed — play your first note to begin');
    } else {
      recStartPerfRef.current = performance.now();
      recStateRef.current = 'recording';
      setRecState('recording');
      onNotify?.('Recording started');
    }
  }, [onNotify, stopPlayback]);

  const stopRecording = useCallback(() => {
    const state = recStateRef.current;
    if (state === 'idle') return;

    recStateRef.current = 'idle';
    setRecState('idle');

    const overdub = overdubTarget.current;
    if (overdub) {
      overdubTarget.current = null;
      setOverdubTakeId(null);
      stopPlayback();
      if (!capturedInputRef.current) {
        setTransportMs(0);
        onNotify?.('Overdub canceled. The original take is still available.');
        return;
      }
      const recorded = [...recEventsRef.current];
      const duration = Math.round(performance.now() - recStartPerfRef.current);
      void setTakes(previous => previous.map(take =>
        take.id === overdub.take.id ? overdubTake(take, recorded, duration) : take
      ));
      setPlaybackDurationMs(Math.max(overdub.take.durationMs, duration));
      setTransportMs(0);
      onNotify?.('Track 2 recorded.');
      return;
    }

    if (state === 'armed' || !capturedInputRef.current) {
      onNotify?.('Recording cancelled (no notes captured)');
      setTransportMs(0);
      return;
    }

    const durationMs = Math.max(400, Math.round(performance.now() - recStartPerfRef.current));
    const newTake: RecordingTake = {
      id: `take-${Date.now()}`,
      name: `Studio Take ${takesRef.current.length + 1}`,
      createdAt: Date.now(),
      durationMs,
      events: [...recEventsRef.current],
    };

    setTakes((prev) => [newTake, ...prev]);
    setSelectedTakeId(newTake.id);
    setPlaybackDurationMs(durationMs);
    setTransportMs(0);
    onNotify?.(`Captured "${newTake.name}" (${recordingEventCount(newTake)} events)`);
    onLog?.('sys', `Captured recording: ${newTake.name} (${recordingEventCount(newTake)} MIDI events)`);
  }, [onLog, onNotify, setTakes, stopPlayback]);

  const beginPlayback = useCallback(
    (take: RecordingTake, startOffsetMs: number, overdubStart?: number) => {
      stopPlayback();

      const selectedRange = overdubStart === undefined ? loopRef.current : null;
      const range = selectedRange?.enabled && selectedRange.takeId === take.id ? selectedRange : null;
      const end = range?.endMs ?? take.durationMs;
      const outsideRange = range && (startOffsetMs < range.startMs || startOffsetMs >= end);
      const clampedOffset = outsideRange ? range.startMs : Math.max(0, Math.min(end, startOffsetMs));
      const sorted = takePlaybackEvents(take);
      const outside = sorted.findIndex((event) => range ? event.t >= end : event.t > end);
      const eventLimit = outside === -1 ? sorted.length : outside;
      const loopStart = range ? restoreRecordingState(sorted, range.startMs, halfDamper) : null;

      activeTakeRef.current = take;
      setActivePlaybackTake(take);
      if (takesRef.current.some((t) => t.id === take.id)) {
        setSelectedTakeId(take.id);
      }
      setPlaybackDurationMs(take.durationMs);
      setTransportMs(clampedOffset);
      setIsPlaying(true);

      const startSegment = (position: number, state: ReturnType<typeof restoreRecordingState>) => {
        const startAt = overdubStart ?? performance.now();
        for (const event of state.prelude) {
          scheduleEvent(event, startAt);
          presentEvent(event);
        }
        const playback = schedulePlayback({
          events: sorted, firstEvent: Math.min(state.next, eventLimit), eventLimit,
          position, startAt, end, rate: overdubStart === undefined ? rateRef.current : 1, tailMs: range ? 0 : 200,
          schedule: scheduleEvent,
          present: presentEvent,
          finish: () => {
            if (range && loopStart) {
              onStopAllSound();
              setTransportMs(range.startMs);
              startSegment(range.startMs, loopStart);
            } else {
              stopPlayback();
              if (overdubStart === undefined) setTransportMs(0);
            }
          },
        });
        scheduleRef.current = playback;
      };

      const tick = () => {
        const playback = scheduleRef.current;
        if (!activeTakeRef.current || !playback) return;
        const position = playback.position();
        setTransportMs(position);
        playbackRafRef.current = requestAnimationFrame(tick);
      };
      startSegment(clampedOffset, loopStart && clampedOffset === range?.startMs
        ? loopStart : restoreRecordingState(sorted, clampedOffset, halfDamper));
      playbackRafRef.current = requestAnimationFrame(tick);
    },
    [halfDamper, onStopAllSound, presentEvent, scheduleEvent, stopPlayback]
  );

  const playTake = useCallback((take: RecordingTake, offset = 0) => {
    if (recStateRef.current !== 'idle') stopRecording();
    beginPlayback(take, offset);
  }, [beginPlayback, stopRecording]);

  const startOverdub = useCallback((take: RecordingTake, offset = 0) => {
    if (recStateRef.current !== 'idle') return;
    const position = Math.max(0, Math.min(take.durationMs, offset));
    const startsAt = performance.now() + 40;
    const monitor = overdubTake(take, [], take.durationMs);
    beginPlayback(monitor, position, startsAt);
    overdubTarget.current = { take, startsAt, position };
    recStartPerfRef.current = startsAt - position;
    recEventsRef.current = [];
    capturedInputRef.current = false;
    setRecordedEventCount(0);
    setOverdubTakeId(take.id);
    recStateRef.current = 'recording';
    setRecState('recording');
    onNotify?.('Track 2 is recording.');
  }, [beginPlayback, onNotify]);

  const cancelOverdub = useCallback(() => {
    if (!overdubTarget.current) return;
    overdubTarget.current = null;
    setOverdubTakeId(null);
    recStateRef.current = 'idle';
    setRecState('idle');
    recEventsRef.current = [];
    capturedInputRef.current = false;
    setRecordedEventCount(0);
    stopPlayback();
    setTransportMs(0);
    onNotify?.('Overdub canceled. The original take is still available.');
  }, [onNotify, stopPlayback]);

  const muteTrack = useCallback((id: string, part: 0 | 1, muted: boolean) => {
    if (recStateRef.current !== 'idle') return;
    const current = takesRef.current.find(take => take.id === id);
    if (current?.version !== 2) return;
    const update = (take: typeof current): typeof current => {
      const tracks: typeof take.tracks = [...take.tracks];
      tracks[part] = { ...tracks[part], muted };
      return { ...take, tracks };
    };
    void setTakes(previous => previous.map(take => take.id === id && take.version === 2 ? update(take) : take));
    if (activeTakeRef.current?.id === id) beginPlayback(update(current), scheduleRef.current?.position() ?? 0);
  }, [beginPlayback, setTakes]);

  const changePlaybackRate = useCallback((rate: number) => {
    if (overdubTarget.current || !Number.isFinite(rate) || rate < 0.25 || rate > 2 || rate === rateRef.current) return;
    rateRef.current = rate;
    setPlaybackRate(rate);
    scheduleRef.current?.setRate(rate);
  }, []);

  const changeLoop = useCallback((take: RecordingTake, next: TakeLoop) => {
    if (overdubTarget.current) return;
    if (!validateTakeLoop(next, take.durationMs)) {
      onNotify?.('Loop end must be after the start and within the take.');
      return;
    }
    const previous = loopRef.current;
    loopRef.current = next;
    setLoop(next);
    const running = activeTakeRef.current;
    if (running?.id === take.id && (next.enabled || previous?.enabled)) {
      playTake(running, scheduleRef.current?.position() ?? next.startMs);
    }
  }, [onNotify, playTake]);

  const selectTake = useCallback((id: string) => {
    if (overdubTarget.current) return;
    if (id !== selectedTakeId || (activeTakeRef.current && activeTakeRef.current.id !== id)) {
      stopPlayback();
      setTransportMs(0);
      setSelectedTakeId(id);
    }
  }, [selectedTakeId, stopPlayback]);

  const seekTo = useCallback(
    (targetMs: number, fallbackTake?: RecordingTake | null) => {
      if (overdubTarget.current) return;
      const targetTake = activeTakeRef.current ?? fallbackTake ?? null;
      if (!targetTake) return;
      const clamped = Math.max(0, Math.min(targetTake.durationMs, targetMs));
      if (activeTakeRef.current) {
        playTake(activeTakeRef.current, clamped);
      } else {
        setPlaybackDurationMs(targetTake.durationMs);
        setTransportMs(clamped);
      }
    },
    [playTake]
  );

  const playDemoEtude = useCallback(() => {
    const demo = createDemoEtude();
    onNotify?.('Playing Concert Grand Dual-Pedal & Half-Damper Etude');
    playTake(demo, 0);
  }, [onNotify, playTake]);

  const deleteTake = useCallback(
    (id: string) => {
      if (overdubTarget.current?.take.id === id) return;
      const take = takes.find((item) => item.id === id);
      if (!take || !stage({ kind: 'take', id, label: take.name })) return;
      if (activeTakeRef.current?.id === id) {
        stopPlayback();
      }
      if (selectedTakeId === id) {
        setSelectedTakeId(null);
        setTransportMs(0);
      }
    },
    [selectedTakeId, stage, stopPlayback, takes]
  );

  const discardTake = useCallback((id: string, finished: () => void) => {
    setTakes((previous) => previous.filter((take) => take.id !== id), finished);
  }, [setTakes]);

  const renameTake = useCallback((id: string, name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    setTakes((prev) => prev.map((t) => (t.id === id ? { ...t, name: trimmed } : t)));
  }, [setTakes]);

  const downloadTakeMidi = useCallback(
    (take: RecordingTake) => {
      const blob = exportTakeToSmf(take);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${take.name.replace(/[^a-z0-9\-_ ]/gi, '').trim() || 'studio-take'}.mid`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      onNotify?.(`Exported ${a.download}`);
    },
    [onNotify]
  );

  return {
    storage,
    takes,
    selectedTakeId,
    activePlaybackTake,
    overdubTakeId,
    startOverdub,
    cancelOverdub,
    muteTrack,
    setSelectedTakeId: selectTake,
    recState,
    isPlaying,
    transportMs,
    playbackDurationMs,
    playbackRate,
    changePlaybackRate,
    loop,
    changeLoop,
    recordedEventCount,
    recordEventIfActive,
    resetRecordingPedals,
    startRecording,
    stopRecording,
    playTake,
    seekTo,
    stopPlayback,
    playDemoEtude,
    deleteTake,
    discardTake,
    renameTake,
    downloadTakeMidi,
  };
}
