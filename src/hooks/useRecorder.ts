import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RecordedMidiEvent, RecordingTake } from '../types/midi';
import { createDemoEtude, exportTakeToSmf } from '../utils/midiProtocol';
import { isStudioPedal, pedalSnapshot, restoreRecordingState, type StudioPedal } from '../utils/recordingState';
import { schedulePlayback } from '../utils/playbackScheduler';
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

  const recStateRef = useRef(recState);
  const waitForNoteRef = useRef(waitForNote);
  const recStartPerfRef = useRef(0);
  const recEventsRef = useRef<RecordedMidiEvent[]>([]);
  const capturedInputRef = useRef(false);
  const livePedals = useRef(new Map<StudioPedal, number>());

  const resetRecordingPedals = useCallback(() => {
    livePedals.current.clear();
  }, []);

  const cancelScheduleRef = useRef<(() => void) | null>(null);
  const playbackRafRef = useRef<number | null>(null);
  const playbackStartPerfRef = useRef(0);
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
    cancelScheduleRef.current?.();
    cancelScheduleRef.current = null;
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

      const clampedOffset = Math.max(0, Math.min(take.durationMs, startOffsetMs));
      const sorted = take.events.toSorted((a, b) => a.t - b.t);
      const { next, prelude } = restoreRecordingState(sorted, clampedOffset, halfDamper);

      activeTakeRef.current = take;
      setActivePlaybackTake(take);
      if (takesRef.current.some((t) => t.id === take.id)) {
        setSelectedTakeId(take.id);
      }
      setPlaybackDurationMs(take.durationMs);
      setTransportMs(clampedOffset);
      playbackStartPerfRef.current = performance.now() - clampedOffset;
      setIsPlaying(true);

      const origin = playbackStartPerfRef.current;
      const start = origin + clampedOffset;
      for (const event of prelude) {
        scheduleEvent(event, start);
        presentEvent(event);
      }
      const cancel = schedulePlayback({
        events: sorted,
        firstEvent: next,
        origin,
        finishAt: origin + take.durationMs + 200,
        schedule: scheduleEvent,
        present: presentEvent,
        finish: () => {
          stopPlayback();
          setTransportMs(0);
        },
      });
      if (!activeTakeRef.current) {
        cancel();
        return;
      }
      cancelScheduleRef.current = cancel;

      const tick = () => {
        const activeTake = activeTakeRef.current;
        if (!activeTake) return;
        const elapsed = performance.now() - playbackStartPerfRef.current;
        setTransportMs(Math.min(activeTake.durationMs, elapsed));
        if (elapsed < activeTake.durationMs) {
          playbackRafRef.current = requestAnimationFrame(tick);
        }
      };
      playbackRafRef.current = requestAnimationFrame(tick);
    },
    [halfDamper, presentEvent, scheduleEvent, stopPlayback, stopRecording]
  );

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
    setSelectedTakeId,
    recState,
    isPlaying,
    transportMs,
    playbackDurationMs,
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
