export const STAND_MIDI_CONTROL = 'studio-stand-midi-control';

export interface StandMidiControl {
  portId: string;
  cc: number;
  channel: number;
  value: number;
}

export type TurnDirection = -1 | 1;

export interface StandPedalBinding {
  portId: string;
  cc: number;
  channel: number;
  inverted: boolean;
}

export function isStandPedalMatch(binding: StandPedalBinding, event: StandMidiControl) {
  return binding.portId === event.portId && binding.channel === event.channel && binding.cc === event.cc;
}
