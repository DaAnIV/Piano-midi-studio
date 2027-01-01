import { KEY_TO_MIDI } from '../utils/keyboardMidi';
import { useEffect, useRef } from 'react';
import type { PedalId } from '../types/midi';

interface UseKeyboardShortcutsOptions {
  transpose: number;
  onNoteOn: (midi: number, velocity: number) => void;
  onNoteOff: (midi: number) => void;
  onPedalChange: (id: PedalId, value: number) => void;
}

const PEDAL_BY_CODE: Partial<Record<string, PedalId>> = {
  Space: 1,
  ShiftLeft: 2,
  ShiftRight: 2,
  AltLeft: 3,
  AltRight: 3,
};

export function useKeyboardShortcuts({
  transpose,
  onNoteOn,
  onNoteOff,
  onPedalChange,
}: UseKeyboardShortcutsOptions) {
  const transposeRef = useRef(transpose);
  useEffect(() => {
    transposeRef.current = transpose;
  }, [transpose]);

  useEffect(() => {
    const pressedNotes = new Map<string, number>();
    const heldPedalCodes = new Map<string, PedalId>();

    const isInputFocused = () => {
      const el = document.activeElement;
      return (
        el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement ||
        el instanceof HTMLSelectElement
      );
    };

    const releaseAll = () => {
      for (const soundingMidi of pressedNotes.values()) {
        onNoteOff(soundingMidi);
      }
      pressedNotes.clear();
      for (const pedalId of new Set(heldPedalCodes.values())) {
        onPedalChange(pedalId, 0);
      }
      heldPedalCodes.clear();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.metaKey || e.ctrlKey || isInputFocused()) return;

      const pedalId = PEDAL_BY_CODE[e.code];
      if (e.altKey && pedalId !== 3) return;
      if (pedalId !== undefined) {
        if (e.code === 'Space') {
          if (document.activeElement?.closest('button, summary, a[href], [role="button"], [role="tab"]')) return;
          e.preventDefault();
        }
        if (heldPedalCodes.has(e.code)) return;
        const first = !Array.from(heldPedalCodes.values()).includes(pedalId);
        heldPedalCodes.set(e.code, pedalId);
        if (first) onPedalChange(pedalId, 127);
        return;
      }

      const midi = KEY_TO_MIDI[e.code];
      if (midi !== undefined && !pressedNotes.has(e.code)) {
        const soundingMidi = Math.max(21, Math.min(108, midi + transposeRef.current));
        pressedNotes.set(e.code, soundingMidi);
        onNoteOn(soundingMidi, 88);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      const pedalId = heldPedalCodes.get(e.code);
      if (pedalId !== undefined) {
        if (e.code === 'Space') e.preventDefault();
        heldPedalCodes.delete(e.code);
        if (!Array.from(heldPedalCodes.values()).includes(pedalId)) onPedalChange(pedalId, 0);
        return;
      }

      const soundingMidi = pressedNotes.get(e.code);
      if (soundingMidi !== undefined) {
        pressedNotes.delete(e.code);
        onNoteOff(soundingMidi);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', releaseAll);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', releaseAll);
      releaseAll();
    };
  }, [onNoteOff, onNoteOn, onPedalChange]);
}
