export type LivePlayMode = 'app-audio' | 'hw-thru' | 'hybrid';

export type SoundPresetId = 'yamaha-c5' | 'mellow-grand' | 'bright-stage' | 'electric-piano';

export interface DeviceSoundPreset {
  id: SoundPresetId;
  name: string;
  description: string;
  usesSamples: boolean;
}

export type PedalId = 1 | 2 | 3;

export type PedalFunction = 'sustain' | 'sostenuto' | 'soft' | 'off';

export type PedalSourceMode = 'piano' | 'external' | 'both';

export type PedalInputSource = 'piano' | 'external';

export type VelocityCurve = 'normal' | 'soft' | 'heavy' | 'fixed';

export type SampleEngineStatus = 'synth' | 'loading' | 'ready' | 'fallback';

export interface PedalCalibration {
  rest: number;
  pressed: number;
}

export interface PedalRawReading {
  source: PedalInputSource;
  cc: number;
  value: number;
}

export interface PedalConfig {
  id: PedalId;
  label: string;
  hardwareTag: string;
  fn: PedalFunction;
  cc: number;
  invert: boolean;
  continuous: boolean;
  source?: PedalInputSource;
  autoDetected?: boolean;
  calibration?: PedalCalibration;
}

export interface PedalDetectionCandidate {
  cc: number;
  source: PedalInputSource;
  firstValue: number;
  minValue: number;
  maxValue: number;
  lastValue: number;
  sawIntermediate: boolean;
  sampleCount: number;
  continuous: boolean;
  invert: boolean;
  suggestedFn: PedalFunction;
}

export interface MidiPortInfo {
  id: string;
  name: string;
  manufacturer: string;
  type: 'input' | 'output';
  transport?: 'usb' | 'bluetooth' | 'virtual';
}

export interface RecordedMidiEvent {
  /** Time in milliseconds from start of take */
  t: number;
  status: number;
  data1: number;
  data2: number;
}

interface RecordingTakeIdentity {
  id: string;
  name: string;
  createdAt: number;
  durationMs: number;
}

export interface RecordingTrack {
  id: 'part-1' | 'part-2';
  events: RecordedMidiEvent[];
  muted: boolean;
}

export type RecordingTake = RecordingTakeIdentity & (
  | { version?: 1; events: RecordedMidiEvent[] }
  | { version: 2; tracks: [RecordingTrack, RecordingTrack] }
);

export type MidiSource = 'keys' | 'pedal';

export interface MidiLogEntry {
  id: number;
  time: string;
  source: MidiSource | 'out' | 'sys';
  message: string;
}

export interface MidiOutSoundPreset {
  program: number;
  name: string;
  category: string;
}

export type StudioView = 'play' | 'train' | 'settings';

export type MidiActivity = Record<MidiSource | 'out', boolean>;

export type SettingsTab = 'general' | 'connections' | 'sound' | 'pedals';

export type ThemeMode = 'dark' | 'light';

export type ThemePreference = 'system' | 'light' | 'dark';

export type KeyboardZoomMode = 'full' | 'touch';

export interface PreferredMidiPorts {
  keyboardInputName: string;
  pedalInputName: string;
  outputName: string;
}

export type SamePianoThruMode = 'auto' | 'handoff' | 'on' | 'off';

export interface StudioSettings {
  theme: ThemeMode;
  keyboardZoom: KeyboardZoomMode;
  liveMode: LivePlayMode;
  soundPreset: SoundPresetId;
  showWaterfall: boolean;
  volume: number;
  reverb: number;
  brightness: number;
  halfDamperEnabled: boolean;
  halfDamperCurve: number;
  pedalSourceMode: PedalSourceMode;
  velocityCurve: VelocityCurve;
  transpose: number;
  tuningHz: number;
  hwSostenutoEmulation: boolean;
  mutePianoLocalControl: boolean;
  samePianoThruMode: SamePianoThruMode;
  waitForNote: boolean;
  midiOutProgram: number;
}

export interface KeyboardVisualState {
  activeNotes: Set<number>;
  sostenutoNotes: Set<number>;
  sustainNotes: Set<number>;
  voiceCount: number;
}

export interface DeviceProfile {
  id: string;
  deviceName: string;
  pedalDeviceName?: string;
  timingOffsets?: Partial<Record<'usb' | 'bluetooth' | 'virtual', number>>;
  updatedAt: number;
  settings: StudioSettings;
  pedals: PedalConfig[];
}
