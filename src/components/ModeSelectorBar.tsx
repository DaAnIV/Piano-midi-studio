import { useId } from 'react';
import type { LivePlayMode } from '../types/midi';

const modes: Array<{ id: LivePlayMode; label: string }> = [
  { id: 'app-audio', label: 'Device Audio' },
  { id: 'hw-thru', label: 'MIDI Out Thru' },
  { id: 'hybrid', label: 'Hybrid Layer' },
];

interface ModeSelectorBarProps {
  liveMode: LivePlayMode;
  onChangeLiveMode: (mode: LivePlayMode) => void;
}

export function ModeSelectorBar({ liveMode, onChangeLiveMode }: ModeSelectorBarProps) {
  const name = useId();
  return (
    <fieldset className="flex flex-wrap gap-x-3 text-sm">
      <legend className="text-xs font-semibold">Live play mode</legend>
      {modes.map(({ id, label }) => (
        <label key={id} className="flex min-h-11 items-center gap-2">
          <input
            type="radio"
            name={name}
            checked={liveMode === id}
            onChange={() => onChangeLiveMode(id)}
          />
          {label}
        </label>
      ))}
    </fieldset>
  );
}
