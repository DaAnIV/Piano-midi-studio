import { memo, useEffect, useMemo, useState } from 'react';
import type { KeyboardVisualState } from '../types/midi';
import { liveChordSignature } from '../utils/liveChordSignature';
import type { detectLiveChord } from '../utils/chordDetector';

export const LiveChord = memo(function LiveChord({
  device,
  midi,
}: {
  device: KeyboardVisualState;
  midi: KeyboardVisualState;
}) {
  const [detect, setDetect] = useState<typeof detectLiveChord>();
  const { bass, pitchClasses } = useMemo(() => liveChordSignature([device, midi]), [device, midi]);
  const hasNotes = bass !== null;
  useEffect(() => {
    if (detect || !hasNotes) return;
    let active = true;
    void import('../utils/chordDetector').then(({ detectLiveChord }) => {
      if (active) setDetect(() => detectLiveChord);
    }).catch(() => {});
    return () => { active = false; };
  }, [detect, hasNotes]);
  const name = useMemo(() => detect?.(pitchClasses, bass) ?? null, [bass, detect, pitchClasses]);
  return (
    <output aria-label="Live chord" aria-live="off" className="block min-h-7 text-center font-mono text-xl font-semibold text-slate-900 dark:text-slate-100">
      {name}
    </output>
  );
});
