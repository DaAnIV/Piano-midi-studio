import { useCallback, useEffect, useRef, useState } from 'react';
import type { PedalConfig, PedalPresetId } from '../types/midi';

const STORAGE_PEDALS_KEY = 'concert_midi_studio_pedals_v1';

const DEFAULT_PEDALS: [PedalConfig, PedalConfig] = [
  {
    id: 1,
    label: 'Pedal 1',
    hardwareTag: 'Continuous',
    fn: 'sustain',
    cc: 64,
    invert: false,
    continuous: true,
  },
  {
    id: 2,
    label: 'Pedal 2',
    hardwareTag: 'Switch',
    fn: 'sostenuto',
    cc: 66,
    invert: false,
    continuous: false,
  },
];

export function useDualPedals(onNotify?: (msg: string) => void) {
  const [pedals, setPedals] = useState<[PedalConfig, PedalConfig]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_PEDALS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as PedalConfig[];
        if (Array.isArray(parsed) && parsed.length === 2) {
          return [parsed[0], parsed[1]];
        }
      }
    } catch {
      // Ignore storage errors
    }
    return DEFAULT_PEDALS;
  });

  const [pedalValues, setPedalValues] = useState<{ 1: number; 2: number }>({ 1: 0, 2: 0 });
  const [learningPedalId, setLearningPedalId] = useState<1 | 2 | null>(null);

  const pedalsRef = useRef(pedals);
  const learningRef = useRef(learningPedalId);

  useEffect(() => {
    pedalsRef.current = pedals;
    try {
      localStorage.setItem(STORAGE_PEDALS_KEY, JSON.stringify(pedals));
    } catch {
      // Ignore storage errors
    }
  }, [pedals]);

  useEffect(() => {
    learningRef.current = learningPedalId;
  }, [learningPedalId]);

  const updatePedal = useCallback((id: 1 | 2, partial: Partial<PedalConfig>) => {
    setPedals((prev) =>
      prev.map((p) => (p.id === id ? { ...p, ...partial } : p)) as [PedalConfig, PedalConfig]
    );
  }, []);

  const applyPreset = useCallback(
    (preset: Exclude<PedalPresetId, 'custom'>) => {
      setPedals((prev) => {
        const [p1, p2] = prev;
        if (preset === 'concert') {
          return [
            { ...p1, fn: 'sustain', continuous: true },
            { ...p2, fn: 'sostenuto', continuous: false },
          ];
        }
        if (preset === 'soft-sustain') {
          return [
            { ...p1, fn: 'sustain', continuous: true },
            { ...p2, fn: 'soft', continuous: false },
          ];
        }
        if (preset === 'reverse') {
          return [
            { ...p1, fn: 'sostenuto', continuous: false },
            { ...p2, fn: 'sustain', continuous: true },
          ];
        }
        return [
          { ...p1, fn: 'sostenuto', continuous: false },
          { ...p2, fn: 'soft', continuous: false },
        ];
      });
      onNotify?.(`Applied pedal preset: ${preset.replace('-', ' & ')}`);
    },
    [onNotify]
  );

  const activePreset: PedalPresetId = (() => {
    const [p1, p2] = pedals;
    if (p1.fn === 'sustain' && p2.fn === 'sostenuto') return 'concert';
    if (p1.fn === 'sustain' && p2.fn === 'soft') return 'soft-sustain';
    if (p1.fn === 'sostenuto' && p2.fn === 'sustain') return 'reverse';
    if (p1.fn === 'sostenuto' && p2.fn === 'soft') return 'sostenuto-soft';
    return 'custom';
  })();

  const syncGaugeByFunction = useCallback((fn: PedalConfig['fn'], val: number) => {
    const [p1, p2] = pedalsRef.current;
    if (p1.fn === fn) setPedalValues((prev) => ({ ...prev, 1: val }));
    if (p2.fn === fn) setPedalValues((prev) => ({ ...prev, 2: val }));
  }, []);

  const resetPedalValues = useCallback(() => {
    setPedalValues({ 1: 0, 2: 0 });
  }, []);

  const resetPedalsToDefault = useCallback(() => {
    setPedals(DEFAULT_PEDALS);
    setPedalValues({ 1: 0, 2: 0 });
    setLearningPedalId(null);
  }, []);

  const sustainCcValue =
    pedals[0].fn === 'sustain'
      ? pedalValues[1]
      : pedals[1].fn === 'sustain'
        ? pedalValues[2]
        : 0;

  return {
    pedals,
    pedalsRef,
    pedalValues,
    setPedalValues,
    learningPedalId,
    learningRef,
    setLearningPedalId,
    activePreset,
    sustainCcValue,
    updatePedal,
    applyPreset,
    syncGaugeByFunction,
    resetPedalValues,
    resetPedalsToDefault,
  };
}
