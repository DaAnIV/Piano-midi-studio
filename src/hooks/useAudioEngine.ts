import { useCallback, useEffect, useRef, useState } from 'react';
import { computeDamperTauSeconds, ConcertGrandEngine } from '../audio/pianoEngine';
import type {
  KeyboardVisualState,
  SampleEngineStatus,
  StudioSettings,
  RecordingTake,
} from '../types/midi';

export function useAudioEngine(settings: StudioSettings) {
  const engineRef = useRef<ConcertGrandEngine | null>(null);
  const transportRef = useRef<ConcertGrandEngine | null>(null);
  const referenceTransportRef = useRef<ConcertGrandEngine | null>(null);
  const [sampleStatus, setSampleStatus] = useState<SampleEngineStatus>('synth');
  const [sampleProgress, setSampleProgress] = useState(0);
  const [audioState, setAudioState] = useState<AudioContextState | 'idle'>('idle');
  const [keyboardState, setKeyboardState] = useState<KeyboardVisualState>({
    activeNotes: new Set<number>(),
    sostenutoNotes: new Set<number>(),
    sustainNotes: new Set<number>(),
    voiceCount: 0,
  });

  useEffect(() => {
    const engine = new ConcertGrandEngine({
      onSampleStatusChange: (status, progress) => {
        setSampleStatus(status);
        setSampleProgress(progress);
      },
      onAudioStateChange: (nextState) => {
        setAudioState(nextState);
      },
      onStateChange: (state) => {
        setKeyboardState({
          activeNotes: new Set(state.activeNotes),
          sostenutoNotes: new Set(state.sostenutoNotes),
          sustainNotes: new Set(state.sustainNotes),
          voiceCount: state.voiceCount,
        });
      },
    });
    engineRef.current = engine;

    return () => {
      transportRef.current?.cancelTransport();
      transportRef.current = null;
      engine.allNotesOff();
    };
  }, []);

  // Automatically unlock/resume Web Audio on the first real user gesture anywhere in the app
  // (including touchend & click required by iOS Safari/WebKit) so playing a hardware MIDI
  // keyboard immediately produces Device Audio without browser autoplay blocking.
  useEffect(() => {
    if (audioState === 'running') return;
    const unlock = () => {
      engineRef.current?.unlockAudio();
    };
    window.addEventListener('pointerdown', unlock, { capture: true, passive: true });
    window.addEventListener('touchstart', unlock, { capture: true, passive: true });
    window.addEventListener('touchend', unlock, { capture: true, passive: true });
    window.addEventListener('click', unlock, { capture: true, passive: true });
    window.addEventListener('keydown', unlock, { capture: true, passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlock, { capture: true });
      window.removeEventListener('touchstart', unlock, { capture: true });
      window.removeEventListener('touchend', unlock, { capture: true });
      window.removeEventListener('click', unlock, { capture: true });
      window.removeEventListener('keydown', unlock, { capture: true });
    };
  }, [audioState]);

  useEffect(() => {
    engineRef.current?.applySettings(settings);
  }, [settings]);

  const ensureAudioReady = useCallback(() => {
    engineRef.current?.unlockAudio();
  }, []);

  const noteOn = useCallback((note: number, velocity: number) => {
    engineRef.current?.noteOn(note, velocity);
  }, []);

  const noteOff = useCallback((note: number) => {
    engineRef.current?.noteOff(note);
  }, []);

  const setDamper = useCallback((ccValue: number) => {
    engineRef.current?.setDamper(ccValue);
  }, []);

  const setSostenuto = useCallback((ccValue: number) => {
    engineRef.current?.setSostenuto(ccValue);
  }, []);

  const setSoft = useCallback((ccValue: number) => {
    engineRef.current?.setSoft(ccValue);
  }, []);

  const allNotesOff = useCallback(() => {
    engineRef.current?.allNotesOff();
  }, []);

  const scheduleRecordingAudio = useCallback((message: number[], deadline: number) => {
    transportRef.current ??= engineRef.current?.createTransport() ?? null;
    transportRef.current?.scheduleTransport(message, deadline);
  }, []);

  const cancelRecordingAudio = useCallback(() => {
    transportRef.current?.cancelTransport();
    transportRef.current = null;
  }, []);

  const scheduleReferenceAudio = useCallback((message: number[], deadline: number) => {
    referenceTransportRef.current ??= engineRef.current?.createTransport() ?? null;
    referenceTransportRef.current?.scheduleTransport(message, deadline);
  }, []);

  const cancelReferenceAudio = useCallback(() => {
    referenceTransportRef.current?.cancelTransport();
    referenceTransportRef.current = null;
  }, []);

  const renderRecordingWav = useCallback(async (
    take: RecordingTake, signal: AbortSignal, progress: (value: number) => void,
  ) => {
    const { renderTakeWav } = await import('../audio/renderTakeWav');
    const source = engineRef.current ?? new ConcertGrandEngine();
    if (!engineRef.current) source.applySettings(settings);
    return renderTakeWav(take, source, signal, progress);
  }, [settings]);

  const playMetronomeClick = useCallback((isAccent = false, deadline?: number) => {
    return engineRef.current?.playMetronomeClick(isAccent, deadline);
  }, []);

  const getDamperTauSeconds = useCallback(
    (sustainCc: number) =>
      computeDamperTauSeconds(
        sustainCc / 127,
        settings.halfDamperEnabled,
        settings.halfDamperCurve,
        60
      ),
    [settings.halfDamperCurve, settings.halfDamperEnabled]
  );

  return {
    sampleStatus,
    sampleProgress,
    audioState,
    keyboardState,
    ensureAudioReady,
    noteOn,
    noteOff,
    setDamper,
    setSostenuto,
    setSoft,
    allNotesOff,
    scheduleRecordingAudio,
    cancelRecordingAudio,
    scheduleReferenceAudio,
    cancelReferenceAudio,
    renderRecordingWav,
    playMetronomeClick,
    getDamperTauSeconds,
  };
}
