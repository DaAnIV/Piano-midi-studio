import { useCallback, useEffect, useRef, useState } from 'react';
import { ConcertGrandEngine } from '../audio/pianoEngine';
import type {
  KeyboardVisualState,
  SampleEngineStatus,
  StudioSettings,
} from '../types/midi';

export function useAudioEngine(settings: StudioSettings) {
  const engineRef = useRef<ConcertGrandEngine | null>(null);
  const [sampleStatus, setSampleStatus] = useState<SampleEngineStatus>('synth');
  const [sampleProgress, setSampleProgress] = useState(0);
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
      engine.allNotesOff();
    };
  }, []);

  useEffect(() => {
    engineRef.current?.applySettings(settings);
  }, [settings]);

  const ensureAudioReady = useCallback(() => {
    engineRef.current?.ensureContext();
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

  const getDamperTauSeconds = useCallback((sustainCc: number) => {
    const norm = sustainCc / 127;
    if (!settings.halfDamperEnabled) return norm >= 0.5 ? Infinity : 0.085;
    if (norm >= 0.8) return Infinity;
    if (norm < 0.15) return 0.08;
    const zonePos = (norm - 0.15) / 0.65;
    const shaped = Math.pow(zonePos, 1 / Math.max(0.4, settings.halfDamperCurve));
    return 0.16 * Math.pow(20, shaped);
  }, [settings.halfDamperCurve, settings.halfDamperEnabled]);

  return {
    sampleStatus,
    sampleProgress,
    keyboardState,
    ensureAudioReady,
    noteOn,
    noteOff,
    setDamper,
    setSostenuto,
    setSoft,
    allNotesOff,
    getDamperTauSeconds,
  };
}
