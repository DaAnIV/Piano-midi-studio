import type { RecordedMidiEvent, RecordingTake, RecordingTrack } from '../types/midi';
import { isStudioPedal } from './recordingState';

export function recordingTracks(take: RecordingTake): RecordingTrack[] {
  return take.version === 2 ? take.tracks : [{ id: 'part-1', events: take.events, muted: false }];
}

export function recordingEventCount(take: RecordingTake): number {
  return recordingTracks(take).reduce((count, track) => count + track.events.length, 0);
}

export function overdubTake(take: RecordingTake, events: RecordedMidiEvent[], durationMs: number): RecordingTake {
  return {
    id: take.id, name: take.name, createdAt: take.createdAt,
    durationMs: Math.max(take.durationMs, durationMs, events.at(-1)?.t ?? 0),
    version: 2,
    tracks: [
      recordingTracks(take)[0],
      { id: 'part-2', events, muted: false },
    ],
  };
}

export function takePlaybackEvents(take: RecordingTake): RecordedMidiEvent[] {
  const audible = recordingTracks(take).filter(track => !track.muted);
  if (audible.length < 2) return audible[0]?.events.toSorted((a, b) => a.t - b.t) ?? [];
  const scheduled = audible.flatMap((track, owner) => track.events.map(event => ({ event, owner })))
    .sort((a, b) => a.event.t - b.event.t);
  const notes = new Map<number, Set<number>>();
  const pedals = new Map<number, Map<number, number>>();
  const result: RecordedMidiEvent[] = [];
  for (const { event, owner } of scheduled) {
    const command = event.status & 0xf0;
    if (command === 0x90 || command === 0x80) {
      const pressed = command === 0x90 && event.data2 > 0;
      const held = notes.get(event.data1) ?? new Set<number>();
      if (pressed) {
        if (held.size === 0 || (held.size === 1 && held.has(owner))) result.push(event);
        held.add(owner);
        notes.set(event.data1, held);
      } else if (held.delete(owner) && held.size === 0) {
        notes.delete(event.data1);
        result.push(event);
      }
    } else if (command === 0xb0 && isStudioPedal(event.data1)) {
      const values = pedals.get(event.data1) ?? new Map<number, number>();
      const previous = Math.max(0, ...values.values());
      values.set(owner, event.data2);
      pedals.set(event.data1, values);
      const visible = Math.max(0, ...values.values());
      if (previous !== visible) result.push({ ...event, data2: visible });
    } else {
      result.push(event);
    }
  }
  return result;
}
