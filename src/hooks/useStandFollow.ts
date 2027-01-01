import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TrainingPiece } from '../types/training';
import { createStandFollower, STAND_MIDI_NOTE, type FollowResult, type StandMidiNote } from '../utils/standFollow';

export function useStandFollow({
  enabled, piece, transpose, measure, onAdvance,
}: {
  enabled: boolean;
  piece: TrainingPiece;
  transpose: number;
  measure: number;
  onAdvance: (measure: number) => void;
}) {
  const player = useMemo(() => enabled ? createStandFollower(piece, transpose) : null, [enabled, piece, transpose]);
  const currentMeasure = useRef(measure);
  currentMeasure.current = measure;
  const [status, setStatus] = useState<FollowResult['status']>('waiting');
  const [cursor, setCursor] = useState<{ measure: number; beat: number } | null>(null);

  const reset = useCallback((anchor: number) => {
    player?.reset(anchor);
    setStatus('waiting');
    setCursor(null);
  }, [player]);

  useEffect(() => {
    if (!player) return;
    reset(currentMeasure.current);
    const input = (event: Event) => {
      const result = player.input((event as CustomEvent<StandMidiNote>).detail);
      if (!result) return;
      setStatus(result.status);
      if ('measure' in result) {
        const { measure, beat } = result;
        setCursor({ measure, beat });
        onAdvance(measure);
      }
    };
    const disconnect = () => reset(currentMeasure.current);
    document.addEventListener(STAND_MIDI_NOTE, input);
    document.addEventListener('studio-midi-disconnected', disconnect);
    return () => {
      document.removeEventListener(STAND_MIDI_NOTE, input);
      document.removeEventListener('studio-midi-disconnected', disconnect);
    };
  }, [onAdvance, player, reset]);

  return { cursor: enabled ? cursor : null, status, reset };
}
