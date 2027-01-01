import { detect } from '@tonaljs/chord-detect';
import { midiToNoteName } from './midiProtocol';

const conventional = new Set(['M', 'm', '6', 'm6', '7', 'maj7', 'm7', 'sus2', 'sus4', 'dim', 'aug', 'o', '+']);
const splitName = (name: string) => /^([A-G][#b]*)(.*?)(?:\/([A-G][#b]*))?$/.exec(name);

export function detectLiveChord(pitchClasses: number, bass: number | null): string | null {
  if (bass === null) return null;
  const bassClass = bass % 12;
  // Tonal treats the first pitch class as bass, so preserve it before ordering the rest.
  const pitches = [bassClass];
  for (let pitch = 0; pitch < 12; pitch++) {
    if (pitch !== bassClass && (pitchClasses & (1 << pitch))) pitches.push(pitch);
  }
  if (pitches.length < 3) return null;
  const notes = pitches.map((pitch) => midiToNoteName(pitch).replace(/-?\d+$/, ''));
  const [best, ...alternatives] = detect(notes, { missingFifth: false, compose: false });
  if (!best) return null;
  const match = splitName(best);
  if (!match) return best;
  const [, root, quality, slash] = match;
  if (slash && conventional.has(quality) && alternatives.some((name) => {
    const other = splitName(name);
    return other && other[1] !== root && other[3] && conventional.has(other[2]);
  })) return null;
  return `${root}${quality === 'M' ? '' : quality}${slash ? `/${slash}` : ''}`;
}
