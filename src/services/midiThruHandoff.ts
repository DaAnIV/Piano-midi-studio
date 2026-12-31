export const HANDOFF_CHANNELS = [
  1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15,
] as const;

/**
 * Near-silent CC 11 value (~-84 dB under GM2 curve) so synths keep the string
 * envelope alive without culling zero-volume voices during silent pre-triggering.
 */
export const HANDOFF_MUTED_EXPRESSION = 1;

/**
 * Minimum CC 64 value treated as sustaining a released key (captures half-damper
 * while ignoring tiny idle pedal jitter).
 */
export const HANDOFF_DAMPER_THRESHOLD = 16;

type HandoffSlotState = 'idle' | 'muted-held' | 'audible-sustained';

interface HandoffSlot {
  channel: number;
  state: HandoffSlotState;
  note: number | null;
  startedAt: number;
  heldBySustain: boolean;
  heldBySostenuto: boolean;
  initialized: boolean;
  program: number;
  lastExpression: number;
  lastDamper: number;
  lastSoft: number;
}

function clampMidiByte(value: number): number {
  return Math.max(0, Math.min(127, Math.round(value)));
}

/**
 * Pure MIDI state machine implementing Silent Pre-Trigger + per-channel Expression
 * (CC 11) handoff across 14 dedicated non-drum channels (MIDI Ch 2–9 and Ch 11–16).
 *
 * This lets Local-On pianos without Local Control Off (such as the Roland FP-10)
 * sustain or Sostenuto-hold notes smoothly after key release without doubled attacks
 * or 2-voice -> 1-voice volume drops.
 */
export class MidiThruHandoffEngine {
  private readonly slots: HandoffSlot[];
  private program = 0;
  private damperValue = 0;
  private sostenutoActive = false;
  private softValue = 0;
  private seq = 0;

  constructor() {
    this.slots = HANDOFF_CHANNELS.map((channel) => ({
      channel,
      state: 'idle',
      note: null,
      startedAt: 0,
      heldBySustain: false,
      heldBySostenuto: false,
      initialized: false,
      program: 0,
      lastExpression: 127,
      lastDamper: 0,
      lastSoft: 0,
    }));
  }

  public setProgram(program: number): void {
    this.program = clampMidiByte(program);
  }

  public noteOn(note: number, velocity: number): number[][] {
    const clampedNote = clampMidiByte(note);
    const clampedVel = Math.max(1, clampMidiByte(velocity));
    const slot = this.selectSlot(clampedNote);
    const ch = slot.channel;
    const msgs: number[][] = [];

    const wasSostenutoCaptured = Boolean(
      slot.note === clampedNote && slot.heldBySostenuto && this.sostenutoActive
    );

    if (!slot.initialized || slot.program !== this.program) {
      msgs.push([0xc0 | ch, this.program]);
      msgs.push([0xb0 | ch, 7, 127]);
      slot.initialized = true;
      slot.program = this.program;
    }

    if (slot.lastExpression !== HANDOFF_MUTED_EXPRESSION) {
      msgs.push([0xb0 | ch, 11, HANDOFF_MUTED_EXPRESSION]);
      slot.lastExpression = HANDOFF_MUTED_EXPRESSION;
    }

    if (slot.state !== 'idle' && slot.note !== null) {
      if (slot.lastDamper !== 0) {
        msgs.push([0xb0 | ch, 64, 0]);
        slot.lastDamper = 0;
      }
      msgs.push([0x80 | ch, slot.note, 0]);
    }

    if (slot.lastSoft !== this.softValue) {
      msgs.push([0xb0 | ch, 67, this.softValue]);
      slot.lastSoft = this.softValue;
    }

    if (slot.lastDamper !== this.damperValue) {
      msgs.push([0xb0 | ch, 64, this.damperValue]);
      slot.lastDamper = this.damperValue;
    }

    msgs.push([0x90 | ch, clampedNote, clampedVel]);

    slot.state = 'muted-held';
    slot.note = clampedNote;
    slot.startedAt = ++this.seq;
    slot.heldBySustain = false;
    slot.heldBySostenuto = wasSostenutoCaptured;

    return msgs;
  }

  public noteOff(note: number): number[][] {
    const clampedNote = clampMidiByte(note);
    const slot = this.slots.find(
      (s) => s.note === clampedNote && s.state === 'muted-held'
    );
    if (!slot) return [];

    const ch = slot.channel;
    const msgs: number[][] = [];
    const sustainedByDamper = this.damperValue >= HANDOFF_DAMPER_THRESHOLD;
    const sustainedBySostenuto = slot.heldBySostenuto && this.sostenutoActive;

    if (!sustainedByDamper && !sustainedBySostenuto) {
      if (slot.lastDamper !== 0) {
        msgs.push([0xb0 | ch, 64, 0]);
        slot.lastDamper = 0;
      }
      msgs.push([0x80 | ch, clampedNote, 0]);
      slot.state = 'idle';
      slot.note = null;
      slot.heldBySustain = false;
      slot.heldBySostenuto = false;
      return msgs;
    }

    if (slot.lastDamper !== this.damperValue) {
      msgs.push([0xb0 | ch, 64, this.damperValue]);
      slot.lastDamper = this.damperValue;
    }

    if (slot.lastExpression !== 127) {
      msgs.push([0xb0 | ch, 11, 127]);
      slot.lastExpression = 127;
    }

    slot.state = 'audible-sustained';
    slot.heldBySustain = sustainedByDamper;
    slot.heldBySostenuto = sustainedBySostenuto;

    if (!sustainedBySostenuto) {
      msgs.push([0x80 | ch, clampedNote, 0]);
    }

    return msgs;
  }

  public setDamper(value: number): number[][] {
    const v = clampMidiByte(value);
    this.damperValue = v;
    const msgs: number[][] = [];

    for (const slot of this.slots) {
      if (slot.state === 'idle') continue;
      const ch = slot.channel;

      if (slot.lastDamper !== v) {
        msgs.push([0xb0 | ch, 64, v]);
        slot.lastDamper = v;
      }

      if (slot.state === 'audible-sustained' && v < HANDOFF_DAMPER_THRESHOLD) {
        slot.heldBySustain = false;
        if (!slot.heldBySostenuto) {
          if (v > 0) {
            msgs.push([0xb0 | ch, 64, 0]);
            slot.lastDamper = 0;
          }
          slot.state = 'idle';
          slot.note = null;
        }
      }
    }

    return msgs;
  }

  public setSostenuto(isOn: boolean): number[][] {
    const wasOn = this.sostenutoActive;
    this.sostenutoActive = isOn;

    if (!wasOn && isOn) {
      for (const slot of this.slots) {
        if (slot.state === 'muted-held') {
          slot.heldBySostenuto = true;
        }
      }
      return [];
    }

    if (wasOn && !isOn) {
      const msgs: number[][] = [];
      for (const slot of this.slots) {
        if (!slot.heldBySostenuto) continue;
        slot.heldBySostenuto = false;
        if (slot.state === 'audible-sustained' && slot.note !== null) {
          msgs.push([0x80 | slot.channel, slot.note, 0]);
          if (this.damperValue >= HANDOFF_DAMPER_THRESHOLD) {
            slot.heldBySustain = true;
          } else {
            slot.state = 'idle';
            slot.note = null;
            slot.heldBySustain = false;
          }
        }
      }
      return msgs;
    }

    return [];
  }

  public setSoft(value: number): number[][] {
    const v = clampMidiByte(value);
    this.softValue = v;
    const msgs: number[][] = [];

    for (const slot of this.slots) {
      if (slot.state !== 'idle' && slot.lastSoft !== v) {
        msgs.push([0xb0 | slot.channel, 67, v]);
        slot.lastSoft = v;
      }
    }

    return msgs;
  }

  public hasActiveNotes(): boolean {
    return this.slots.some((s) => s.state !== 'idle');
  }

  public flushActive(): number[][] {
    const msgs: number[][] = [];

    for (const slot of this.slots) {
      if (slot.state === 'idle') continue;
      const ch = slot.channel;
      msgs.push([0xb0 | ch, 64, 0]);
      msgs.push([0xb0 | ch, 66, 0]);
      if (slot.note !== null) {
        msgs.push([0x80 | ch, slot.note, 0]);
      }
      msgs.push([0xb0 | ch, 123, 0]);
      msgs.push([0xb0 | ch, 11, 127]);
      slot.state = 'idle';
      slot.note = null;
      slot.heldBySustain = false;
      slot.heldBySostenuto = false;
      slot.lastDamper = 0;
      slot.lastExpression = 127;
    }

    return msgs;
  }

  public reset(): number[][] {
    const msgs = this.flushActive();
    this.damperValue = 0;
    this.sostenutoActive = false;
    this.softValue = 0;

    for (const slot of this.slots) {
      slot.initialized = false;
      slot.lastDamper = 0;
      slot.lastSoft = 0;
      slot.lastExpression = 127;
    }

    return msgs;
  }

  private selectSlot(note: number): HandoffSlot {
    const existing = this.slots.find((s) => s.state !== 'idle' && s.note === note);
    if (existing) return existing;

    const idle = this.slots.find((s) => s.state === 'idle');
    if (idle) return idle;

    let oldestSustained: HandoffSlot | null = null;
    for (const slot of this.slots) {
      if (
        slot.state === 'audible-sustained' &&
        (!oldestSustained || slot.startedAt < oldestSustained.startedAt)
      ) {
        oldestSustained = slot;
      }
    }
    if (oldestSustained) return oldestSustained;

    let oldestHeld = this.slots[0];
    for (const slot of this.slots) {
      if (slot.startedAt < oldestHeld.startedAt) {
        oldestHeld = slot;
      }
    }
    return oldestHeld;
  }
}
