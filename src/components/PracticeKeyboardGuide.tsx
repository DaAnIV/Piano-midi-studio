import { KEY_TO_MIDI, KEYBOARD_NOTE_RANGE } from '../utils/keyboardMidi';
import { midiToNoteName } from '../utils/midiProtocol';
import type { PracticeSettings, ScoreNote } from '../types/training';

const groups = [Object.entries(KEY_TO_MIDI).slice(0, 13), Object.entries(KEY_TO_MIDI).slice(13)];

export function PracticeKeyboardGuide({
  studioTranspose, settings, notes,
}: {
  studioTranspose: number;
  settings: PracticeSettings;
  notes: readonly ScoreNote[];
}) {
  const min = KEYBOARD_NOTE_RANGE.min + studioTranspose;
  const max = KEYBOARD_NOTE_RANGE.max + studioTranspose;
  const outside = new Set<number>();
  for (const note of notes) {
    if (settings.handFilter !== 'both' && note.hand !== settings.handFilter) continue;
    if (settings.sectionEnabled && (note.measure < settings.loopStartMeasure || note.measure > settings.loopEndMeasure)) continue;
    const pitch = Math.max(21, Math.min(108, note.midi + settings.transposeSemitones));
    if (pitch < min || pitch > max) outside.add(pitch);
  }
  return (
    <div className="mt-2 text-sm">
      {outside.size > 0 && (
        <p className="text-xs text-slate-700 dark:text-slate-300">
          QWERTY plays {midiToNoteName(min)} through {midiToNoteName(max)}.
          Use the virtual piano or a MIDI keyboard for {Array.from(outside).sort((a, b) => a - b).slice(0, 4).map(midiToNoteName).join(', ')}
          {outside.size > 4 ? ` and ${outside.size - 4} more pitches` : ''}.
        </p>
      )}
      <details>
        <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold">Keyboard shortcuts</summary>
        <div className="grid gap-2">
          {groups.map((group, index) => (
            <dl className="flex flex-wrap gap-1.5" key={index}>
              {group.map(([code, midi]) => (
                <div key={code} className="min-w-8 rounded-lg border border-slate-300 px-1.5 py-1 text-center text-xs dark:border-slate-600">
                  <dt><kbd>{code === 'Comma' ? ',' : code.replace(/^(Key|Digit)/, '')}</kbd></dt>
                  <dd>{midiToNoteName(midi + studioTranspose)}</dd>
                </div>
              ))}
            </dl>
          ))}
          <p>Space operates pedal 1, either Shift key operates pedal 2, and either Alt key operates pedal 3.</p>
        </div>
      </details>
    </div>
  );
}
