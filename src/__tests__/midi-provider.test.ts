import { expect, test } from 'bun:test';
import { StudioMidiManager } from '../services/midiManager';
import { mapMidiClock, type MidiInputPacket, type MidiInputPort, type MidiOutputPort, type MidiProvider } from '../platform/midiProvider';

test('a provider reconnects without duplicate subscriptions or notes held across suspension', async () => {
  let receive: ((packet: MidiInputPacket) => void) | null = null;
  let refresh = () => {};
  let opens = 0;
  let subscriptions = 0;
  let interruptions = 0;
  let disposed = 0;
  const received: MidiInputPacket[] = [];
  const sent: number[][] = [];
  const input: MidiInputPort = {
    id: 'keys', name: 'Piano', manufacturer: '', type: 'input', state: 'connected',
    receive(handler) { receive = handler; },
  };
  const output: MidiOutputPort = {
    id: 'out', name: 'Piano', manufacturer: '', type: 'output', state: 'connected',
    send(message) { sent.push(message); },
  };
  const inputs = new Map([[input.id, input]]);
  const outputs = new Map([[output.id, output]]);
  const provider: MidiProvider = {
    available: () => true,
    async connect() {
      opens++;
      return {
        inputs, outputs,
        subscribe(handler) { subscriptions++; refresh = handler; },
        dispose() { disposed++; receive = null; },
      };
    },
  };
  const manager = new StudioMidiManager({
    onMidiMessage: (_source, _data, _external, packet) => received.push(packet),
    onConnectionLost: () => { interruptions++; },
    onPortsChanged() {},
    onBleStateChanged() {},
    onLog() {},
  }, undefined, provider);
  const emit = (timestamp: number) => {
    const listener = receive as ((packet: MidiInputPacket) => void) | null;
    listener?.({ portId: 'keys', data: new Uint8Array([0x90, 60, 90]), timestamp });
  };
  try {
    expect(await Promise.all([manager.connectUsbMidi(), manager.connectUsbMidi()])).toEqual([true, true]);
    emit(100);
    manager.sendMidiOut([0x90, 60, 90], 'recording');
    manager.sendMidiOut([0xb0, 64, 110], 'recording');
    manager.setSuspended(true);
    emit(110);
    manager.sendMidiOut([0x90, 64, 90], 'recording');
    expect(sent).toEqual([[0x90, 60, 90], [0xb0, 64, 110], [0x80, 60, 0], [0xb0, 64, 0]]);
    manager.setSuspended(false);
    output.state = 'disconnected';
    refresh();
    output.state = 'connected';
    refresh();
    expect(await manager.connectUsbMidi()).toBe(true);
    emit(120);
    expect(received.map(({ portId, timestamp }) => [portId, timestamp])).toEqual([['keys', 100], ['keys', 120]]);
    expect({ opens, subscriptions, interruptions }).toEqual({ opens: 1, subscriptions: 1, interruptions: 1 });
  } finally {
    manager.dispose();
  }
  expect(disposed).toBe(1);
});

test('native uptime is mapped to the shared clock in arrival order', () => {
  const now = performance.now();
  const map = mapMidiClock(now - 30, now - 20, 1000);
  expect(map(1000)).toBeCloseTo(now - 25);
  expect(map(1010)).toBeCloseTo(now - 15);
  expect(map(1009)).toBeCloseTo(now - 15);
  expect(map(2000)).toBeLessThanOrEqual(performance.now());
});

test('USB refresh adds a late pedal adapter without reopening the Bluetooth piano', async () => {
  const piano: MidiInputPort = {
    id: 'piano', name: 'Roland FP-10', manufacturer: 'Roland', type: 'input',
    transport: 'bluetooth', state: 'connected', receive() {},
  };
  let sendPedal = () => {};
  const pedal: MidiInputPort = {
    id: 'pedal', name: 'MPC-10', manufacturer: 'DOREMiDi', type: 'input',
    transport: 'usb', state: 'connected',
    receive(handler) {
      sendPedal = () => handler?.({ portId: this.id, data: Uint8Array.of(0xb0, 64, 127), timestamp: 100 });
    },
  };
  const inputs = new Map([[piano.id, piano]]);
  let scans = 0;
  let connections = 0;
  let routing = { keyboardInputId: '', pedalInputId: '' };
  const events: boolean[] = [];
  const manager = new StudioMidiManager({
    onMidiMessage: (_source, _data, external) => events.push(external),
    onPortsChanged(_inputs, _outputs, selected) { routing = selected; },
    onBleStateChanged() {},
    onLog() {},
  }, undefined, {
    available: () => true,
    async connect() {
      connections++;
      return {
        inputs,
        outputs: new Map(),
        async refresh() { scans++; inputs.set(pedal.id, pedal); },
        subscribe() {},
        dispose() {},
      };
    },
  });
  try {
    expect(await manager.connectUsbMidi()).toBe(true);
    expect(routing).toMatchObject({ keyboardInputId: 'piano', pedalInputId: '' });
    expect(await Promise.all([manager.connectUsbMidi(), manager.connectUsbMidi()])).toEqual([true, true]);
    expect(routing).toMatchObject({ keyboardInputId: 'piano', pedalInputId: 'pedal' });
    sendPedal();
    expect(events).toEqual([true]);
    expect({ connections, scans }).toEqual({ connections: 1, scans: 1 });
  } finally {
    manager.dispose();
  }
});
