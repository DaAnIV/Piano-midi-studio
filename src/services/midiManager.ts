import type {
  LivePlayMode,
  MidiPortInfo,
  MidiSource,
  PedalConfig,
  PreferredMidiPorts,
  SamePianoThruMode,
  VelocityCurve,
} from '../types/midi';
import { encodeBleMidiPacket, parseBleMidiPacket } from '../utils/midiProtocol';

import { browserMidi, type MidiConnection, type MidiInputPacket, type MidiOutputPort, type MidiProvider } from '../platform/midiProvider';
import { isNativeShell } from '../platform/capacitorEnvironment';
import { ScheduledMidiOutput } from './scheduledMidiOutput';
import { MidiVoiceOwners, type MidiVoiceSource } from './midiVoiceOwners';

const BLE_MIDI_SERVICE_UUID = '03b80e5a-ede8-4b33-a751-6ce34ec4c700';
const BLE_MIDI_CHAR_UUID = '7772e5db-3868-4112-a1a9-f2669d106bf3';

export interface MidiManagerCallbacks {
  onMidiMessage: (source: MidiSource, data: Uint8Array, fromExternalPedalPort: boolean, packet: MidiInputPacket) => void;
  onConnectionLost?: () => void;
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
  id: string;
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

const KNOWN_KEYBOARD_PORT_PATTERN =
  /\b(roland|fp-?\d+\w*|rd-?\d+\w*|rp-?\d+\w*|hp-?\d+\w*|lx-?\d+\w*|gp-?\d+\w*|go:piano|yamaha|p-?\d+\w*|clp-?\d*\w*|cvp-?\d*\w*|dgx-?\d*\w*|psr-?\w+|cp\d+|yc\d+|kawai|es-?\d+\w*|ca-?\d+\w*|cn-?\d+\w*|mp\d+|casio|px-?\w+|cdp-?\w+|ct-?s\d+|korg|sv-?\d+\w*|d1|b[12]\b|nord|piano|keyboard|keystation|keylab|komplete|novation|arturia|akai|studiologic|kurzweil|dexibell|synth|stage|keys|digital\s*piano)\b/i;

const DEDICATED_EXTERNAL_PEDAL_PORT_PATTERN =
  /\b(pedal|foot|doremidi|mpc-?\d*\w*|audiofront|midi\s*expression|beatbars|airturn|pageflip|fcb\s*1010|morningstar|disaster\s*area|pirate\s*midi|sustain\s*(adapter|interface|box)|exp\s*pedal|expression\s*pedal)\b/i;

const STANDARD_PEDAL_CCS = new Set([64, 66, 67]);

function normalizePortMatchText(port: Pick<MidiPortInfo, 'name' | 'manufacturer'>): string {
  return `${port.name} ${port.manufacturer}`.replace(/[_/]+/g, ' ').trim();
}

export function isKnownKeyboardPort(port: Pick<MidiPortInfo, 'name' | 'manufacturer'>): boolean {
  return KNOWN_KEYBOARD_PORT_PATTERN.test(normalizePortMatchText(port));
}

export function isDedicatedExternalPedalPort(
  port: Pick<MidiPortInfo, 'name' | 'manufacturer'>
): boolean {
  if (isKnownKeyboardPort(port)) return false;
  return DEDICATED_EXTERNAL_PEDAL_PORT_PATTERN.test(normalizePortMatchText(port));
}

export function hasCustomPedalRouting(
  pedals: ReadonlyArray<Pick<PedalConfig, 'fn' | 'cc' | 'invert' | 'calibration'>>
): boolean {
  const active = pedals.filter((p) => p.fn !== 'off');
  if (active.length > 1) return true;
  return active.some(
    (p) =>
      p.fn === 'sostenuto' ||
      p.fn === 'soft' ||
      p.invert ||
      Boolean(p.calibration) ||
      (p.fn === 'sustain' && p.cc !== 64)
  );
}

export function shouldSendMidiThru(params: {
  liveMode: LivePlayMode;
  fromHardwarePiano: boolean;
  isSameOutputAsPiano: boolean;
  samePianoThruMode: SamePianoThruMode;
  hasExternalPedalPort: boolean;
  hasCustomPedalRouting: boolean;
  transpose: number;
  velocityCurve: VelocityCurve;
  midiOutProgram: number;
  isTransformedPedal?: boolean;
}): boolean {
  if (params.liveMode !== 'hw-thru' && params.liveMode !== 'hybrid') return false;
  if (!params.fromHardwarePiano || !params.isSameOutputAsPiano || params.isTransformedPedal) {
    return true;
  }
  if (params.samePianoThruMode === 'on' || params.samePianoThruMode === 'handoff') return true;
  if (params.samePianoThruMode === 'off') return false;
  return (
    params.hasExternalPedalPort ||
    params.hasCustomPedalRouting ||
    params.transpose !== 0 ||
    params.velocityCurve !== 'normal' ||
    params.midiOutProgram !== 0
  );
}

export function shouldUseSamePianoHandoff(params: {
  liveMode: LivePlayMode;
  fromHardwarePiano: boolean;
  isSameOutputAsPiano: boolean;
  samePianoThruMode: SamePianoThruMode;
  transpose: number;
}): boolean {
  return (
    (params.liveMode === 'hw-thru' || params.liveMode === 'hybrid') &&
    params.fromHardwarePiano &&
    params.isSameOutputAsPiano &&
    params.samePianoThruMode === 'handoff' &&
    params.transpose === 0
  );
}

export function migrateLegacySamePianoThruMode(raw: {
  samePianoThruMode?: unknown;
  echoKeyboardToSamePiano?: unknown;
}): SamePianoThruMode {
  if (
    raw.samePianoThruMode === 'auto' ||
    raw.samePianoThruMode === 'handoff' ||
    raw.samePianoThruMode === 'on' ||
    raw.samePianoThruMode === 'off'
  ) {
    return raw.samePianoThruMode;
  }
  if (raw.echoKeyboardToSamePiano === true) {
    return 'on';
  }
  return 'auto';
}

export function classifyIncomingMidiSource(
  portRole: 'keyboard' | 'external-pedal' | 'both',
  data: Uint8Array
): MidiSource {
  if (portRole === 'external-pedal') return 'pedal';
  const status = data[0] ?? 0;
  const cmd = status & 0xf0;
  const cc = data[1] ?? -1;
  // Built-in piano sustain/sostenuto/soft pedals send CC 64/66/67 on the keyboard port
  if (cmd === 0xb0 && STANDARD_PEDAL_CCS.has(cc)) {
    return 'pedal';
  }
  return 'keys';
}

function normalizeMidiDeviceToken(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(roland|yamaha|kawai|casio|korg|nord|bluetooth|ble|midi|usb|input|output|in|out|port)\b/gi, ' ')
    .replace(/[^a-z0-9]+/g, '')
    .trim();
}

export function isSameMidiDeviceName(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return false;
  const al = a.trim().toLowerCase();
  const bl = b.trim().toLowerCase();
  if (!al || !bl) return false;
  if (al === bl || al.includes(bl) || bl.includes(al)) return true;
  const ta = normalizeMidiDeviceToken(al);
  const tb = normalizeMidiDeviceToken(bl);
  if (ta.length >= 3 && tb.length >= 3) {
    return ta === tb || ta.includes(tb) || tb.includes(ta);
  }
  return false;
}

export function resolveAutoPortRouting(params: {
  inputs: MidiPortInfo[];
  outputs: MidiPortInfo[];
  current: { keyboardInputId: string; pedalInputId: string; outputId: string };
  preferred: PreferredMidiPorts;
  bleConnected: boolean;
  bleDeviceName?: string | null;
}): { keyboardInputId: string; pedalInputId: string; outputId: string } {
  const { inputs, outputs, current, preferred, bleConnected, bleDeviceName } = params;

  const isSameAsBlePort = (port: MidiPortInfo): boolean => {
    if (!bleConnected) return false;
    if (bleDeviceName && isSameMidiDeviceName(port.name, bleDeviceName)) {
      return true;
    }
    return /\b(bluetooth|ble)\b/i.test(port.name);
  };

  // Detect stale preference where a known digital piano (e.g. Roland FP-10) was previously saved as pedal input
  const savedPedalPort = preferred.pedalInputName
    ? inputs.find((p) => p.name === preferred.pedalInputName)
    : undefined;
  const isStaleMisclassifiedPedalPref = Boolean(
    savedPedalPort &&
      isKnownKeyboardPort(savedPedalPort) &&
      (!preferred.keyboardInputName || preferred.keyboardInputName === preferred.pedalInputName)
  );

  // 1. Assign Keyboard Input FIRST (digital pianos & generic USB MIDI devices default to Keyboard)
  const currentKbPort = current.keyboardInputId
    ? inputs.find((p) => p.id === current.keyboardInputId)
    : undefined;
  let keyboardInputId =
    currentKbPort && !isSameAsBlePort(currentKbPort) ? currentKbPort.id : '';

  if (!keyboardInputId) {
    const savedKb = preferred.keyboardInputName
      ? inputs.find((p) => p.name === preferred.keyboardInputName && !isSameAsBlePort(p))
      : undefined;
    const knownKb = inputs.find((p) => !isSameAsBlePort(p) && isKnownKeyboardPort(p));
    const genericNonPedalKb = !bleConnected
      ? inputs.find((p) => !isDedicatedExternalPedalPort(p))
      : undefined;

    keyboardInputId = savedKb?.id ?? knownKb?.id ?? genericNonPedalKb?.id ?? '';
  }

  // 2. Assign External Pedal Interface Input SECOND (only dedicated external pedal boxes, NEVER single-port pianos)
  let pedalInputId =
    current.pedalInputId &&
    current.pedalInputId !== keyboardInputId &&
    inputs.some((p) => p.id === current.pedalInputId)
      ? current.pedalInputId
      : '';

  // If the current pedalInputId was a known piano that isn't an external pedal box and no keyboard was set, clear it
  if (pedalInputId) {
    const currentPedalPort = inputs.find((p) => p.id === pedalInputId);
    if (
      currentPedalPort &&
      isKnownKeyboardPort(currentPedalPort) &&
      preferred.pedalInputName !== currentPedalPort.name
    ) {
      pedalInputId = '';
    }
  }

  if (!pedalInputId) {
    const validSavedPedal =
      !isStaleMisclassifiedPedalPref && savedPedalPort && savedPedalPort.id !== keyboardInputId
        ? savedPedalPort
        : undefined;
    const autoExternalPedal = inputs.find(
      (p) => p.id !== keyboardInputId && !isSameAsBlePort(p) && isDedicatedExternalPedalPort(p)
    );
    pedalInputId = validSavedPedal?.id ?? autoExternalPedal?.id ?? '';
  }

  // 3. Assign Hardware MIDI Output (prefer matching output of the connected keyboard, never duplicating BLE)
  const currentOutPort = current.outputId
    ? outputs.find((p) => p.id === current.outputId)
    : undefined;
  let outputId =
    currentOutPort && !isSameAsBlePort(currentOutPort) ? currentOutPort.id : '';

  if (!outputId) {
    const savedOut = preferred.outputName
      ? outputs.find((p) => p.name === preferred.outputName && !isSameAsBlePort(p))
      : undefined;
    const activeKbPort = inputs.find((p) => p.id === keyboardInputId);
    const matchingKbOut = activeKbPort
      ? outputs.find((p) => !isSameAsBlePort(p) && isSameMidiDeviceName(p.name, activeKbPort.name))
      : undefined;
    const knownKbOut = outputs.find((p) => !isSameAsBlePort(p) && isKnownKeyboardPort(p));
    const nonPedalOut = outputs.find(
      (p) => !isSameAsBlePort(p) && !isDedicatedExternalPedalPort(p)
    );
    outputId = savedOut?.id ?? matchingKbOut?.id ?? knownKbOut?.id ?? nonPedalOut?.id ?? '';
  }

  return { keyboardInputId, pedalInputId, outputId };
}

export class StudioMidiManager {
  private midiAccess: MidiConnection | null = null;
  private connecting: Promise<boolean> | null = null;
  private disposed = false;
  private suspended = false;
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
  private bleDisconnectPending: Promise<void> = Promise.resolve();
  private bleListeners: AbortController | null = null;

  private usbVoices: ScheduledMidiOutput | null = null;
  private bleVoices: MidiVoiceOwners | null = null;
  private usbOutput: MidiOutputPort | null = null;
  private pendingUsbReleases = new Map<string, number[][]>();
  private pendingBleReleases = new Map<string, number[][]>();

  private callbacks: MidiManagerCallbacks;

  constructor(
    callbacks: MidiManagerCallbacks,
    preferredPorts?: PreferredMidiPorts,
    private provider: MidiProvider = browserMidi
  ) {
    this.callbacks = callbacks;
    if (preferredPorts) {
      this.preferredPorts = { ...preferredPorts };
    }
  }

  public setPreferredPorts(preferredPorts: PreferredMidiPorts): void {
    this.preferredPorts = { ...preferredPorts };
  }

  public isWebMidiSupported(): boolean {
    return isNativeShell() || this.provider.available();
  }

  public isWebBluetoothSupported(): boolean {
    return (
      !isNativeShell() && typeof navigator !== 'undefined' &&
      'bluetooth' in navigator &&
      typeof (navigator as unknown as { bluetooth?: { requestDevice?: unknown } }).bluetooth
        ?.requestDevice === 'function'
    );
  }

  /**
   * Connects any BLE MIDI keyboard or controller via Web Bluetooth GATT.
   */
  public async connectBluetoothMidi(): Promise<boolean> {
    if (isNativeShell()) {
      if (!(await this.connectUsbMidi()) || !this.provider.connectBluetooth) return false;
      try {
        return (await this.provider.connectBluetooth()) !== false;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unable to connect native Bluetooth MIDI';
        this.callbacks.onLog('sys', message);
        return false;
      }
    }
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

      await this.disconnectBluetooth();

      const listeners = new AbortController();
      this.bleListeners = listeners;
      device.addEventListener('gattserverdisconnected', () => {
        if (this.bleDevice !== device) return;
        listeners.abort();
        this.bleVoices?.releaseAll();
        this.bleVoices = null;
        this.bleDevice = null;
        this.bleChar = null;
        this.callbacks.onBleStateChanged(false, null);
        this.callbacks.onConnectionLost?.();
        if (this.midiAccess) this.refreshUsbPorts();
        this.callbacks.onLog('sys', `BLE MIDI disconnected (${device.name ?? 'Bluetooth Device'}).`);
      }, { signal: listeners.signal });

      const server = await device.gatt?.connect();
      if (!server) throw new Error('GATT server connection failed');

      const service = await server.getPrimaryService(BLE_MIDI_SERVICE_UUID);
      const characteristic = await service.getCharacteristic(BLE_MIDI_CHAR_UUID);

      await characteristic.startNotifications();
      characteristic.addEventListener('characteristicvaluechanged', (event: Event) => {
        if (this.suspended || this.bleChar !== characteristic) return;
        const target = event.target as BleCharacteristicLike | null;
        if (!target?.value) return;
        const msgs = parseBleMidiPacket(target.value);
        for (const msg of msgs) {
          const source = classifyIncomingMidiSource('keyboard', msg);
          this.callbacks.onMidiMessage(source, msg, false, {
            data: msg,
            portId: `ble:${device.id}`,
            timestamp: event.timeStamp,
          });
        }
      }, { signal: listeners.signal });

      this.bleDevice = device;
      this.bleChar = characteristic;
      this.bleVoices = new MidiVoiceOwners((message) => {
        if (device.gatt?.connected) this.sendBluetooth(characteristic, device, message);
        else {
          const pending = this.pendingBleReleases.get(device.id) ?? [];
          pending.push(message);
          this.pendingBleReleases.set(device.id, pending);
        }
      });
      for (const message of this.pendingBleReleases.get(device.id) ?? []) {
        this.sendBluetooth(characteristic, device, message);
      }
      this.pendingBleReleases.delete(device.id);
      const name = device.name || 'Bluetooth MIDI';
      this.callbacks.onBleStateChanged(true, name);
      this.callbacks.onLog('sys', `Connected BLE MIDI: ${name}`);
      // Unbind any OS-bridged Web MIDI port mirroring this exact BLE device to avoid double notes
      if (this.midiAccess) {
        this.refreshUsbPorts();
      }
      return true;
    } catch (err) {
      if (!this.bleDevice) this.bleListeners?.abort();
      const msg = err instanceof Error ? err.message : 'Bluetooth pairing cancelled';
      this.callbacks.onLog('sys', `BLE connect: ${msg}`);
      return false;
    }
  }

  public async disconnectBluetooth(): Promise<void> {
    if (this.provider.disconnectBluetooth) {
      await this.provider.disconnectBluetooth().catch(() => {});
      return;
    }
    const device = this.bleDevice;
    const wasConnected = Boolean(device || this.bleChar);
    this.bleListeners?.abort();
    this.bleListeners = null;
    this.bleVoices?.releaseAll();
    this.bleVoices = null;
    this.bleDevice = null;
    this.bleChar = null;
    this.callbacks.onBleStateChanged(false, null);
    if (wasConnected) {
      this.callbacks.onConnectionLost?.();
      if (this.midiAccess) this.refreshUsbPorts();
    }
    if (device?.gatt?.connected) {
      this.bleDisconnectPending = this.bleWriteQueue.then(() => device.gatt?.disconnect());
    }
    await this.bleDisconnectPending;
  }

  /**
   * Connects USB Web MIDI devices (keyboards, controllers, and external pedal interfaces).
   */
  public connectUsbMidi(): Promise<boolean> {
    if (this.disposed) return Promise.resolve(false);
    if (!this.connecting) {
      const access = this.midiAccess;
      this.connecting = (access ? this.refreshMidiProvider(access) : this.connectMidiProvider())
        .finally(() => { this.connecting = null; });
    }
    return this.connecting;
  }

  private async refreshMidiProvider(access: MidiConnection): Promise<boolean> {
    try {
      await access.refresh?.();
    } catch {
      this.callbacks.onLog('sys', 'Could not refresh the MIDI hardware list.');
      return false;
    }
    if (this.disposed) return false;
    this.refreshUsbPorts();
    return true;
  }

  private async connectMidiProvider(): Promise<boolean> {
    try {
      if (isNativeShell() && this.provider === browserMidi) {
        const { nativeMidi } = await import('../platform/nativeMidi');
        if (nativeMidi.available()) this.provider = nativeMidi;
      }
      if (!this.provider.available()) {
        this.callbacks.onLog('sys', 'MIDI hardware access is unavailable. Touch and typing keyboard input still work.');
        return false;
      }
      const access = await this.provider.connect();
      if (this.disposed) {
        await access.dispose();
        return false;
      }
      this.midiAccess = access;
      access.subscribe(() => this.refreshUsbPorts());
      this.refreshUsbPorts();
      return true;
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      const name = (err as { name?: string } | null)?.name;
      const denied = code === 'PERMISSION_DENIED' || name === 'NotAllowedError' || name === 'SecurityError';
      const message = denied ? 'Permission denied' : err instanceof Error ? err.message : 'Hardware connection failed';
      this.callbacks.onLog('sys', `MIDI connection: ${message}.`);
      return false;
    }
  }

  public setSuspended(suspended: boolean): void {
    if (this.suspended === suspended) return;
    this.suspended = suspended;
    if (suspended) this.releaseVoices();
    else if (this.midiAccess) this.refreshUsbPorts();
  }

  public setPortRouting(routing: {
    keyboardInputId?: string;
    pedalInputId?: string;
    outputId?: string;
  }): void {
    if (routing.keyboardInputId !== undefined) this.keyboardInputId = routing.keyboardInputId;
    if (routing.pedalInputId !== undefined) this.pedalInputId = routing.pedalInputId;
    if (routing.outputId !== undefined) this.selectUsbOutput(routing.outputId);
    this.bindInputListeners();
  }

  private sendBluetooth(char: BleCharacteristicLike, device: BleDeviceLike, message: number[]): void {
    const packet = encodeBleMidiPacket(message);
    this.bleWriteQueue = this.bleWriteQueue.then(async () => {
      if (!device.gatt?.connected) return;
      if (char.writeValueWithoutResponse) await char.writeValueWithoutResponse(packet);
      else await char.writeValue(packet);
    }).catch(() => {
      // The link can close between the connection check and the write.
    });
  }

  private sendUsb(out: MidiOutputPort, message: number[], timestamp?: number): boolean {
    if (out.state === 'disconnected') return false;
    try {
      out.send(message, timestamp);
      return true;
    } catch {
      return false;
    }
  }

  private selectUsbOutput(id: string): void {
    const output = this.midiAccess?.outputs.get(id);
    const next = output?.state === 'connected' ? output : null;
    if (next !== this.usbOutput) {
      this.usbVoices?.release();
      this.usbOutput = next;
      this.usbVoices = next ? new ScheduledMidiOutput((message, timestamp) => {
        if (this.sendUsb(next, message, timestamp)) return;
        const pending = this.pendingUsbReleases.get(next.id) ?? [];
        // Only replay releases after reconnecting, never attacks.
        if ((message[0] & 0xf0) === 0x80 || ((message[0] & 0xf0) === 0xb0 && message[2] === 0)) {
          pending.push(message);
          this.pendingUsbReleases.set(next.id, pending);
        }
      }, next.clearScheduled ? () => {
        try {
          next.clearScheduled?.();
        } catch {
          // The output can close while a queue is being cancelled.
        }
      } : undefined) : null;
      if (next) {
        const pending = this.pendingUsbReleases.get(next.id) ?? [];
        const failed = pending.filter((message) => !this.sendUsb(next, message));
        if (failed.length) this.pendingUsbReleases.set(next.id, failed);
        else this.pendingUsbReleases.delete(next.id);
      }
    }
    this.outputId = id;
  }

  public sendMidiOut(message: number[], source?: MidiVoiceSource): void {
    if (source) {
      if (this.suspended) return;
      this.usbVoices?.apply(source, message);
      this.bleVoices?.apply(source, message);
      return;
    }
    if (this.usbOutput) this.sendUsb(this.usbOutput, message);
    if (this.bleChar && this.bleDevice) this.sendBluetooth(this.bleChar, this.bleDevice, message);
  }

  public testOutput(transport: 'wired' | 'bluetooth'): boolean {
    const connected = transport === 'wired'
      ? this.usbOutput?.state === 'connected'
      : this.bleDevice?.gatt?.connected;
    if (this.suspended || !connected) return false;
    const output = transport === 'wired' ? this.usbVoices : this.bleVoices;
    if (!output) return false;
    output.apply('test', [0x90, 60, 88]);
    return true;
  }

  public scheduleRecording(message: number[], timestamp: number): void {
    if (this.suspended || !this.usbOutput?.clearScheduled) return;
    this.usbVoices?.apply('recording', message, timestamp);
  }

  public presentRecording(message: number[]): void {
    if (this.suspended) return;
    if (!this.usbOutput?.clearScheduled) this.usbVoices?.apply('recording', message);
    this.bleVoices?.apply('recording', message);
  }

  public releaseVoices(source?: MidiVoiceSource): void {
    this.usbVoices?.release(source);
    if (source) this.bleVoices?.release(source);
    else this.bleVoices?.releaseAll();
  }

  public hasHardwareOutput(): boolean {
    return this.usbOutput?.state === 'connected' || Boolean(this.bleChar && this.bleDevice?.gatt?.connected);
  }

  public dispose(): void {
    this.disposed = true;
    this.selectUsbOutput('');
    void this.disconnectBluetooth();
    void this.midiAccess?.dispose();
    this.midiAccess = null;
  }

  private refreshUsbPorts(): void {
    if (!this.midiAccess) return;

    const inputs: MidiPortInfo[] = [];
    const outputs: MidiPortInfo[] = [];

    for (const input of this.midiAccess.inputs.values()) {
      if (input.state !== 'connected') continue;
      inputs.push({
        id: input.id,
        name: input.name || 'USB MIDI Input',
        manufacturer: input.manufacturer || '',
        type: 'input',
        transport: input.transport,
      });
    }

    for (const output of this.midiAccess.outputs.values()) {
      if (output.state !== 'connected') continue;
      outputs.push({
        id: output.id,
        name: output.name || 'USB MIDI Output',
        manufacturer: output.manufacturer || '',
        type: 'output',
        transport: output.transport,
      });
    }

    const resolved = resolveAutoPortRouting({
      inputs,
      outputs,
      current: {
        keyboardInputId: this.keyboardInputId,
        pedalInputId: this.pedalInputId,
        outputId: this.outputId,
      },
      preferred: this.preferredPorts,
      bleConnected: Boolean(this.bleDevice?.gatt?.connected),
      bleDeviceName: this.bleDevice?.name ?? null,
    });

    const lostInput = [this.keyboardInputId, this.pedalInputId].some(
      (id) => id && !inputs.some((port) => port.id === id)
    );
    const lostOutput = this.usbOutput && !outputs.some((port) => port.id === this.usbOutput?.id);
    if (lostInput || lostOutput) this.callbacks.onConnectionLost?.();
    this.keyboardInputId = resolved.keyboardInputId;
    this.pedalInputId = resolved.pedalInputId;
    this.selectUsbOutput(resolved.outputId);

    this.bindInputListeners();
    if (isNativeShell()) {
      const bluetooth = [...inputs, ...outputs].find((port) => port.transport === 'bluetooth');
      this.callbacks.onBleStateChanged(Boolean(bluetooth), bluetooth?.name ?? null);
    }
    this.callbacks.onPortsChanged(inputs, outputs, {
      keyboardInputId: this.keyboardInputId,
      pedalInputId: this.pedalInputId,
      outputId: this.outputId,
    });

    if (inputs.length > 0) {
      const kbName = inputs.find((i) => i.id === this.keyboardInputId)?.name;
      const extPedalName = inputs.find((i) => i.id === this.pedalInputId)?.name;
      const summaryParts: string[] = [];
      if (kbName) summaryParts.push(`Keyboard: ${kbName}`);
      if (extPedalName) summaryParts.push(`External Pedal: ${extPedalName}`);
      const detail =
        summaryParts.length > 0 ? summaryParts.join(' · ') : inputs.map((i) => i.name).join(', ');
      this.callbacks.onLog('sys', `USB MIDI ready: ${detail}`);
    } else {
      this.callbacks.onLog('sys', 'USB MIDI scanned: no USB MIDI devices currently plugged in.');
    }
  }

  private bindInputListeners(): void {
    if (!this.midiAccess) return;

    for (const input of this.midiAccess.inputs.values()) {
      const isKbPort = input.id === this.keyboardInputId;
      const isPedalPort = input.id === this.pedalInputId;

      if (isKbPort || isPedalPort) {
        const role: 'keyboard' | 'external-pedal' | 'both' =
          isKbPort && isPedalPort ? 'both' : isKbPort ? 'keyboard' : 'external-pedal';
        input.receive((packet) => {
          if (this.suspended || packet.data.length === 0) return;
          const source = classifyIncomingMidiSource(role, packet.data);
          this.callbacks.onMidiMessage(source, packet.data, role === 'external-pedal', packet);
        });
      } else {
        input.receive(null);
      }
    }
  }
}
