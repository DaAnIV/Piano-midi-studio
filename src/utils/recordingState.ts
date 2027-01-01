import type { RecordedMidiEvent } from '../types/midi';

export const STUDIO_PEDALS = [64, 66, 67] as const;
export type StudioPedal = (typeof STUDIO_PEDALS)[number];

export function isStudioPedal(controller: number): controller is StudioPedal {
  return controller === 64 || controller === 66 || controller === 67;
}

export function pedalSnapshot(controllers: ReadonlyMap<StudioPedal, number>): RecordedMidiEvent[] {
  return STUDIO_PEDALS.flatMap((controller) => {
    const value = controllers.get(controller) ?? 0;
    return value > 0 ? [{ t: 0, status: 0xb0, data1: controller, data2: value }] : [];
  });
}

/** Take playback is piano-pitch based. Rebuild the pedal-held voices before the first event at the seek time. */
export function restoreRecordingState(
  events: readonly RecordedMidiEvent[],
  offsetMs: number,
  halfDamper: boolean,
): { next: number; prelude: RecordedMidiEvent[] } {
  const held = new Map<number, number>();
  const sustained = new Map<number, number>();
  let captured = new Map<number, number>();
  const controllers = new Map<StudioPedal, number>();
  const damperThreshold = halfDamper ? 20 : 64;
  const damperOn = () => (controllers.get(64) ?? 0) >= damperThreshold;

  let next = 0;
  while (next < events.length && events[next].t < offsetMs) {
    const { status, data1, data2 } = events[next++];
    const command = status & 0xf0;
    if (command === 0x90 && data2 > 0) {
      held.set(data1, data2);
      sustained.delete(data1);
    } else if (command === 0x80 || command === 0x90) {
      const velocity = held.get(data1);
      held.delete(data1);
      if (velocity !== undefined && damperOn() && !captured.has(data1)) {
        sustained.set(data1, velocity);
      }
    } else if (command === 0xb0 && isStudioPedal(data1)) {
      const previous = controllers.get(data1) ?? 0;
      controllers.set(data1, data2);
      if (data1 === 64 && !damperOn()) sustained.clear();
      if (data1 === 66 && previous < 64 && data2 >= 64) {
        captured = new Map(held);
      } else if (data1 === 66 && previous >= 64 && data2 < 64) {
        if (damperOn()) {
          for (const [pitch, velocity] of captured) {
            if (!held.has(pitch)) sustained.set(pitch, velocity);
          }
        }
        captured.clear();
      }
    }
  }

  const prelude: RecordedMidiEvent[] = [];
  const send = (status: number, data1: number, data2: number) => {
    prelude.push({ t: offsetMs, status, data1, data2 });
  };
  // Start captured notes first so CC66 latches only those keys.
  for (const controller of [67, 64] as const) {
    const value = controllers.get(controller) ?? 0;
    if (value > 0) send(0xb0, controller, value);
  }
  for (const [pitch, velocity] of captured) send(0x90, pitch, held.get(pitch) ?? velocity);
  const sostenuto = controllers.get(66) ?? 0;
  if (sostenuto >= 64) send(0xb0, 66, sostenuto);
  for (const pitch of captured.keys()) {
    if (!held.has(pitch)) send(0x80, pitch, 0);
  }
  for (const [pitch, velocity] of sustained) {
    send(0x90, pitch, velocity);
    send(0x80, pitch, 0);
  }
  for (const [pitch, velocity] of held) {
    if (!captured.has(pitch)) send(0x90, pitch, velocity);
  }
  return { next, prelude };
}
