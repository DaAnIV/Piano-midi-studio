import type { MidiPortInfo, MidiSource, PreferredMidiPorts } from '../types/midi';
import { encodeBleMidiPacket, parseBleMidiPacket } from '../utils/midiProtocol';

const BLE_MIDI_SERVICE_UUID = '03b80e5a-ede8-4b33-a751-6ce34ec4c700';
const BLE_MIDI_CHAR_UUID = '7772e5db-3868-4112-a1a9-f2669d106bf3';

export interface MidiManagerCallbacks {
  onMidiMessage: (source: MidiSource, data: Uint8Array) => void;
  onPortsChanged: (inputs: MidiPortInfo[], outputs: MidiPortInfo[], autoSelected: {
    keyboardInputId: string;
    pedalInputId: string;
    outputId: string;
  }) => void;
  onBleStateChanged: (connected: boolean, deviceName: string | null) => void;
  onLog: (source: MidiSource | 'out' | 'sys', message: string) => void;
}

// Minimal Web Bluetooth typing so TypeScript stays strict without extra @types packages
interface BleCharacteristicLike extends EventTarget {
  value?: DataView;
  startNotifications: () => Promise<BleCharacteristicLike>;
  writeValueWithoutResponse?: (value: BufferSource) => Promise<void>;
  writeValue: (value: BufferSource) => Promise<void>;
}

interface BleDeviceLike extends EventTarget {
  name?: string;
  gatt?: {
    connected: boolean;
    connect: () => Promise<{
      getPrimaryService: (uuid: string) => Promise<{
        getCharacteristic: (uuid: string) => Promise<BleCharacteristicLike>;
      }>;
    }>;
    disconnect: () => void;
  };
}

export class StudioMidiManager {
  private midiAccess: MIDIAccess | null = null;
  private keyboardInputId = '';
  private pedalInputId = '';
  private outputId = '';
  private preferredPorts: PreferredMidiPorts = {
    keyboardInputName: '',
    pedalInputName: '',
    outputName: '',
  };

  private bleDevice: BleDeviceLike | null = null;
  private bleChar: BleCharacteristicLike | null = null;
  private bleWriteQueue: Promise<void> = Promise.resolve();

  private callbacks: MidiManagerCallbacks;

  constructor(callbacks: MidiManagerCallbacks, preferredPorts?: PreferredMidiPorts) {
    this.callbacks = callbacks;
    if (preferredPorts) {
      this.preferredPorts = { ...preferredPorts };
    }
  }

  public setPreferredPorts(preferredPorts: PreferredMidiPorts): void {
    this.preferredPorts = { ...preferredPorts };
  }

  public isWebMidiSupported(): boolean {
    return typeof navigator !== 'undefined' && typeof navigator.requestMIDIAccess === 'function';
  }

  public isWebBluetoothSupported(): boolean {
    return (
      typeof navigator !== 'undefined' &&
      'bluetooth' in navigator &&
      typeof (navigator as unknown as { bluetooth?: { requestDevice?: unknown } }).bluetooth
        ?.requestDevice === 'function'
    );
  }

  /**
   * Connects any BLE MIDI keyboard or controller via Web Bluetooth GATT.
   */
  public async connectBluetoothMidi(): Promise<boolean> {
    if (!this.isWebBluetoothSupported()) {
      this.callbacks.onLog('sys', 'Web Bluetooth is unavailable in this browser (use Chrome/Edge/Bluefy).');
      return false;
    }

    try {
      const navBt = (
        navigator as unknown as {
          bluetooth: {
            requestDevice: (opts: {
              filters: Array<{ services: string[] }>;
            }) => Promise<BleDeviceLike>;
          };
        }
      ).bluetooth;

      const device = await navBt.requestDevice({
        filters: [{ services: [BLE_MIDI_SERVICE_UUID] }],
      });

      this.disconnectBluetooth();

      device.addEventListener('gattserverdisconnected', () => {
        this.bleChar = null;
        this.callbacks.onBleStateChanged(false, null);
        this.callbacks.onLog('sys', `BLE MIDI disconnected (${device.name ?? 'Bluetooth Device'}).`);
      });

      const server = await device.gatt?.connect();
      if (!server) throw new Error('GATT server connection failed');

      const service = await server.getPrimaryService(BLE_MIDI_SERVICE_UUID);
      const characteristic = await service.getCharacteristic(BLE_MIDI_CHAR_UUID);

      await characteristic.startNotifications();
      characteristic.addEventListener('characteristicvaluechanged', (event: Event) => {
        const target = event.target as BleCharacteristicLike | null;
        if (!target?.value) return;
        const msgs = parseBleMidiPacket(target.value);
        for (const msg of msgs) {
          this.callbacks.onMidiMessage('keys', msg);
        }
      });

      this.bleDevice = device;
      this.bleChar = characteristic;
      const name = device.name || 'Bluetooth MIDI';
      this.callbacks.onBleStateChanged(true, name);
      this.callbacks.onLog('sys', `Connected BLE MIDI: ${name}`);
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Bluetooth pairing cancelled';
      this.callbacks.onLog('sys', `BLE connect: ${msg}`);
      return false;
    }
  }

  public disconnectBluetooth(): void {
    if (this.bleDevice?.gatt?.connected) {
      this.bleDevice.gatt.disconnect();
    }
    this.bleDevice = null;
    this.bleChar = null;
    this.callbacks.onBleStateChanged(false, null);
  }

  /**
   * Connects USB Web MIDI devices (keyboards, controllers, and pedal interfaces).
   */
  public async connectUsbMidi(): Promise<boolean> {
    if (!this.isWebMidiSupported()) {
      this.callbacks.onLog('sys', 'Web MIDI API is unavailable in this browser (use Chrome/Edge).');
      return false;
    }

    try {
      const access = await navigator.requestMIDIAccess({ sysex: false });
      this.midiAccess = access;
      access.onstatechange = () => {
        this.refreshUsbPorts();
      };
      this.refreshUsbPorts();
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'MIDI permission denied';
      this.callbacks.onLog('sys', `USB MIDI error: ${msg}`);
      return false;
    }
  }

  public setPortRouting(routing: {
    keyboardInputId?: string;
    pedalInputId?: string;
    outputId?: string;
  }): void {
    if (routing.keyboardInputId !== undefined) this.keyboardInputId = routing.keyboardInputId;
    if (routing.pedalInputId !== undefined) this.pedalInputId = routing.pedalInputId;
    if (routing.outputId !== undefined) this.outputId = routing.outputId;
    this.bindInputListeners();
  }

  public sendMidiOut(message: number[]): void {
    // 1. Send to selected USB MIDI output if configured
    if (this.midiAccess && this.outputId) {
      const out = this.midiAccess.outputs.get(this.outputId);
      if (out) {
        try {
          out.send(message);
        } catch {
          // Ignore disconnected port errors
        }
      }
    }

    // 2. Send back over BLE MIDI if connected
    if (this.bleChar && this.bleDevice?.gatt?.connected) {
      const packet = encodeBleMidiPacket(message);
      const char = this.bleChar;
      this.bleWriteQueue = this.bleWriteQueue
        .then(async () => {
          if (char.writeValueWithoutResponse) {
            await char.writeValueWithoutResponse(packet);
          } else {
            await char.writeValue(packet);
          }
        })
        .catch(() => {
          // Avoid unhandled rejection if BLE drops mid-write
        });
    }
  }

  public hasHardwareOutput(): boolean {
    const hasUsbOut = Boolean(this.midiAccess && this.outputId && this.midiAccess.outputs.get(this.outputId));
    const hasBleOut = Boolean(this.bleChar && this.bleDevice?.gatt?.connected);
    return hasUsbOut || hasBleOut;
  }

  public dispose(): void {
    this.disconnectBluetooth();
    if (this.midiAccess) {
      for (const input of this.midiAccess.inputs.values()) {
        input.onmidimessage = null;
      }
      this.midiAccess.onstatechange = null;
    }
  }

  private refreshUsbPorts(): void {
    if (!this.midiAccess) return;

    const inputs: MidiPortInfo[] = [];
    const outputs: MidiPortInfo[] = [];

    for (const input of this.midiAccess.inputs.values()) {
      inputs.push({
        id: input.id,
        name: input.name || 'USB MIDI Input',
        manufacturer: input.manufacturer || '',
        type: 'input',
      });
    }

    for (const output of this.midiAccess.outputs.values()) {
      outputs.push({
        id: output.id,
        name: output.name || 'USB MIDI Output',
        manufacturer: output.manufacturer || '',
        type: 'output',
      });
    }

    // Prioritize saved preferred port names first, then auto-match dedicated pedal/keyboard ports
    if (!this.pedalInputId || !inputs.some((p) => p.id === this.pedalInputId)) {
      const savedPedal = this.preferredPorts.pedalInputName
        ? inputs.find((p) => p.name === this.preferredPorts.pedalInputName)
        : undefined;
      const autoPedal = inputs.find((p) =>
        /pedal|foot|controller|mpc/i.test(`${p.name} ${p.manufacturer}`)
      );
      this.pedalInputId = savedPedal?.id ?? autoPedal?.id ?? (inputs.length === 1 ? inputs[0].id : '');
    }

    if (!this.keyboardInputId || !inputs.some((p) => p.id === this.keyboardInputId)) {
      const savedKb = this.preferredPorts.keyboardInputName
        ? inputs.find((p) => p.name === this.preferredPorts.keyboardInputName)
        : undefined;
      const autoKb = inputs.find(
        (p) => p.id !== this.pedalInputId && /piano|keyboard|synth|stage|keys/i.test(`${p.name} ${p.manufacturer}`)
      );
      const fallback = inputs.find((p) => p.id !== this.pedalInputId);
      this.keyboardInputId = savedKb?.id ?? autoKb?.id ?? fallback?.id ?? '';
    }

    if (!this.outputId || !outputs.some((p) => p.id === this.outputId)) {
      const savedOut = this.preferredPorts.outputName
        ? outputs.find((p) => p.name === this.preferredPorts.outputName)
        : undefined;
      const autoOut = outputs.find((p) =>
        /piano|keyboard|synth|stage|keys/i.test(`${p.name} ${p.manufacturer}`)
      );
      this.outputId = savedOut?.id ?? autoOut?.id ?? outputs[0]?.id ?? '';
    }

    this.bindInputListeners();
    this.callbacks.onPortsChanged(inputs, outputs, {
      keyboardInputId: this.keyboardInputId,
      pedalInputId: this.pedalInputId,
      outputId: this.outputId,
    });

    if (inputs.length > 0) {
      this.callbacks.onLog(
        'sys',
        `USB MIDI ready: ${inputs.map((i) => i.name).join(', ')}`
      );
    } else {
      this.callbacks.onLog('sys', 'USB MIDI scanned: no USB MIDI devices currently plugged in.');
    }
  }

  private bindInputListeners(): void {
    if (!this.midiAccess) return;

    for (const input of this.midiAccess.inputs.values()) {
      const isPedalPort = input.id === this.pedalInputId;
      const isKbPort = input.id === this.keyboardInputId;

      if (isPedalPort || isKbPort) {
        input.onmidimessage = (ev: MIDIMessageEvent) => {
          if (!ev.data || ev.data.length === 0) return;
          const source: MidiSource = isPedalPort ? 'pedal' : 'keys';
          this.callbacks.onMidiMessage(source, ev.data);
        };
      } else {
        input.onmidimessage = null;
      }
    }
  }
}
