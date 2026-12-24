import type { HandId, ScoreNote, TrainingPiece } from '../types/training';

interface CompactNoteSpec {
  m: number;
  b: number;
  midi: number;
  d: number;
  h: HandId;
}

function buildPieceNotes(prefix: string, beatsPerMeasure: number, specs: CompactNoteSpec[]): ScoreNote[] {
  return specs
    .map((s, idx) => ({
      id: `${prefix}-${idx}`,
      midi: s.midi,
      measure: s.m,
      beat: s.b,
      startBeat: (s.m - 1) * beatsPerMeasure + (s.b - 1),
      durationBeats: s.d,
      hand: s.h,
      accidental: null,
    }))
    .sort((a, b) => a.startBeat - b.startBeat || a.midi - b.midi);
}

/**
 * J.S. Bach — Prelude in C Major (BWV 846), Opening 8 Measures
 * Authentic 8-note arpeggio figures per half-measure (adapted cleanly to eighth-note flow in 4/4).
 */
function createBachPreludeC(): TrainingPiece {
  // Each measure repeats a 5-note broken chord figure across two half-measure cycles
  const chords: Array<[number, number, number, number, number]> = [
    [60, 64, 67, 72, 76], // M1: C major
    [60, 62, 69, 74, 77], // M2: Dm7/C
    [59, 62, 67, 74, 77], // M3: G7/B
    [60, 64, 67, 72, 76], // M4: C major
    [60, 64, 69, 76, 81], // M5: Am/C
    [60, 62, 66, 69, 74], // M6: D7/C
    [59, 62, 67, 74, 79], // M7: G/B
    [59, 60, 64, 67, 72], // M8: Cmaj7/B
  ];

  const specs: CompactNoteSpec[] = [];
  chords.forEach(([lh1, lh2, rh1, rh2, rh3], idx) => {
    const m = idx + 1;
    // Two half-measure arpeggio cycles per bar (beats 1..2.75 and beats 3..4.75)
    for (const offset of [0, 2]) {
      specs.push({ m, b: 1 + offset, midi: lh1, d: 2, h: 'lh' });
      specs.push({ m, b: 1.25 + offset, midi: lh2, d: 1.75, h: 'lh' });
      specs.push({ m, b: 1.5 + offset, midi: rh1, d: 0.5, h: 'rh' });
      specs.push({ m, b: 1.75 + offset, midi: rh2, d: 0.5, h: 'rh' });
      specs.push({ m, b: 2.0 + offset, midi: rh3, d: 0.5, h: 'rh' });
      specs.push({ m, b: 2.25 + offset, midi: rh1, d: 0.5, h: 'rh' });
      specs.push({ m, b: 2.5 + offset, midi: rh2, d: 0.5, h: 'rh' });
      specs.push({ m, b: 2.75 + offset, midi: rh3, d: 0.5, h: 'rh' });
    }
  });

  const notes = buildPieceNotes('bach-c', 4, specs);
  return {
    id: 'builtin-bach-prelude-c',
    title: 'Prelude in C Major (BWV 846 · Bars 1–8)',
    composer: 'J.S. Bach',
    sourceType: 'builtin',
    keySignatureFifths: 0,
    keySignatureLabel: 'C Major',
    timeSignatureBeats: 4,
    timeSignatureBeatType: 4,
    bpm: 76,
    totalMeasures: 8,
    notes,
    analysisNotes:
      'Built-in two-hand arpeggio study in C Major. Great for Wait Mode hand coordination and even rhythm in Tempo Mode.',
    createdAt: 1700000001000,
  };
}

/**
 * Christian Petzold — Minuet in G Major (BWV Anh. 114), Opening 8 Measures
 * Clear right-hand melody + left-hand accompaniment in 3/4, G Major (1 sharp: F#).
 */
function createMinuetInG(): TrainingPiece {
  const specs: CompactNoteSpec[] = [
    // M1
    { m: 1, b: 1, midi: 74, d: 1, h: 'rh' },
    { m: 1, b: 2, midi: 67, d: 0.5, h: 'rh' },
    { m: 1, b: 2.5, midi: 69, d: 0.5, h: 'rh' },
    { m: 1, b: 3, midi: 71, d: 0.5, h: 'rh' },
    { m: 1, b: 3.5, midi: 72, d: 0.5, h: 'rh' },
    { m: 1, b: 1, midi: 55, d: 2, h: 'lh' },
    { m: 1, b: 1, midi: 59, d: 2, h: 'lh' },
    { m: 1, b: 3, midi: 57, d: 1, h: 'lh' },

    // M2
    { m: 2, b: 1, midi: 74, d: 1, h: 'rh' },
    { m: 2, b: 2, midi: 67, d: 1, h: 'rh' },
    { m: 2, b: 3, midi: 67, d: 1, h: 'rh' },
    { m: 2, b: 1, midi: 59, d: 3, h: 'lh' },

    // M3
    { m: 3, b: 1, midi: 76, d: 1, h: 'rh' },
    { m: 3, b: 2, midi: 72, d: 0.5, h: 'rh' },
    { m: 3, b: 2.5, midi: 74, d: 0.5, h: 'rh' },
    { m: 3, b: 3, midi: 76, d: 0.5, h: 'rh' },
    { m: 3, b: 3.5, midi: 78, d: 0.5, h: 'rh' },
    { m: 3, b: 1, midi: 60, d: 3, h: 'lh' },

    // M4
    { m: 4, b: 1, midi: 79, d: 1, h: 'rh' },
    { m: 4, b: 2, midi: 67, d: 1, h: 'rh' },
    { m: 4, b: 3, midi: 67, d: 1, h: 'rh' },
    { m: 4, b: 1, midi: 59, d: 3, h: 'lh' },

    // M5
    { m: 5, b: 1, midi: 72, d: 1, h: 'rh' },
    { m: 5, b: 2, midi: 74, d: 0.5, h: 'rh' },
    { m: 5, b: 2.5, midi: 72, d: 0.5, h: 'rh' },
    { m: 5, b: 3, midi: 71, d: 0.5, h: 'rh' },
    { m: 5, b: 3.5, midi: 69, d: 0.5, h: 'rh' },
    { m: 5, b: 1, midi: 57, d: 3, h: 'lh' },

    // M6
    { m: 6, b: 1, midi: 71, d: 1, h: 'rh' },
    { m: 6, b: 2, midi: 72, d: 0.5, h: 'rh' },
    { m: 6, b: 2.5, midi: 71, d: 0.5, h: 'rh' },
    { m: 6, b: 3, midi: 69, d: 0.5, h: 'rh' },
    { m: 6, b: 3.5, midi: 67, d: 0.5, h: 'rh' },
    { m: 6, b: 1, midi: 55, d: 3, h: 'lh' },

    // M7
    { m: 7, b: 1, midi: 66, d: 1, h: 'rh' },
    { m: 7, b: 2, midi: 67, d: 0.5, h: 'rh' },
    { m: 7, b: 2.5, midi: 69, d: 0.5, h: 'rh' },
    { m: 7, b: 3, midi: 71, d: 0.5, h: 'rh' },
    { m: 7, b: 3.5, midi: 67, d: 0.5, h: 'rh' },
    { m: 7, b: 1, midi: 50, d: 1, h: 'lh' },
    { m: 7, b: 2, midi: 59, d: 1, h: 'lh' },
    { m: 7, b: 3, midi: 55, d: 1, h: 'lh' },

    // M8
    { m: 8, b: 1, midi: 69, d: 3, h: 'rh' },
    { m: 8, b: 1, midi: 50, d: 1, h: 'lh' },
    { m: 8, b: 2, midi: 54, d: 1, h: 'lh' },
    { m: 8, b: 3, midi: 57, d: 1, h: 'lh' },
  ];

  const notes = buildPieceNotes('minuet-g', 3, specs);
  return {
    id: 'builtin-minuet-in-g',
    title: 'Minuet in G Major (BWV Anh. 114 · Bars 1–8)',
    composer: 'Christian Petzold',
    sourceType: 'builtin',
    keySignatureFifths: 1,
    keySignatureLabel: 'G Major',
    timeSignatureBeats: 3,
    timeSignatureBeatType: 4,
    bpm: 104,
    totalMeasures: 8,
    notes,
    analysisNotes:
      'Built-in 3/4 repertoire piece in G Major (F#). Ideal for practicing Right Hand melody alone with Left Hand accompaniment.',
    createdAt: 1700000002000,
  };
}

export const STARTER_TRAINING_PIECES: TrainingPiece[] = [
  createMinuetInG(),
  createBachPreludeC(),
];
