import { useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardVisualState } from '../types/midi';

/**
 * Lightweight zero-audio visual state tracker for notes and pedals played
 * without the local Web Audio synth (e.g., MIDI Out Thru mode or Training
 * playback routed solely to Piano Out). Keeps the 88-key keyboard highlights,
 * live scrolling waterfall roll, and active/voice readout fully responsive.
 */
export function useVisualKeyboard(halfDamperEnabled: boolean) {
  const halfDamperRef = useRef(halfDamperEnabled);
  useEffect(() => {
    halfDamperRef.current = halfDamperEnabled;
  }, [halfDamperEnabled]);

  const activeNotesRef = useRef<Set<number>>(new Set());
  const sostenutoNotesRef = useRef<Set<number>>(new Set());
  const sustainNotesRef = useRef<Set<number>>(new Set());
  const damperCcRef = useRef<number>(0);
  const sostenutoOnRef = useRef<boolean>(false);

  const [keyboardState, setKeyboardState] = useState<KeyboardVisualState>({
    activeNotes: new Set<number>(),
    sostenutoNotes: new Set<number>(),
    sustainNotes: new Set<number>(),
    voiceCount: 0,
  });

  const emitState = useCallback(() => {
    const activeNotes = new Set(activeNotesRef.current);
    const sostenutoNotes = new Set(sostenutoNotesRef.current);
    const sustainNotes = new Set(sustainNotesRef.current);
    const unique = new Set<number>([...activeNotes, ...sostenutoNotes, ...sustainNotes]);

    setKeyboardState({
      activeNotes,
      sostenutoNotes,
      sustainNotes,
      voiceCount: unique.size,
    });
  }, []);

  const isDamperHolding = () =>
    halfDamperRef.current ? damperCcRef.current >= 20 : damperCcRef.current >= 64;

  const noteOn = useCallback(
    (note: number) => {
      const clamped = Math.max(21, Math.min(108, Math.round(note)));
      activeNotesRef.current.add(clamped);
      sustainNotesRef.current.delete(clamped);
      emitState();
    },
    [emitState]
  );

  const noteOff = useCallback(
    (note: number) => {
      const clamped = Math.max(21, Math.min(108, Math.round(note)));
      const wasActive = activeNotesRef.current.delete(clamped);
      if (!wasActive) return;

      if (!sostenutoNotesRef.current.has(clamped) && isDamperHolding()) {
        sustainNotesRef.current.add(clamped);
      }
      emitState();
    },
    [emitState]
  );

  const setDamper = useCallback(
    (ccValue: number) => {
      const v = Math.max(0, Math.min(127, Math.round(ccValue)));
      damperCcRef.current = v;
      if (!isDamperHolding() && sustainNotesRef.current.size > 0) {
        sustainNotesRef.current.clear();
        emitState();
      }
    },
    [emitState]
  );

  const setSostenuto = useCallback(
    (ccValue: number) => {
      const wasOn = sostenutoOnRef.current;
      const isOn = ccValue >= 64;
      sostenutoOnRef.current = isOn;

      if (!wasOn && isOn) {
        sostenutoNotesRef.current = new Set(activeNotesRef.current);
        emitState();
      } else if (wasOn && !isOn) {
        if (sostenutoNotesRef.current.size > 0) {
          if (isDamperHolding()) {
            for (const note of sostenutoNotesRef.current) {
              if (!activeNotesRef.current.has(note)) {
                sustainNotesRef.current.add(note);
              }
            }
          }
          sostenutoNotesRef.current.clear();
          emitState();
        }
      }
    },
    [emitState]
  );

  const allNotesOff = useCallback(() => {
    const hadAny =
      activeNotesRef.current.size > 0 ||
      sostenutoNotesRef.current.size > 0 ||
      sustainNotesRef.current.size > 0;
    activeNotesRef.current.clear();
    sostenutoNotesRef.current.clear();
    sustainNotesRef.current.clear();
    damperCcRef.current = 0;
    sostenutoOnRef.current = false;
    if (hadAny) {
      emitState();
    }
  }, [emitState]);

  return {
    keyboardState,
    noteOn,
    noteOff,
    setDamper,
    setSostenuto,
    allNotesOff,
  };
}
