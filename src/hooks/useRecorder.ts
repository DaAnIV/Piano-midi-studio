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
      setTransportMs(performance.now() - recStartPerfRef.current);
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
    if ((status & 0xf0) === 0xb0 && isStudioPedal(data1)) livePedals.current.set(data1, data2);
    const state = recStateRef.current;
    if (state === 'idle') return;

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
    onNotify?.(`Captured "${newTake.name}" (${newTake.events.length} events)`);
    onLog?.('sys', `Captured recording: ${newTake.name} (${newTake.events.length} MIDI events)`);
  }, [onLog, onNotify, setTakes]);

  const playTake = useCallback(
    (take: RecordingTake, startOffsetMs = 0) => {
      if (recStateRef.current !== 'idle') {
        stopRecording();
      }
      stopPlayback();

      const selectedRange = loopRef.current;
      const range = selectedRange?.enabled && selectedRange.takeId === take.id ? selectedRange : null;
      const end = range?.endMs ?? take.durationMs;
      const outsideRange = range && (startOffsetMs < range.startMs || startOffsetMs >= end);
      const clampedOffset = outsideRange ? range.startMs : Math.max(0, Math.min(end, startOffsetMs));
      const sorted = take.events.toSorted((a, b) => a.t - b.t);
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
        const startAt = performance.now();
        for (const event of state.prelude) {
          scheduleEvent(event, startAt);
          presentEvent(event);
        }
        const playback = schedulePlayback({
          events: sorted, firstEvent: Math.min(state.next, eventLimit), eventLimit,
          position, startAt, end, rate: rateRef.current, tailMs: range ? 0 : 200,
          schedule: scheduleEvent,
          present: presentEvent,
          finish: () => {
            if (range && loopStart) {
              onStopAllSound();
              setTransportMs(range.startMs);
              startSegment(range.startMs, loopStart);
            } else {
              stopPlayback();
              setTransportMs(0);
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
    [halfDamper, onStopAllSound, presentEvent, scheduleEvent, stopPlayback, stopRecording]
  );

  const changePlaybackRate = useCallback((rate: number) => {
    if (!Number.isFinite(rate) || rate < 0.25 || rate > 2 || rate === rateRef.current) return;
    rateRef.current = rate;
    setPlaybackRate(rate);
    scheduleRef.current?.setRate(rate);
  }, []);

  const changeLoop = useCallback((take: RecordingTake, next: TakeLoop) => {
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
    if (id !== selectedTakeId || (activeTakeRef.current && activeTakeRef.current.id !== id)) {
      stopPlayback();
      setTransportMs(0);
      setSelectedTakeId(id);
    }
  }, [selectedTakeId, stopPlayback]);

  const seekTo = useCallback(
    (targetMs: number, fallbackTake?: RecordingTake | null) => {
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
