export type MidiVoiceSource = 'live' | 'recording' | 'training' | 'test';

const PEDAL_CONTROLLERS = new Set([64, 66, 67]);

/** Owns channel messages for one output, which can be shared by several players. */
export class MidiVoiceOwners {
  private notes = new Map<number, Set<MidiVoiceSource>>();
  private pedals = new Map<number, Map<MidiVoiceSource, number>>();

  constructor(private send: (message: number[], source: MidiVoiceSource) => void) {}

  public apply(source: MidiVoiceSource, message: number[]): void {
    const [status, number, value] = message;
    const type = status & 0xf0;
    const channel = status & 0x0f;
    const key = channel * 128 + number;

    if (type === 0x90 || type === 0x80) {
      const owners = this.notes.get(key);
      if (type === 0x90 && value > 0) {
        if (!owners) {
          this.notes.set(key, new Set([source]));
          this.send(message, source);
        } else {
          // A new source sharing this key should not retrigger the sounding voice.
          if (owners.size === 1 && owners.has(source)) this.send(message, source);
          owners.add(source);
        }
      } else if (owners?.delete(source) && owners.size === 0) {
        this.notes.delete(key);
        this.send([0x80 | channel, number, 0], source);
      }
      return;
    }

    if (type === 0xb0 && PEDAL_CONTROLLERS.has(number)) {
      const values = this.pedals.get(key) ?? new Map<MidiVoiceSource, number>();
      const before = Math.max(0, ...values.values());
      if (value > 0) values.set(source, value);
      else values.delete(source);
      if (values.size) this.pedals.set(key, values);
      else this.pedals.delete(key);
      const after = Math.max(0, ...values.values());
      if (before !== after) this.send([status, number, after], source);
      return;
    }

    this.send(message, source);
  }

  public fork(send: (message: number[], source: MidiVoiceSource) => void): MidiVoiceOwners {
    const copy = new MidiVoiceOwners(send);
    for (const [key, owners] of this.notes) copy.notes.set(key, new Set(owners));
    for (const [key, values] of this.pedals) copy.pedals.set(key, new Map(values));
    return copy;
  }

  public release(source: MidiVoiceSource): void {
    for (const key of this.notes.keys()) this.apply(source, [0x80 | (key >> 7), key & 127, 0]);
    for (const key of this.pedals.keys()) this.apply(source, [0xb0 | (key >> 7), key & 127, 0]);
  }

  public releaseAll(): void {
    this.release('live');
    this.release('recording');
    this.release('training');
    this.release('test');
  }
}
