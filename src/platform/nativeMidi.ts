import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { MidiPortInfo } from '../types/midi';
import { mapMidiClock, type MidiInputPacket, type MidiInputPort, type MidiOutputPort, type MidiProvider } from './midiProvider';

interface NativeMidiInput {
  portId: string;
  data: number[];
  /** Android System.nanoTime or iOS host-time clock, in milliseconds. */
  uptimeMs: number;
}

interface NativeMidiPlugin {
  connect(): Promise<{ ports: MidiPortInfo[]; uptimeMs: number }>;
  disconnect(): Promise<void>;
  connectBluetooth(): Promise<{ connected?: boolean } | void>;
  disconnectBluetooth(): Promise<void>;
  connectDirectUsbPedal(): Promise<{ portId?: string }>;
  send(options: { portId: string; data: number[] }): Promise<void>;
  setScreenAwake(options: { enabled: boolean }): Promise<void>;
  addListener(event: 'midiInput', listener: (event: NativeMidiInput) => void): Promise<PluginListenerHandle>;
  addListener(event: 'midiPortsChanged', listener: (event: { ports: MidiPortInfo[] }) => void): Promise<PluginListenerHandle>;
}

const native = registerPlugin<NativeMidiPlugin>('StudioMidi');
let wakeLocks = 0;

export function connectDirectUsbPedal() {
  return native.connectDirectUsbPedal();
}

export async function acquireNativeWakeLock() {
  wakeLocks++;
  try {
    await native.setScreenAwake({ enabled: true });
  } catch (error) {
    wakeLocks--;
    throw error;
  }
  let released = false;
  return {
    get released() { return released; },
    async release() {
      if (released) return;
      released = true;
      if (--wakeLocks === 0) await native.setScreenAwake({ enabled: false });
    },
  };
}

export const nativeMidi: MidiProvider = {
  available: () => Capacitor.isPluginAvailable('StudioMidi'),
  connectBluetooth: async () => (await native.connectBluetooth())?.connected,
  disconnectBluetooth: () => native.disconnectBluetooth(),
  async connect() {
    const subscriptions: PluginListenerHandle[] = [];
    const inputs = new Map<string, MidiInputPort>();
    const outputs = new Map<string, MidiOutputPort>();
    const receivers = new Map<string, (packet: MidiInputPacket) => void>();
    let onChange = () => {};
    let clock: ((uptime: number) => number) | undefined;
    let portEvent: MidiPortInfo[] | undefined;

    const refresh = (ports: MidiPortInfo[]) => {
      const next = new Set(ports.map((port) => port.id));
      for (const entry of inputs.values()) {
        if (next.has(entry.id)) continue;
        entry.state = 'disconnected';
        inputs.delete(entry.id);
        receivers.delete(entry.id);
      }
      for (const entry of outputs.values()) {
        if (next.has(entry.id)) continue;
        entry.state = 'disconnected';
        outputs.delete(entry.id);
      }
      for (const port of ports) {
        if (port.type === 'input' && !inputs.has(port.id)) {
          inputs.set(port.id, {
            ...port,
            state: 'connected',
            receive(handler) {
              if (handler) receivers.set(port.id, handler);
              else receivers.delete(port.id);
            },
          });
        } else if (port.type === 'output' && !outputs.has(port.id)) {
          outputs.set(port.id, {
            ...port,
            state: 'connected',
            send: (data) => { void native.send({ portId: port.id, data }).catch(() => {}); },
          });
        }
      }
      onChange();
    };

    const dispose = async () => {
      receivers.clear();
      await Promise.allSettled(subscriptions.splice(0).map((listener) => listener.remove()));
      await native.disconnect();
    };

    try {
      subscriptions.push(await native.addListener('midiInput', (event) => {
        if (!clock || !Number.isFinite(event.uptimeMs)) return;
        receivers.get(event.portId)?.({
          portId: event.portId,
          data: Uint8Array.from(event.data),
          timestamp: clock(event.uptimeMs),
        });
      }));
      subscriptions.push(await native.addListener('midiPortsChanged', ({ ports }) => {
        if (clock) refresh(ports);
        else portEvent = ports;
      }));
      const before = performance.now();
      const snapshot = await native.connect();
      clock = mapMidiClock(before, performance.now(), snapshot.uptimeMs);
      refresh(portEvent ?? snapshot.ports);
      return {
        inputs,
        outputs,
        refresh: Capacitor.getPlatform() === 'android' ? async () => { await native.connect(); } : undefined,
        subscribe(handler) { onChange = handler; },
        dispose,
      };
    } catch (error) {
      await dispose().catch(() => {});
      throw error;
    }
  },
};
