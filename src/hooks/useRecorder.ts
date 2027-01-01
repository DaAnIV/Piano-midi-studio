import { useCallback, useEffect, useRef, useState } from 'react';
import type { PedalFunction, RecordedMidiEvent, RecordingTake } from '../types/midi';
import { createDemoEtude, exportTakeToSmf } from '../utils/midiProtocol';
import { loadPersistedJson, savePersistedJson } from '../utils/studioStorage';

const STORAGE_TAKES_KEY = 'concert_midi_studio_takes_v1';
const IDB_TAKES_KEY = 'takes_v1';

interface UseRecorderOptions {
  waitForNote: boolean;
  onPlaybackNote: (note: number, velocity: number) => void;
  onPlaybackPedal: (fn: PedalFunction, value: number) => void;
  onStopAllSound: () => void;
  onNotify?: (msg: string) => void;
  onLog?: (source: 'sys', message: string) => void;
}

export function useRecorder({
  waitForNote,
  onPlaybackNote,
  onPlaybackPedal,
  onStopAllSound,
  onNotify,
  onLog,
}: UseRecorderOptions) {
  const [takes, setTakes] = useState<RecordingTake[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_TAKES_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as RecordingTake[];
        return Array.isArray(parsed) ? parsed : [];
      }
    } catch {
      // Ignore storage errors
    }
    return [];
  });
  const hydratedRef = useRef(false);
  const takesRef = useRef(takes);
  const onNotifyRef = useRef(onNotify);

  useEffect(() => {
    onNotifyRef.current = onNotify;
  }, [onNotify]);

  useEffect(() => {
    takesRef.current = takes;
  }, [takes]);

  // Hydrate persisted takes from IndexedDB (and migrate legacy localStorage entry once)
  useEffect(() => {
    let cancelled = false;
    void loadPersistedJson<RecordingTake[]>(IDB_TAKES_KEY, STORAGE_TAKES_KEY, []).then(
      ({ status, value: stored }) => {
        if (cancelled) return;
        hydratedRef.current = status === 'committed' || status === 'missing';
        if (!hydratedRef.current) onNotifyRef.current?.('Unable to load saved recordings');
        if (Array.isArray(stored) && stored.length > 0) {
          setTakes(stored);
        }
      }
    );
    return () => {
      cancelled = true;
    };
  }, []);

  // Persist takes to IndexedDB whenever they change after hydration
  useEffect(() => {
    if (!hydratedRef.current) return;
    void savePersistedJson(IDB_TAKES_KEY, takes).then((status) => {
      if (status !== 'committed') onNotifyRef.current?.('Unable to save recording — browser storage is full or blocked');
    });
  }, [takes]);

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

  // Lookahead scheduler state (avoids flooding thousands of setTimeout calls on long takes)
  const sortedEventsRef = useRef<RecordedMidiEvent[]>([]);
  const nextEventIdxRef = useRef(0);
  const schedulerIntervalRef = useRef<number | null>(null);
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
    if (schedulerIntervalRef.current !== null) {
      window.clearInterval(schedulerIntervalRef.current);
      schedulerIntervalRef.current = null;
    }
    if (playbackRafRef.current !== null) {
      cancelAnimationFrame(playbackRafRef.current);
      playbackRafRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearPlaybackTimers();
    };
  }, [clearPlaybackTimers]);

  const recordEventIfActive = useCallback((status: number, data1: number, data2: number) => {
    const state = recStateRef.current;
    if (state === 'idle') return;

    const isNoteOn = (status & 0xf0) === 0x90 && data2 > 0;
    if (state === 'armed') {
      if (!isNoteOn) return;
      recStateRef.current = 'recording';
      setRecState('recording');
      recStartPerfRef.current = performance.now();
      recEventsRef.current = [];
    }

    const t = Math.max(0, Math.round(performance.now() - recStartPerfRef.current));
    recEventsRef.current.push({ t, status, data1, data2 });
    setRecordedEventCount(recEventsRef.current.length);
  }, []);

  const stopPlayback = useCallback(() => {
    clearPlaybackTimers();
    sortedEventsRef.current = [];
    nextEventIdxRef.current = 0;
    setIsPlaying(false);
    setActivePlaybackTake(null);
    activeTakeRef.current = null;
    onStopAllSound();
  }, [clearPlaybackTimers, onStopAllSound]);

  const startRecording = useCallback(() => {
    stopPlayback();
    recEventsRef.current = [];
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

    if (state === 'armed' || recEventsRef.current.length === 0) {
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

    hydratedRef.current = true;
    setTakes((prev) => [newTake, ...prev]);
    setSelectedTakeId(newTake.id);
    setPlaybackDurationMs(durationMs);
    setTransportMs(0);
    onNotify?.(`Saved "${newTake.name}" (${newTake.events.length} events)`);
    onLog?.('sys', `Saved recording: ${newTake.name} (${newTake.events.length} MIDI events)`);
  }, [onLog, onNotify]);

  const playTake = useCallback(
    (take: RecordingTake, startOffsetMs = 0) => {
      if (recStateRef.current !== 'idle') {
        stopRecording();
      }
      stopPlayback();

      const clampedOffset = Math.max(0, Math.min(take.durationMs, startOffsetMs));
      const sorted = take.events.toSorted((a, b) => a.t - b.t);
      sortedEventsRef.current = sorted;

      // Advance cursor past seek offset and restore latest pedal positions prior to clampedOffset
      let startIdx = 0;
      let lastDamper = 0;
      let lastSoft = 0;
      while (startIdx < sorted.length && sorted[startIdx].t < clampedOffset) {
        const ev = sorted[startIdx];
        if ((ev.status & 0xf0) === 0xb0) {
          if (ev.data1 === 64) lastDamper = ev.data2;
          else if (ev.data1 === 67) lastSoft = ev.data2;
        }
        startIdx++;
      }
      nextEventIdxRef.current = startIdx;

      activeTakeRef.current = take;
      setActivePlaybackTake(take);
      if (takesRef.current.some((t) => t.id === take.id)) {
        setSelectedTakeId(take.id);
      }
      setPlaybackDurationMs(take.durationMs);
      setTransportMs(clampedOffset);
      playbackStartPerfRef.current = performance.now() - clampedOffset;
      setIsPlaying(true);

      if (clampedOffset > 0) {
        if (lastDamper > 0) onPlaybackPedal('sustain', lastDamper);
        if (lastSoft > 0) onPlaybackPedal('soft', lastSoft);
      }

      const dispatchDueEvents = () => {
        const activeTake = activeTakeRef.current;
        if (!activeTake) return;

        const elapsed = performance.now() - playbackStartPerfRef.current;
        const events = sortedEventsRef.current;
        let idx = nextEventIdxRef.current;

        while (idx < events.length && events[idx].t <= elapsed) {
          const ev = events[idx++];
          const cmd = ev.status & 0xf0;
          if (cmd === 0x90) {
            onPlaybackNote(ev.data1, ev.data2);
          } else if (cmd === 0x80) {
            onPlaybackNote(ev.data1, 0);
          } else if (cmd === 0xb0) {
            if (ev.data1 === 64) onPlaybackPedal('sustain', ev.data2);
            else if (ev.data1 === 66) onPlaybackPedal('sostenuto', ev.data2);
            else if (ev.data1 === 67) onPlaybackPedal('soft', ev.data2);
          }
        }
        nextEventIdxRef.current = idx;

        if (elapsed >= activeTake.durationMs + 200) {
          stopPlayback();
          setTransportMs(0);
        }
      };

      // Dispatch any events sitting right at clampedOffset immediately
      dispatchDueEvents();

      schedulerIntervalRef.current = window.setInterval(dispatchDueEvents, 16);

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
    [onPlaybackNote, onPlaybackPedal, stopPlayback, stopRecording]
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
      if (activeTakeRef.current?.id === id) {
        stopPlayback();
      }
      hydratedRef.current = true;
      setTakes((prev) => prev.filter((t) => t.id !== id));
      if (selectedTakeId === id) {
        setSelectedTakeId(null);
        setTransportMs(0);
      }
      onNotify?.('Take deleted');
    },
    [onNotify, selectedTakeId, stopPlayback]
  );

  const renameTake = useCallback((id: string, name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    hydratedRef.current = true;
    setTakes((prev) => prev.map((t) => (t.id === id ? { ...t, name: trimmed } : t)));
  }, []);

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
    startRecording,
    stopRecording,
    playTake,
    seekTo,
    stopPlayback,
    playDemoEtude,
    deleteTake,
    renameTake,
    downloadTakeMidi,
  };
}
