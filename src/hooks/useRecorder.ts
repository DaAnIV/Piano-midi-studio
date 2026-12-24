import { useCallback, useEffect, useRef, useState } from 'react';
import type { PedalFunction, RecordedMidiEvent, RecordingTake } from '../types/midi';
import { createDemoEtude, exportTakeToSmf } from '../utils/midiProtocol';

const STORAGE_TAKES_KEY = 'concert_midi_studio_takes_v1';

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
      if (raw) return JSON.parse(raw) as RecordingTake[];
    } catch {
      // Ignore storage errors
    }
    return [];
  });

  const [selectedTakeId, setSelectedTakeId] = useState<string | null>(null);
  const [recState, setRecState] = useState<'idle' | 'armed' | 'recording'>('idle');
  const [isPlaying, setIsPlaying] = useState(false);
  const [transportMs, setTransportMs] = useState(0);
  const [playbackDurationMs, setPlaybackDurationMs] = useState(0);
  const [recordedEventCount, setRecordedEventCount] = useState(0);

  const recStateRef = useRef(recState);
  const waitForNoteRef = useRef(waitForNote);
  const recStartPerfRef = useRef(0);
  const recEventsRef = useRef<RecordedMidiEvent[]>([]);

  const playbackTimersRef = useRef<number[]>([]);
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
    try {
      localStorage.setItem(STORAGE_TAKES_KEY, JSON.stringify(takes));
    } catch {
      // Ignore storage quota errors
    }
  }, [takes]);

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
    for (const id of playbackTimersRef.current) {
      window.clearTimeout(id);
    }
    playbackTimersRef.current = [];
    if (playbackRafRef.current !== null) {
      cancelAnimationFrame(playbackRafRef.current);
      playbackRafRef.current = null;
    }
    setIsPlaying(false);
    activeTakeRef.current = null;
    onStopAllSound();
  }, [onStopAllSound]);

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
      name: `Studio Take ${takes.length + 1}`,
      createdAt: Date.now(),
      durationMs,
      events: [...recEventsRef.current],
    };

    setTakes((prev) => [newTake, ...prev]);
    setSelectedTakeId(newTake.id);
    setPlaybackDurationMs(durationMs);
    setTransportMs(0);
    onNotify?.(`Saved "${newTake.name}" (${newTake.events.length} events)`);
    onLog?.('sys', `Saved recording: ${newTake.name} (${newTake.events.length} MIDI events)`);
  }, [onLog, onNotify, takes.length]);

  const playTake = useCallback(
    (take: RecordingTake, startOffsetMs = 0) => {
      if (recStateRef.current !== 'idle') {
        stopRecording();
      }
      stopPlayback();

      activeTakeRef.current = take;
      setSelectedTakeId(take.id);
      setPlaybackDurationMs(take.durationMs);
      playbackStartPerfRef.current = performance.now() - startOffsetMs;
      setIsPlaying(true);

      const timers: number[] = [];
      for (const ev of take.events) {
        if (ev.t < startOffsetMs) continue;
        const delay = Math.max(0, ev.t - startOffsetMs);
        timers.push(
          window.setTimeout(() => {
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
          }, delay)
        );
      }

      const endDelay = Math.max(0, take.durationMs - startOffsetMs + 220);
      timers.push(
        window.setTimeout(() => {
          stopPlayback();
          setTransportMs(0);
        }, endDelay)
      );
      playbackTimersRef.current = timers;

      const tick = () => {
        const elapsed = performance.now() - playbackStartPerfRef.current;
        setTransportMs(Math.min(take.durationMs, elapsed));
        if (elapsed < take.durationMs) {
          playbackRafRef.current = requestAnimationFrame(tick);
        }
      };
      playbackRafRef.current = requestAnimationFrame(tick);
    },
    [onPlaybackNote, onPlaybackPedal, stopPlayback, stopRecording]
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
      setTakes((prev) => prev.filter((t) => t.id !== id));
      if (selectedTakeId === id) setSelectedTakeId(null);
      onNotify?.('Take deleted');
    },
    [onNotify, selectedTakeId, stopPlayback]
  );

  const renameTake = useCallback((id: string, name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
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
    stopPlayback,
    playDemoEtude,
    deleteTake,
    renameTake,
    downloadTakeMidi,
  };
}
