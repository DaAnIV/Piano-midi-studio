import type { LivePlayMode } from '../types/midi';
import { SegmentedRadioGroup } from './SegmentedRadioGroup';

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
  return <SegmentedRadioGroup label="Live play mode" options={modes} value={liveMode} onChange={onChangeLiveMode} />;
}
