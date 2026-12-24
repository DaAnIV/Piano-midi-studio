import { useEffect } from 'react';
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
  useEffect(() => {
    const pressedCodes = new Set<string>();

    const isInputFocused = () => {
      const el = document.activeElement;
      return (
        el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement ||
        el instanceof HTMLSelectElement
      );
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || isInputFocused()) return;

      if (e.code === 'AltLeft' || e.code === 'AltRight') {
        onPedalChange(3, 127);
        return;
      }

      if (e.altKey) return;

      if (e.code === 'Space') {
        e.preventDefault();
        onPedalChange(1, 127);
        return;
      }

      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
        onPedalChange(2, 127);
        return;
      }

      const midi = KEY_TO_MIDI[e.code];
      if (midi !== undefined && !pressedCodes.has(e.code)) {
        pressedCodes.add(e.code);
        onNoteOn(midi + transpose, 88);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (isInputFocused()) return;

      if (e.code === 'Space') {
        e.preventDefault();
        onPedalChange(1, 0);
        return;
      }

      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') {
        onPedalChange(2, 0);
        return;
      }

      if (e.code === 'AltLeft' || e.code === 'AltRight') {
        onPedalChange(3, 0);
        return;
      }

      const midi = KEY_TO_MIDI[e.code];
      if (midi !== undefined && pressedCodes.has(e.code)) {
        pressedCodes.delete(e.code);
        onNoteOff(midi + transpose);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [onNoteOff, onNoteOn, onPedalChange, transpose]);
}
