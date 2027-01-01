import type { MidiPortInfo } from '../types/midi';

export interface MidiInputPacket {
  portId: string;
  data: Uint8Array;
  /** Milliseconds on this page's performance.now() time base. */
  timestamp: number;
}

export interface MidiInputPort extends MidiPortInfo {
  state: 'connected' | 'disconnected';
  receive(handler: ((packet: MidiInputPacket) => void) | null): void;
}

export interface MidiOutputPort extends MidiPortInfo {
  state: 'connected' | 'disconnected';
  send(message: number[], timestamp?: number): void;
  clearScheduled?(): void;
}

export interface MidiConnection {
  readonly inputs: ReadonlyMap<string, MidiInputPort>;
  readonly outputs: ReadonlyMap<string, MidiOutputPort>;
  refresh?(): Promise<void>;
  subscribe(handler: () => void): void;
  dispose(): void | Promise<void>;
}

export interface MidiProvider {
  available(): boolean;
  connectBluetooth?(): Promise<boolean | void>;
  disconnectBluetooth?(): Promise<void>;
  connect(): Promise<MidiConnection>;
}

const inputAdapters = new WeakMap<MIDIInput, MidiInputPort>();
const outputAdapters = new WeakMap<MIDIOutput, MidiOutputPort>();

function getInput(port: MIDIInput): MidiInputPort {
  let input = inputAdapters.get(port);
  if (!input) {
    input = {
      id: port.id,
      name: port.name || 'USB MIDI Input',
      manufacturer: port.manufacturer || '',
      type: 'input',
      get state() { return port.state; },
      receive(handler) {
        port.onmidimessage = handler ? (event) => {
          if (event.data) handler({
            portId: port.id,
            data: event.data,
            timestamp: event.timeStamp,
          });
        } : null;
      },
    };
    inputAdapters.set(port, input);
  }
  return input;
}

function getOutput(port: MIDIOutput): MidiOutputPort {
  let output = outputAdapters.get(port);
  if (!output) {
    const schedulable = port as MIDIOutput & { clear?: () => void };
    output = {
      id: port.id,
      name: port.name || 'USB MIDI Output',
      manufacturer: port.manufacturer || '',
      type: 'output',
      get state() { return port.state; },
      send: (message, timestamp) => port.send(message, timestamp),
      clearScheduled: typeof schedulable.clear === 'function' ? () => schedulable.clear?.() : undefined,
    };
    outputAdapters.set(port, output);
  }
  return output;
}

export const browserMidi: MidiProvider = {
  available: () => typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function',
  async connect() {
    const access = await navigator.requestMIDIAccess({ sysex: false });
    return {
      get inputs() { return new Map(Array.from(access.inputs.values(), (port) => [port.id, getInput(port)])); },
      get outputs() { return new Map(Array.from(access.outputs.values(), (port) => [port.id, getOutput(port)])); },
      subscribe(handler) { access.onstatechange = handler; },
      dispose() {
        access.onstatechange = null;
        for (const port of access.inputs.values()) port.onmidimessage = null;
      },
    };
  },
};

/** Estimate the bridge offset at the midpoint of a native monotonic-clock request. */
export function mapMidiClock(jsBefore: number, jsAfter: number, nativeNow: number) {
  const offset = (jsBefore + jsAfter) / 2 - nativeNow;
  let last = -Infinity;
  return (nativeTimestamp: number) => {
    last = Math.max(last, Math.min(performance.now(), nativeTimestamp + offset));
    return last;
  };
}
