import { useCallback, useEffect, useRef, useState } from 'react';
import type { MidiInputPacket } from '../platform/midiProvider';
import { isAndroidShell } from '../platform/capacitorEnvironment';
import { isKnownKeyboardPort, StudioMidiManager } from '../services/midiManager';
import type { MidiVoiceSource } from '../services/midiVoiceOwners';
import { MidiThruHandoffEngine } from '../services/midiThruHandoff';
import type {
  MidiLogEntry,
  MidiPortInfo,
  MidiSource,
  PreferredMidiPorts,
} from '../types/midi';

const STORAGE_PORTS_KEY = 'concert_midi_studio_ports_v1';

const DEFAULT_PREFERRED_PORTS: PreferredMidiPorts = {
  keyboardInputName: '',
  pedalInputName: '',
  outputName: '',
};

interface UseWebMidiOptions {
  onIncomingMidi: (source: MidiSource, data: Uint8Array, fromExternalPedalPort: boolean, packet: MidiInputPacket) => void;
  onPlaybackInterrupted?: () => void;
  hwSostenutoEmulation: boolean;
  savedMidiOutProgram: number;
  onNotify?: (message: string) => void;
}

export function useWebMidi({
  onIncomingMidi,
  onPlaybackInterrupted,
  hwSostenutoEmulation,
  savedMidiOutProgram,
  onNotify,
}: UseWebMidiOptions) {
  const managerRef = useRef<StudioMidiManager | null>(null);
  const incomingRef = useRef(onIncomingMidi);
  const interruptRef = useRef(onPlaybackInterrupted);
  const hwSostEmulRef = useRef(hwSostenutoEmulation);
  const savedProgramRef = useRef(savedMidiOutProgram);
  const notifyRef = useRef(onNotify);
  const handoffEngineRef = useRef<MidiThruHandoffEngine>(new MidiThruHandoffEngine());
  const ch0VolumeBoostedRef = useRef(false);

  useEffect(() => {
    incomingRef.current = onIncomingMidi;
    interruptRef.current = onPlaybackInterrupted;
  }, [onIncomingMidi, onPlaybackInterrupted]);

  useEffect(() => {
    const wasEmulated = hwSostEmulRef.current;
    hwSostEmulRef.current = hwSostenutoEmulation;
    if (wasEmulated && !hwSostenutoEmulation && hwSostActiveRef.current) {
      for (const pendingNote of hwSostPendingOffRef.current) {
        if (!hwHeldNotesRef.current.has(pendingNote)) {
          managerRef.current?.sendMidiOut([0x80, pendingNote, 0], 'live');
        }
      }
      if (hwSostSentNativeRef.current) {
        managerRef.current?.sendMidiOut([0xb0, 66, 0], 'live');
        hwSostSentNativeRef.current = false;
      }
      hwSostActiveRef.current = false;
      hwSostPendingOffRef.current.clear();
      hwSostCapturedRef.current.clear();
    }
  }, [hwSostenutoEmulation]);

  useEffect(() => {
    savedProgramRef.current = savedMidiOutProgram;
    handoffEngineRef.current.setProgram(savedMidiOutProgram);
  }, [savedMidiOutProgram]);

  useEffect(() => {
    notifyRef.current = onNotify;
  }, [onNotify]);

  const [preferredPorts, setPreferredPorts] = useState<PreferredMidiPorts>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_PORTS_KEY);
      if (raw) {
        const parsed: PreferredMidiPorts = {
          ...DEFAULT_PREFERRED_PORTS,
          ...(JSON.parse(raw) as Partial<PreferredMidiPorts>),
        };
        // Heal legacy misrouting where a single USB digital piano (e.g. Roland FP-10) was saved as pedal input
        if (
          parsed.pedalInputName &&
          isKnownKeyboardPort({ name: parsed.pedalInputName, manufacturer: '' }) &&
          (!parsed.keyboardInputName || parsed.keyboardInputName === parsed.pedalInputName)
        ) {
          return {
            ...parsed,
            keyboardInputName: parsed.pedalInputName,
            pedalInputName: '',
          };
        }
        return parsed;
      }
    } catch {
      // Ignore storage errors
    }
    return DEFAULT_PREFERRED_PORTS;
  });

  const preferredPortsRef = useRef(preferredPorts);
  useEffect(() => {
    preferredPortsRef.current = preferredPorts;
    managerRef.current?.setPreferredPorts(preferredPorts);
    try {
      localStorage.setItem(STORAGE_PORTS_KEY, JSON.stringify(preferredPorts));
    } catch {
      // Ignore storage errors
    }
  }, [preferredPorts]);

  const [bleConnected, setBleConnected] = useState(false);
  const [bleDeviceName, setBleDeviceName] = useState<string | null>(null);
  const [usbConnected, setUsbConnected] = useState(false);
  const [midiInputs, setMidiInputs] = useState<MidiPortInfo[]>([]);
  const [midiOutputs, setMidiOutputs] = useState<MidiPortInfo[]>([]);
  const [selectedPorts, setSelectedPorts] = useState({
    keyboardInputId: '',
    pedalInputId: '',
    outputId: '',
  });
  const [ledState, setLedState] = useState({ keys: false, pedal: false, out: false });
  const [keyboardActivity, setKeyboardActivity] = useState<{ portId: string; deliveryMs: number | null } | null>(null);
  const [logs, setLogs] = useState<MidiLogEntry[]>([]);

  const midiInputsRef = useRef<MidiPortInfo[]>([]);
  const midiOutputsRef = useRef<MidiPortInfo[]>([]);
  const logIdRef = useRef(1);
  const ledTimersRef = useRef<{ keys: number | null; pedal: number | null; out: number | null }>({
    keys: null,
    pedal: null,
    out: null,
  });

  // Virtual Sostenuto note-hold tracker for keyboards that do not natively support CC 66
  const hwHeldNotesRef = useRef<Set<number>>(new Set());
  const hwSostCapturedRef = useRef<Set<number>>(new Set());
  const hwSostPendingOffRef = useRef<Set<number>>(new Set());
  const hwSostActiveRef = useRef(false);
  const hwSostSentNativeRef = useRef(false);
  const localControlMutedRef = useRef(false);
  const muteLocalControlRequestedRef = useRef(false);

  const appendLog = useCallback((source: MidiSource | 'out' | 'sys', message: string) => {
    const time = new Date().toTimeString().slice(0, 8);
    const entry: MidiLogEntry = {
      id: logIdRef.current++,
      time,
      source,
      message,
    };
    setLogs((prev) => {
      const next = [...prev, entry];
      return next.length > 140 ? next.slice(next.length - 140) : next;
    });
  }, []);

  const pulseLed = useCallback((which: MidiSource | 'out') => {
    setLedState((prev) => (prev[which] ? prev : { ...prev, [which]: true }));
    if (ledTimersRef.current[which] !== null) {
      window.clearTimeout(ledTimersRef.current[which]!);
    }
    ledTimersRef.current[which] = window.setTimeout(() => {
      setLedState((prev) => ({ ...prev, [which]: false }));
    }, 110);
  }, []);

  useEffect(() => {
    const mgr = new StudioMidiManager(
      {
        onMidiMessage: (source, data, fromExternalPedalPort, packet) => {
          if (data.length === 0 || data[0] === 0xfe || data[0] === 0xf8) return;
          if (source === 'keys' && (data[0] & 0xf0) === 0x90 && data[2] > 0) {
            const deliveryMs = performance.now() - packet.timestamp;
            setKeyboardActivity({ portId: packet.portId, deliveryMs: deliveryMs >= 0 ? deliveryMs : null });
          }
          pulseLed(source);
          incomingRef.current(source, data, fromExternalPedalPort, packet);
        },
        onConnectionLost: () => {
          setKeyboardActivity(null);
          interruptRef.current?.();
        },
        onPortsChanged: (inputs, outputs, autoSelected) => {
          midiInputsRef.current = inputs;
          midiOutputsRef.current = outputs;
          if (!autoSelected.outputId) {
            if (!mgr.hasHardwareOutput()) localControlMutedRef.current = false;
            ch0VolumeBoostedRef.current = false;
            handoffEngineRef.current.reset();
          }
          setMidiInputs(inputs);
          setMidiOutputs(outputs);
          setSelectedPorts(autoSelected);
          setUsbConnected([...inputs, ...outputs].some((port) => port.transport !== 'bluetooth'));
        },
        onBleStateChanged: (connected, name) => {
          if (!connected) {
            if (!mgr.hasHardwareOutput()) localControlMutedRef.current = false;
            ch0VolumeBoostedRef.current = false;
            handoffEngineRef.current.reset();
          }
          setBleConnected(connected);
          setBleDeviceName(name);
        },
        onLog: (source, message) => appendLog(source, message),
      },
      preferredPortsRef.current
    );

    managerRef.current = mgr;
    appendLog('sys', 'Web MIDI & BLE MIDI ready. Configure devices in Settings.');

    const restoreLocalControlIfMuted = () => {
      if (localControlMutedRef.current && mgr.hasHardwareOutput()) {
        localControlMutedRef.current = false;
        mgr.sendMidiOut([0xb0, 122, 127]);
      }
    };

    const suspend = () => {
      interruptRef.current?.();
      mgr.setSuspended(true);
    };
    let nativeBlocked = false;
    const resume = () => {
      if (document.hidden || nativeBlocked) return;
      mgr.setSuspended(false);
      if (muteLocalControlRequestedRef.current && !localControlMutedRef.current && mgr.hasHardwareOutput()) {
        mgr.sendMidiOut([0xb0, 123, 0]);
        mgr.sendMidiOut([0xb0, 122, 0]);
        localControlMutedRef.current = true;
      }
    };
    const onVisibility = () => {
      if (document.hidden) suspend();
      else resume();
    };
    const onNativeSuspend = () => {
      nativeBlocked = true;
      restoreLocalControlIfMuted();
      suspend();
    };
    const onNativeResume = () => {
      // Native cleanup restores Local Control even when the WebView cannot run on pause.
      if (nativeBlocked || isAndroidShell()) localControlMutedRef.current = false;
      nativeBlocked = false;
      resume();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', suspend);
    window.addEventListener('pageshow', resume);
    window.addEventListener('studio-native-suspend', onNativeSuspend);
    window.addEventListener('studio-native-resume', onNativeResume);
    window.addEventListener('pagehide', restoreLocalControlIfMuted);
    window.addEventListener('beforeunload', restoreLocalControlIfMuted);

    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', suspend);
      window.removeEventListener('pageshow', resume);
      window.removeEventListener('studio-native-suspend', onNativeSuspend);
      window.removeEventListener('studio-native-resume', onNativeResume);
      window.removeEventListener('pagehide', restoreLocalControlIfMuted);
      window.removeEventListener('beforeunload', restoreLocalControlIfMuted);
      restoreLocalControlIfMuted();
      mgr.dispose();
    };
  }, [appendLog, pulseLed]);

  const sendRawOut = useCallback(
    (msg: number[], logLabel?: string, source?: MidiVoiceSource) => {
      const mgr = managerRef.current;
      if (!mgr || !mgr.hasHardwareOutput()) return;
      mgr.sendMidiOut(msg, source);
      pulseLed('out');
      if (logLabel) appendLog('out', logLabel);
    },
    [appendLog, pulseLed]
  );

  const sendBatchOut = useCallback(
    (messages: number[][]) => {
      for (const msg of messages) {
        sendRawOut(msg, undefined, 'live');
      }
    },
    [sendRawOut]
  );

  const sendThruNote = useCallback(
    (note: number, velocity: number, source: MidiVoiceSource = 'live') => {
      if (!managerRef.current?.hasHardwareOutput()) return;
      if (velocity > 0 && !ch0VolumeBoostedRef.current) {
        ch0VolumeBoostedRef.current = true;
        sendRawOut([0xb0, 7, 127]);
      }
      if (source !== 'live') {
        sendRawOut([velocity > 0 ? 0x90 : 0x80, note, velocity], undefined, source);
        return;
      }
      if (velocity > 0) {
        hwHeldNotesRef.current.add(note);
        hwSostPendingOffRef.current.delete(note);
        sendRawOut([0x90, note, velocity], undefined, 'live');
      } else {
        hwHeldNotesRef.current.delete(note);
        if (
          hwSostEmulRef.current &&
          hwSostActiveRef.current &&
          hwSostCapturedRef.current.has(note)
        ) {
          hwSostPendingOffRef.current.add(note);
        } else {
          sendRawOut([0x80, note, 0], undefined, 'live');
        }
      }
    },
    [sendRawOut]
  );

  const sendHandoffNote = useCallback(
    (note: number, velocity: number) => {
      sendBatchOut(
        velocity > 0
          ? handoffEngineRef.current.noteOn(note, velocity)
          : handoffEngineRef.current.noteOff(note)
      );
    },
    [sendBatchOut]
  );

  const sendThruDamper = useCallback(
    (effVal: number) => {
      sendRawOut([0xb0, 64, effVal], undefined, 'live');
      sendBatchOut(handoffEngineRef.current.setDamper(effVal));
    },
    [sendBatchOut, sendRawOut]
  );

  const sendThruSoft = useCallback(
    (value: number) => {
      sendRawOut([0xb0, 67, value], undefined, 'live');
      sendBatchOut(handoffEngineRef.current.setSoft(value));
    },
    [sendBatchOut, sendRawOut]
  );

  const flushHandoff = useCallback(() => {
    sendBatchOut(handoffEngineRef.current.flushActive());
  }, [sendBatchOut]);

  const sendThruSostenuto = useCallback(
    (isOn: boolean) => {
      const handoffMsgs = handoffEngineRef.current.setSostenuto(isOn);
      sendBatchOut(handoffMsgs);
      if (
        isOn &&
        handoffEngineRef.current.hasActiveNotes() &&
        managerRef.current?.hasHardwareOutput()
      ) {
        pulseLed('out');
      }

      if (hwSostEmulRef.current) {
        const wasOn = hwSostActiveRef.current;
        hwSostActiveRef.current = isOn;
        if (!wasOn && isOn) {
          hwSostCapturedRef.current = new Set(hwHeldNotesRef.current);
          if (hwSostCapturedRef.current.size === 0) {
            hwSostSentNativeRef.current = true;
            sendRawOut([0xb0, 66, 127], undefined, 'live');
          } else {
            hwSostSentNativeRef.current = false;
            if (managerRef.current?.hasHardwareOutput()) {
              pulseLed('out');
            }
          }
        } else if (wasOn && !isOn) {
          for (const pendingNote of hwSostPendingOffRef.current) {
            if (!hwHeldNotesRef.current.has(pendingNote)) {
              sendRawOut([0x80, pendingNote, 0], undefined, 'live');
            }
          }
          if (hwSostSentNativeRef.current) {
            hwSostSentNativeRef.current = false;
            sendRawOut([0xb0, 66, 0], undefined, 'live');
          } else if (hwSostPendingOffRef.current.size === 0 && managerRef.current?.hasHardwareOutput()) {
            pulseLed('out');
          }
          hwSostPendingOffRef.current.clear();
          hwSostCapturedRef.current.clear();
        }
      } else {
        sendRawOut([0xb0, 66, isOn ? 127 : 0], undefined, 'live');
      }
    },
    [pulseLed, sendBatchOut, sendRawOut]
  );

  const sendHardwarePanic = useCallback(() => {
    hwHeldNotesRef.current.clear();
    hwSostCapturedRef.current.clear();
    hwSostPendingOffRef.current.clear();
    hwSostActiveRef.current = false;
    hwSostSentNativeRef.current = false;
    ch0VolumeBoostedRef.current = false;
    sendBatchOut(handoffEngineRef.current.reset());
    managerRef.current?.releaseVoices();
    sendRawOut([0xb0, 64, 0]);
    sendRawOut([0xb0, 66, 0]);
    sendRawOut([0xb0, 67, 0]);
    sendRawOut([0xb0, 123, 0], 'Panic: All Notes Off + Pedals Reset');
  }, [sendBatchOut, sendRawOut]);

  const scheduleRecordingMidi = useCallback((message: number[], timestamp: number) => {
    const manager = managerRef.current;
    if (!manager?.hasHardwareOutput()) return;
    if (message[0] === 0x90 && message[2] > 0 && !ch0VolumeBoostedRef.current) {
      ch0VolumeBoostedRef.current = true;
      sendRawOut([0xb0, 7, 127]);
    }
    manager.scheduleRecording(message, timestamp);
  }, [sendRawOut]);

  const presentRecordingMidi = useCallback((message: number[]) => {
    if (!managerRef.current?.hasHardwareOutput()) return;
    managerRef.current.presentRecording(message);
    pulseLed('out');
  }, [pulseLed]);

  const testOutput = useCallback((transport: 'wired' | 'bluetooth') =>
    managerRef.current?.testOutput(transport) ?? false, []);

  const releaseVoices = useCallback((source: MidiVoiceSource) => {
    managerRef.current?.releaseVoices(source);
    if (source === 'live') {
      hwHeldNotesRef.current.clear();
      hwSostCapturedRef.current.clear();
      hwSostPendingOffRef.current.clear();
      hwSostActiveRef.current = false;
      hwSostSentNativeRef.current = false;
    }
  }, []);

  const setLocalControl = useCallback(
    (enabled: boolean) => {
      muteLocalControlRequestedRef.current = !enabled;
      const mgr = managerRef.current;
      if (!mgr || !mgr.hasHardwareOutput()) {
        if (enabled) localControlMutedRef.current = false;
        return;
      }
      if (!enabled) {
        if (document.hidden || localControlMutedRef.current) return;
        localControlMutedRef.current = true;
        sendRawOut([0xb0, 123, 0]);
        sendRawOut([0xb0, 122, 0], 'Piano Local Control: OFF (muted for Device Audio)');
      } else {
        if (!localControlMutedRef.current) return;
        localControlMutedRef.current = false;
        sendRawOut([0xb0, 122, 127], 'Piano Local Control: ON (piano speakers restored)');
      }
    },
    [sendRawOut]
  );

  const connectBluetooth = useCallback(async () => {
    const ok = await managerRef.current?.connectBluetoothMidi();
    if (ok) {
      if (savedProgramRef.current > 0) {
        managerRef.current?.sendMidiOut([0xc0, savedProgramRef.current]);
      }
      notifyRef.current?.('Bluetooth MIDI connected');
    }
    return Boolean(ok);
  }, []);

  const disconnectBluetooth = useCallback(() => {
    if (localControlMutedRef.current && managerRef.current?.hasHardwareOutput()) {
      localControlMutedRef.current = false;
      managerRef.current.sendMidiOut([0xb0, 122, 127]);
    }
    void managerRef.current?.disconnectBluetooth();
    notifyRef.current?.('Bluetooth MIDI disconnected');
  }, []);

  const connectUsbMidi = useCallback(async () => {
    const ok = await managerRef.current?.connectUsbMidi();
    if (ok) {
      if (savedProgramRef.current > 0 && managerRef.current?.hasHardwareOutput()) {
        managerRef.current?.sendMidiOut([0xc0, savedProgramRef.current]);
      }
      notifyRef.current?.('USB MIDI ports refreshed');
    }
    return Boolean(ok);
  }, []);

  const updatePortRouting = useCallback(
    (partial: Partial<{ keyboardInputId: string; pedalInputId: string; outputId: string }>) => {
      let clearedPedal = false;
      let clearedKeyboard = false;

      setSelectedPorts((prev) => {
        const next = { ...prev, ...partial };
        // Keep Keyboard Input and External Pedal Interface mutually exclusive
        if (partial.keyboardInputId && next.pedalInputId === partial.keyboardInputId) {
          next.pedalInputId = '';
          clearedPedal = true;
        }
        if (partial.pedalInputId && next.keyboardInputId === partial.pedalInputId) {
          next.keyboardInputId = '';
          clearedKeyboard = true;
        }
        if (partial.outputId !== undefined) {
          localControlMutedRef.current = false;
          ch0VolumeBoostedRef.current = false;
          handoffEngineRef.current.reset();
        }
        managerRef.current?.setPortRouting(next);
        return next;
      });

      // Persist chosen port names so returning sessions restore exact hardware choices
      setPreferredPorts((prev) => {
        const next = { ...prev };
        if (partial.keyboardInputId !== undefined || clearedKeyboard) {
          next.keyboardInputName = clearedKeyboard
            ? ''
            : midiInputsRef.current.find((p) => p.id === partial.keyboardInputId)?.name ?? '';
        }
        if (partial.pedalInputId !== undefined || clearedPedal) {
          next.pedalInputName = clearedPedal
            ? ''
            : midiInputsRef.current.find((p) => p.id === partial.pedalInputId)?.name ?? '';
        }
        if (partial.outputId !== undefined) {
          next.outputName =
            midiOutputsRef.current.find((p) => p.id === partial.outputId)?.name ?? '';
        }
        return next;
      });
    },
    []
  );

  const resetPreferredPorts = useCallback(() => {
    setPreferredPorts(DEFAULT_PREFERRED_PORTS);
  }, []);

  const clearLogs = useCallback(() => setLogs([]), []);

  return {
    bleConnected,
    bleDeviceName,
    usbConnected,
    midiInputs,
    midiOutputs,
    selectedPorts,
    preferredPorts,
    ledState,
    keyboardActivity,
    testOutput,
    logs,
    appendLog,
    clearLogs,
    connectBluetooth,
    disconnectBluetooth,
    connectUsbMidi,
    updatePortRouting,
    resetPreferredPorts,
    sendRawOut,
    sendThruNote,
    sendHandoffNote,
    sendThruDamper,
    sendThruSoft,
    sendThruSostenuto,
    flushHandoff,
    sendHardwarePanic,
    releaseVoices,
    scheduleRecordingMidi,
    presentRecordingMidi,
    setLocalControl,
  };
}
