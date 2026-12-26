import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  PedalConfig,
  PedalDetectionCandidate,
  PedalFunction,
  PedalId,
  PedalPresetId,
} from '../types/midi';

const STORAGE_PEDALS_KEY = 'concert_midi_studio_pedals_v1';
const STORAGE_PEDALS_MIGRATED_KEY = 'concert_midi_studio_pedals_migrated_v2';

export const DEFAULT_PEDALS: PedalConfig[] = [
  {
    id: 1,
    label: 'Pedal 1',
    hardwareTag: 'Continuous',
    fn: 'sustain',
    cc: 64,
    invert: false,
    continuous: true,
  },
];

export function isLegacyDefaultTwoPedals(list: PedalConfig[]): boolean {
  if (list.length !== 2) return false;
  const [p1, p2] = list;
  return (
    p1.fn === 'sustain' &&
    p1.cc === 64 &&
    p1.continuous &&
    !p1.invert &&
    !p1.autoDetected &&
    p2.fn === 'sostenuto' &&
    p2.cc === 66 &&
    !p2.continuous &&
    !p2.invert &&
    !p2.autoDetected
  );
}

const STANDARD_PEDAL_CCS: Record<number, { fn: PedalFunction; label: string; defaultContinuous: boolean }> = {
  64: { fn: 'sustain', label: 'Half-Damper Sustain', defaultContinuous: true },
  66: { fn: 'sostenuto', label: 'Sostenuto', defaultContinuous: false },
  67: { fn: 'soft', label: 'Una Corda Soft', defaultContinuous: false },
};

const IGNORED_UTILITY_CCS = new Set([0, 7, 10, 32]);

function normalizePedalList(list: PedalConfig[]): PedalConfig[] {
  const clamped = list.slice(0, 3);
  if (clamped.length === 0) return DEFAULT_PEDALS;
  return clamped.map((p, index) => {
    const id = (index + 1) as PedalId;
    return {
      ...p,
      id,
      label: `Pedal ${id}`,
      hardwareTag: p.continuous ? 'Continuous' : 'Switch',
    };
  });
}

function suggestFunctionForCc(cc: number, usedFunctions: Set<PedalFunction>): PedalFunction {
  if (cc === 64 && !usedFunctions.has('sustain')) return 'sustain';
  if (cc === 66 && !usedFunctions.has('sostenuto')) return 'sostenuto';
  if (cc === 67 && !usedFunctions.has('soft')) return 'soft';
  const order: PedalFunction[] = ['sustain', 'sostenuto', 'soft'];
  return order.find((fn) => !usedFunctions.has(fn)) ?? 'sustain';
}

export function useDualPedals(onNotify?: (msg: string) => void) {
  const [pedals, setPedals] = useState<PedalConfig[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_PEDALS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as PedalConfig[];
        if (Array.isArray(parsed) && parsed.length >= 1 && parsed.length <= 3) {
          const normalized = normalizePedalList(parsed);
          const alreadyMigrated = localStorage.getItem(STORAGE_PEDALS_MIGRATED_KEY) === '1';
          if (!alreadyMigrated) {
            localStorage.setItem(STORAGE_PEDALS_MIGRATED_KEY, '1');
            if (isLegacyDefaultTwoPedals(normalized)) {
              return DEFAULT_PEDALS;
            }
          }
          return normalized;
        }
      }
      localStorage.setItem(STORAGE_PEDALS_MIGRATED_KEY, '1');
    } catch {
      // Ignore storage errors
    }
    return DEFAULT_PEDALS;
  });

  const [pedalValues, setPedalValues] = useState<Record<PedalId, number>>({ 1: 0, 2: 0, 3: 0 });
  const [learningPedalId, setLearningPedalId] = useState<PedalId | null>(null);
  const [isDetectingPedals, setIsDetectingPedals] = useState(false);
  const [detectedCandidates, setDetectedCandidates] = useState<PedalDetectionCandidate[]>([]);

  const pedalsRef = useRef(pedals);
  const learningRef = useRef(learningPedalId);
  const isDetectingRef = useRef(isDetectingPedals);
  const detectedCandidatesRef = useRef(detectedCandidates);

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

  useEffect(() => {
    isDetectingRef.current = isDetectingPedals;
  }, [isDetectingPedals]);

  useEffect(() => {
    detectedCandidatesRef.current = detectedCandidates;
  }, [detectedCandidates]);

  const updatePedal = useCallback((id: PedalId, partial: Partial<PedalConfig>) => {
    setPedals((prev) =>
      prev.map((p) => {
        if (p.id !== id) return p;
        const merged = { ...p, ...partial };
        return {
          ...merged,
          hardwareTag: merged.continuous ? 'Continuous' : 'Switch',
        };
      })
    );
  }, []);

  const replacePedals = useCallback((nextPedals: PedalConfig[]) => {
    const normalized = normalizePedalList(nextPedals);
    setPedals(normalized);
    setPedalValues({ 1: 0, 2: 0, 3: 0 });
  }, []);

  const addPedal = useCallback(() => {
    setPedals((prev) => {
      if (prev.length >= 3) return prev;
      const usedFns = new Set(prev.map((p) => p.fn));
      const usedCcs = new Set(prev.map((p) => p.cc));
      const nextFn: PedalFunction = !usedFns.has('sustain')
        ? 'sustain'
        : !usedFns.has('sostenuto')
          ? 'sostenuto'
          : !usedFns.has('soft')
            ? 'soft'
            : 'off';
      const defaultCc =
        nextFn === 'sustain'
          ? 64
          : nextFn === 'sostenuto'
            ? 66
            : nextFn === 'soft'
              ? 67
              : 68;
      const nextCc = !usedCcs.has(defaultCc)
        ? defaultCc
        : [64, 66, 67, 68, 69].find((c) => !usedCcs.has(c)) ?? 68;
      const nextId = (prev.length + 1) as PedalId;
      const isContinuous = nextFn === 'sustain';
      return [
        ...prev,
        {
          id: nextId,
          label: `Pedal ${nextId}`,
          hardwareTag: isContinuous ? 'Continuous' : 'Switch',
          fn: nextFn,
          cc: nextCc,
          invert: false,
          continuous: isContinuous,
          autoDetected: false,
        },
      ];
    });
  }, []);

  const removePedal = useCallback((id: PedalId) => {
    setPedals((prev) => {
      if (prev.length <= 1) return prev;
      return normalizePedalList(prev.filter((p) => p.id !== id));
    });
    setPedalValues({ 1: 0, 2: 0, 3: 0 });
    setLearningPedalId((curr) => (curr === id ? null : curr));
  }, []);

  const applyPreset = useCallback(
    (preset: Exclude<PedalPresetId, 'custom'>) => {
      let next: PedalConfig[];
      if (preset === 'single-sustain') {
        next = [
          {
            id: 1,
            label: 'Pedal 1',
            hardwareTag: 'Continuous',
            fn: 'sustain',
            cc: 64,
            invert: false,
            continuous: true,
          },
        ];
      } else if (preset === 'concert') {
        next = [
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
      } else if (preset === 'soft-sustain') {
        next = [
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
            fn: 'soft',
            cc: 67,
            invert: false,
            continuous: false,
          },
        ];
      } else if (preset === 'triple-grand') {
        next = [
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
          {
            id: 3,
            label: 'Pedal 3',
            hardwareTag: 'Switch',
            fn: 'soft',
            cc: 67,
            invert: false,
            continuous: false,
          },
        ];
      } else {
        next = [
          {
            id: 1,
            label: 'Pedal 1',
            hardwareTag: 'Switch',
            fn: 'sostenuto',
            cc: 66,
            invert: false,
            continuous: false,
          },
          {
            id: 2,
            label: 'Pedal 2',
            hardwareTag: 'Continuous',
            fn: 'sustain',
            cc: 64,
            invert: false,
            continuous: true,
          },
        ];
      }

      setPedals(next);
      setPedalValues({ 1: 0, 2: 0, 3: 0 });
      const names: Record<Exclude<PedalPresetId, 'custom'>, string> = {
        'single-sustain': 'Single Sustain',
        concert: '2-Pedal Concert (Sustain + Sostenuto)',
        'soft-sustain': '2-Pedal (Sustain + Soft)',
        'triple-grand': '3-Pedal Concert Grand',
        reverse: 'Reversed (Sostenuto + Sustain)',
      };
      onNotify?.(`Applied pedal preset: ${names[preset]}`);
    },
    [onNotify]
  );

  /**
   * Always-on passive auto-detection during live playing:
   * 1) Promotes a Switch pedal to Continuous Half-Damper if intermediate values (1..126) arrive.
   * 2) Automatically expands pedal slots (up to 3) when an unmapped standard piano pedal CC (64/66/67) arrives.
   */
  const autoDetectIncomingCc = useCallback(
    (cc: number, rawValue: number): PedalConfig | null => {
      const current = pedalsRef.current;
      const isIntermediate = rawValue > 0 && rawValue < 127;

      // 1. Check if an already-mapped pedal should be upgraded to Continuous
      const existing = current.find((p) => p.fn !== 'off' && p.cc === cc);
      if (existing) {
        if (!existing.continuous && isIntermediate) {
          const updated = current.map((p) =>
            p.id === existing.id
              ? { ...p, continuous: true, hardwareTag: 'Continuous', autoDetected: true }
              : p
          );
          pedalsRef.current = updated;
          setPedals(updated);
          onNotify?.(`Auto-detected Continuous Half-Damper on ${existing.label} (CC ${cc})`);
        }
        return null;
      }

      // 2. Auto-expand up to 3 pedals when an unseen standard piano pedal CC arrives
      const standard = STANDARD_PEDAL_CCS[cc];
      if (standard && current.length < 3 && rawValue > 10) {
        const nextId = (current.length + 1) as PedalId;
        const continuous = isIntermediate || standard.defaultContinuous;
        const newPedal: PedalConfig = {
          id: nextId,
          label: `Pedal ${nextId}`,
          hardwareTag: continuous ? 'Continuous' : 'Switch',
          fn: standard.fn,
          cc,
          invert: false,
          continuous,
          autoDetected: true,
        };
        const updated = [...current, newPedal];
        pedalsRef.current = updated;
        setPedals(updated);
        onNotify?.(`Detected Pedal ${nextId}: ${standard.label} (CC ${cc})`);
        return newPedal;
      }

      return null;
    },
    [onNotify]
  );

  // Guided Detect Pedals Wizard
  const startPedalDetection = useCallback(() => {
    setLearningPedalId(null);
    setDetectedCandidates([]);
    detectedCandidatesRef.current = [];
    setIsDetectingPedals(true);
    isDetectingRef.current = true;
  }, []);

  const cancelPedalDetection = useCallback(() => {
    setIsDetectingPedals(false);
    isDetectingRef.current = false;
    setDetectedCandidates([]);
    detectedCandidatesRef.current = [];
  }, []);

  const recordDetectionCc = useCallback((cc: number, value: number) => {
    if (cc >= 120 || IGNORED_UTILITY_CCS.has(cc)) return;

    setDetectedCandidates((prev) => {
      const idx = prev.findIndex((c) => c.cc === cc);
      const isIntermediate = value > 0 && value < 127;

      if (idx !== -1) {
        const existing = prev[idx];
        const minValue = Math.min(existing.minValue, value);
        const maxValue = Math.max(existing.maxValue, value);
        const sawIntermediate = existing.sawIntermediate || isIntermediate;
        const sampleCount = existing.sampleCount + 1;
        // Polarity: inverted if resting state is high (>=96) while pressed drops low (<=31)
        const invert =
          (existing.firstValue >= 96 && minValue <= 31) ||
          (value >= 96 && minValue <= 31 && sampleCount >= 2 && existing.firstValue <= 31);

        const updated: PedalDetectionCandidate = {
          ...existing,
          minValue,
          maxValue,
          lastValue: value,
          sawIntermediate,
          sampleCount,
          continuous: sawIntermediate,
          invert,
        };
        const next = prev.map((item, i) => (i === idx ? updated : item));
        detectedCandidatesRef.current = next;
        return next;
      }

      // Max 3 pedals
      if (prev.length >= 3) return prev;

      const usedFns = new Set(prev.map((c) => c.suggestedFn));
      const suggestedFn = suggestFunctionForCc(cc, usedFns);
      const candidate: PedalDetectionCandidate = {
        cc,
        firstValue: value,
        minValue: value,
        maxValue: value,
        lastValue: value,
        sawIntermediate: isIntermediate,
        sampleCount: 1,
        continuous: isIntermediate,
        invert: false,
        suggestedFn,
      };
      const next = [...prev, candidate];
      detectedCandidatesRef.current = next;
      return next;
    });
  }, []);

  const applyDetectedPedals = useCallback(() => {
    const candidates = detectedCandidatesRef.current;
    if (candidates.length === 0) {
      cancelPedalDetection();
      return;
    }

    // Order standard functions cleanly: Sustain -> Sostenuto -> Soft
    const fnRank: Record<PedalFunction, number> = {
      sustain: 0,
      sostenuto: 1,
      soft: 2,
      off: 3,
    };
    const sorted = [...candidates].sort((a, b) => fnRank[a.suggestedFn] - fnRank[b.suggestedFn]);

    const nextPedals: PedalConfig[] = sorted.map((c, index) => {
      const id = (index + 1) as PedalId;
      return {
        id,
        label: `Pedal ${id}`,
        hardwareTag: c.continuous ? 'Continuous' : 'Switch',
        fn: c.suggestedFn,
        cc: c.cc,
        invert: c.invert,
        continuous: c.continuous,
        autoDetected: true,
      };
    });

    setPedals(nextPedals);
    setPedalValues({ 1: 0, 2: 0, 3: 0 });
    setIsDetectingPedals(false);
    isDetectingRef.current = false;
    setDetectedCandidates([]);
    detectedCandidatesRef.current = [];

    onNotify?.(
      `Applied ${nextPedals.length} detected pedal${nextPedals.length > 1 ? 's' : ''}`
    );
  }, [cancelPedalDetection, onNotify]);

  const activePreset: PedalPresetId = (() => {
    if (pedals.length === 1 && pedals[0].fn === 'sustain') return 'single-sustain';
    if (pedals.length === 2) {
      const [p1, p2] = pedals;
      if (p1.fn === 'sustain' && p2.fn === 'sostenuto') return 'concert';
      if (p1.fn === 'sustain' && p2.fn === 'soft') return 'soft-sustain';
      if (p1.fn === 'sostenuto' && p2.fn === 'sustain') return 'reverse';
    }
    if (
      pedals.length === 3 &&
      pedals[0].fn === 'sustain' &&
      pedals[1].fn === 'sostenuto' &&
      pedals[2].fn === 'soft'
    ) {
      return 'triple-grand';
    }
    return 'custom';
  })();

  const syncGaugeByFunction = useCallback((fn: PedalConfig['fn'], val: number) => {
    const matched = pedalsRef.current.filter((p) => p.fn === fn);
    if (matched.length === 0) return;
    setPedalValues((prev) => {
      const next = { ...prev };
      for (const p of matched) {
        next[p.id] = val;
      }
      return next;
    });
  }, []);

  const resetPedalValues = useCallback(() => {
    setPedalValues({ 1: 0, 2: 0, 3: 0 });
  }, []);

  const resetPedalsToDefault = useCallback(() => {
    setPedals(DEFAULT_PEDALS);
    setPedalValues({ 1: 0, 2: 0, 3: 0 });
    setLearningPedalId(null);
    setIsDetectingPedals(false);
    setDetectedCandidates([]);
  }, []);

  const sustainPedal = pedals.find((p) => p.fn === 'sustain');
  const sustainCcValue = sustainPedal ? pedalValues[sustainPedal.id] : 0;

  return {
    pedals,
    pedalsRef,
    pedalValues,
    setPedalValues,
    learningPedalId,
    learningRef,
    setLearningPedalId,
    isDetectingPedals,
    isDetectingRef,
    detectedCandidates,
    activePreset,
    sustainCcValue,
    updatePedal,
    replacePedals,
    addPedal,
    removePedal,
    applyPreset,
    autoDetectIncomingCc,
    startPedalDetection,
    cancelPedalDetection,
    recordDetectionCc,
    applyDetectedPedals,
    syncGaugeByFunction,
    resetPedalValues,
    resetPedalsToDefault,
  };
}
