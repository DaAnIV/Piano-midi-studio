import { expect, test } from 'bun:test';
import { StudioMidiManager } from '../services/midiManager';
import { MidiVoiceOwners } from '../services/midiVoiceOwners';
import { parseBleMidiPacket } from '../utils/midiProtocol';

const callbacks = {
  onMidiMessage() {},
  onPortsChanged() {},
  onBleStateChanged() {},
  onLog() {},
};

test('stopping recording playback releases only its notes and pedal ownership', () => {
  const sent: number[][] = [];
  const voices = new MidiVoiceOwners((message) => sent.push(message));
  voices.apply('live', [0x90, 60, 90]);
  voices.apply('live', [0xb0, 64, 75]);
  voices.apply('recording', [0x90, 60, 80]);
  voices.apply('recording', [0x90, 64, 80]);
  voices.apply('recording', [0x91, 60, 80]);
  voices.apply('recording', [0xb0, 64, 127]);
  voices.apply('recording', [0xb0, 66, 127]);

  sent.length = 0;
  voices.release('recording');
  voices.release('recording');
  expect(sent).toEqual([[0x80, 64, 0], [0x81, 60, 0], [0xb0, 64, 75], [0xb0, 66, 0]]);
  voices.release('live');
  expect(sent.slice(-2)).toEqual([[0x80, 60, 0], [0xb0, 64, 0]]);
});

test('a USB output change releases the old port and never sends its stale releases to the next port', async () => {
  const makeOutput = (id: string) => ({
    id,
    name: id,
    state: 'connected',
    sent: [] as number[][],
    send(message: number[]) { this.sent.push(message); },
  });
  const first = makeOutput('first');
  const second = makeOutput('second');
  const access = { inputs: new Map(), outputs: new Map([[first.id, first], [second.id, second]]), onstatechange: () => {} };
  const prior = Object.getOwnPropertyDescriptor(navigator, 'requestMIDIAccess');
  Object.defineProperty(navigator, 'requestMIDIAccess', { configurable: true, value: async () => access });
  const manager = new StudioMidiManager(callbacks);
  try {
    expect(await manager.connectUsbMidi()).toBe(true);
    manager.setPortRouting({ outputId: first.id });
    expect(manager.testOutput('wired')).toBe(true);
    manager.setPortRouting({ outputId: second.id });
    expect(first.sent).toEqual([[0x90, 60, 88], [0x80, 60, 0]]);
    manager.releaseVoices('test');
    expect(second.sent).toEqual([]);

    manager.setPortRouting({ outputId: first.id });
    manager.sendMidiOut([0x90, 60, 100], 'recording');
    manager.sendMidiOut([0xb0, 64, 127], 'recording');
    manager.setPortRouting({ outputId: second.id });
    expect(first.sent.slice(-2)).toEqual([[0x80, 60, 0], [0xb0, 64, 0]]);
    manager.releaseVoices('recording');
    expect(second.sent).toEqual([]);

    manager.setPortRouting({ outputId: first.id });
    manager.sendMidiOut([0x90, 61, 100], 'recording');
    first.state = 'disconnected';
    access.onstatechange();
    manager.releaseVoices('recording');
    expect(second.sent).toEqual([]);
    first.state = 'connected';
    access.onstatechange();
    manager.setPortRouting({ outputId: first.id });
    expect(first.sent.at(-1)).toEqual([0x80, 61, 0]);
  } finally {
    manager.dispose();
    if (prior) Object.defineProperty(navigator, 'requestMIDIAccess', prior);
    else Reflect.deleteProperty(navigator, 'requestMIDIAccess');
  }
});

test('Bluetooth disconnect drains releases, and unexpected loss resets the same device on reconnect', async () => {
  const messages: number[][] = [];
  const characteristic = Object.assign(new EventTarget(), {
    startNotifications: async () => characteristic,
    writeValueWithoutResponse: async (value: Uint8Array) => {
      messages.push(...parseBleMidiPacket(new DataView(value.buffer)).map((msg) => [...msg]));
    },
  });
  const device = Object.assign(new EventTarget(), {
    id: 'test-device',
    gatt: {
      connected: false,
      async connect() {
        this.connected = true;
        return { getPrimaryService: async () => ({ getCharacteristic: async () => characteristic }) };
      },
      disconnect() {
        this.connected = false;
        device.dispatchEvent(new Event('gattserverdisconnected'));
      },
    },
  });
  const prior = Object.getOwnPropertyDescriptor(navigator, 'bluetooth');
  Object.defineProperty(navigator, 'bluetooth', { configurable: true, value: { requestDevice: async () => device } });
  const manager = new StudioMidiManager(callbacks);
  try {
    expect(await manager.connectBluetoothMidi()).toBe(true);
    manager.sendMidiOut([0x90, 65, 80], 'recording');
    manager.sendMidiOut([0xb0, 64, 100], 'recording');
    await manager.disconnectBluetooth();
    expect(messages).toEqual([[0x90, 65, 80], [0xb0, 64, 100], [0x80, 65, 0], [0xb0, 64, 0]]);

    expect(await manager.connectBluetoothMidi()).toBe(true);
    manager.sendMidiOut([0x90, 66, 90], 'recording');
    await Promise.resolve();
    device.gatt.disconnect();
    expect(await manager.connectBluetoothMidi()).toBe(true);
    await manager.disconnectBluetooth();
    expect(messages.slice(-2)).toEqual([[0x90, 66, 90], [0x80, 66, 0]]);
  } finally {
    await manager.disconnectBluetooth();
    if (prior) Object.defineProperty(navigator, 'bluetooth', prior);
    else Reflect.deleteProperty(navigator, 'bluetooth');
  }
});
