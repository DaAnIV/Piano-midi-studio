import { useEffect, useRef } from 'react';
import type { PedalId } from '../types/midi';

interface UseKeyboardShortcutsOptions {
  transpose: number;
  onNoteOn: (midi: number, velocity: number) => void;
  onNoteOff: (midi: number) => void;
  onPedalChange: (id: PedalId, value: number) => void;
}

const KEY_TO_MIDI: Record<string, number> = {
  KeyZ: 48, KeyS: 49, KeyX: 50, KeyD: 51, KeyC: 52, KeyV: 53, KeyG: 54,
  KeyB: 55, KeyH: 56, KeyN: 57, KeyJ: 58, KeyM: 59, Comma: 60,
  KeyQ: 60, Digit2: 61, KeyW: 62, Digit3: 63, KeyE: 64, KeyR: 65, Digit5: 66,
  KeyT: 67, Digit6: 68, KeyY: 69, Digit7: 70, KeyU: 71, KeyI: 72, Digit9: 73,
  KeyO: 74, Digit0: 75, KeyP: 76,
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
    const heldPedals = new Set<PedalId>();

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
      for (const pedalId of heldPedals) {
        onPedalChange(pedalId, 0);
      }
      heldPedals.clear();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.repeat || e.metaKey || e.ctrlKey || isInputFocused()) return;

      if (e.code === 'AltLeft' || e.code === 'AltRight') {
        heldPedals.add(3);
        onPedalChange(3, 127);
        return;
      }

      if (e.altKey) return;

      if (e.code === 'Space') {
        // Native controls need Space for activation. Letter keys still play after a button click.
        if (document.activeElement?.closest('button, summary, a[href], [role="button"], [role="tab"]')) return;
        e.preventDefault();
        heldPedals.add(1);
        onPedalChange(1, 127);
        return;
      }

      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
        heldPedals.add(2);
        onPedalChange(2, 127);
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
      if (e.code === 'Space') {
        if (heldPedals.delete(1)) {
          e.preventDefault();
          onPedalChange(1, 0);
        }
        return;
      }

      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
        if (heldPedals.delete(2)) {
          onPedalChange(2, 0);
        }
        return;
      }

      if (e.code === 'AltLeft' || e.code === 'AltRight') {
        if (heldPedals.delete(3)) {
          onPedalChange(3, 0);
        }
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
