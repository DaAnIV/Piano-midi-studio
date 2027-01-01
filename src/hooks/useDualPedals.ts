import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  PedalConfig,
  PedalDetectionCandidate,
  PedalFunction,
  PedalId,
  PedalRawReading,
  PedalInputSource,
  PedalSourceMode,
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
    source: 'piano',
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

const STANDARD_PEDAL_CCS: Record<number, { fn: PedalFunction; label: string }> = {
  64: { fn: 'sustain', label: 'Sustain' },
  66: { fn: 'sostenuto', label: 'Sostenuto' },
  67: { fn: 'soft', label: 'Soft' },
};

const PEDAL_FUNCTION_LABELS: Record<PedalFunction, string> = {
  sustain: 'Sustain',
  sostenuto: 'Sostenuto',
  soft: 'Soft',
  off: 'Disabled',
};

const IGNORED_UTILITY_CCS = new Set([0, 7, 10, 32]);

export function getStandardCcForFunction(fn: PedalFunction): number | null {
  switch (fn) {
    case 'sustain':
      return 64;
    case 'sostenuto':
      return 66;
    case 'soft':
      return 67;
    case 'off':
    default:
      return null;
  }
}

export function getEffectivePedalSource(
  pedal: Pick<PedalConfig, 'id' | 'source'>,
  mode: PedalSourceMode
): PedalInputSource {
  if (mode === 'piano') return 'piano';
  if (mode === 'external') return 'external';
  return pedal.source ?? (pedal.id === 1 ? 'piano' : 'external');
}

export function isIncomingSourceAllowed(
  incomingSource: PedalInputSource,
  mode: PedalSourceMode
): boolean {
  return mode === 'both' || incomingSource === mode;
}

export function doesPedalMatchIncoming(
  pedal: PedalConfig,
  incomingSource: PedalInputSource,
  cc: number,
  mode: PedalSourceMode
): boolean {
  if (pedal.fn === 'off' || pedal.cc !== cc || !isIncomingSourceAllowed(incomingSource, mode)) {
    return false;
  }
  return getEffectivePedalSource(pedal, mode) === incomingSource;
}

export function resolvePedalValue(
  fn: PedalFunction,
  rawCcValue: number,
  invert: boolean,
  halfDamperEnabled: boolean
): number {
  if (fn === 'off') return 0;
  const clamped = Math.max(0, Math.min(127, Math.round(rawCcValue)));
  const oriented = invert ? 127 - clamped : clamped;
  if (fn === 'sustain') {
    return halfDamperEnabled ? oriented : oriented >= 64 ? 127 : 0;
  }
  if (fn === 'sostenuto') {
    return oriented >= 64 ? 127 : 0;
  }
  return oriented;
}

export function resolveConfiguredPedalValue(
  pedal: PedalConfig,
  rawValue: number,
  halfDamperEnabled: boolean,
): number {
  const calibration = pedal.calibration;
  if (!calibration || calibration.rest === calibration.pressed) {
    return resolvePedalValue(pedal.fn, rawValue, pedal.invert, halfDamperEnabled);
  }
  const min = Math.min(calibration.rest, calibration.pressed);
  const max = Math.max(calibration.rest, calibration.pressed);
  const normalized = ((rawValue - min) / (max - min)) * 127;
  const value = resolvePedalValue(pedal.fn, normalized, pedal.invert, halfDamperEnabled);
  return pedal.continuous ? value : value >= 64 ? 127 : 0;
}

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

export function resizePedalList(
  list: PedalConfig[],
  targetCount: PedalId,
  mode: PedalSourceMode = 'piano'
): PedalConfig[] {
  if (targetCount === list.length) return list;
  if (targetCount < list.length) {
    return normalizePedalList(list.slice(0, targetCount));
  }

  const next = list.map((p) => ({ ...p }));
  while (next.length < targetCount) {
    const usedFns = new Set(next.map((p) => p.fn));
    const nextFn: PedalFunction = !usedFns.has('sustain')
      ? 'sustain'
      : !usedFns.has('sostenuto')
        ? 'sostenuto'
        : !usedFns.has('soft')
          ? 'soft'
          : 'off';

    const source: PedalInputSource =
      mode === 'external'
        ? 'external'
        : mode === 'piano'
          ? 'piano'
          : next.some((p) => getEffectivePedalSource(p, 'both') === 'piano')
            ? 'external'
            : 'piano';

    const usedCcsOnSource = new Set(
      next
        .filter((p) => p.fn !== 'off' && getEffectivePedalSource(p, mode) === source)
        .map((p) => p.cc)
    );
    const preferredCc = getStandardCcForFunction(nextFn) ?? 68;
    const nextCc = !usedCcsOnSource.has(preferredCc)
      ? preferredCc
      : [64, 66, 67, 68, 69].find((c) => !usedCcsOnSource.has(c)) ?? 68;

    const nextId = (next.length + 1) as PedalId;
    const isContinuous = nextFn === 'sustain';
    next.push({
      id: nextId,
      label: `Pedal ${nextId}`,
      hardwareTag: isContinuous ? 'Continuous' : 'Switch',
      fn: nextFn,
      cc: nextCc,
      invert: false,
      continuous: isContinuous,
      source,
      autoDetected: false,
    });
  }

  return normalizePedalList(next);
}

export function preparePedalsForSourceMode(
  list: PedalConfig[],
  nextMode: PedalSourceMode
): PedalConfig[] {
  if (nextMode !== 'both') {
    return list;
  }

  const base = list.length < 2 ? resizePedalList(list, 2, 'both') : list;
  const hasExplicitBoth =
    base.some((p) => p.source === 'piano') && base.some((p) => p.source === 'external');

  if (hasExplicitBoth) {
    return normalizePedalList(
      base.map((p) => ({
        ...p,
        source: p.source ?? (p.id === 1 ? 'piano' : 'external'),
      }))
    );
  }

  return normalizePedalList(
    base.map((p, index) => ({
      ...p,
      source: index === 0 ? 'piano' : 'external',
    }))
  );
}

export function updatePedalConfig(
  list: PedalConfig[],
  id: PedalId,
  partial: Partial<PedalConfig>,
  mode: PedalSourceMode = 'piano'
): PedalConfig[] {
  return list.map((p) => {
    if (p.id !== id) return p;
    const merged: PedalConfig = { ...p, ...partial };

    if (partial.cc !== undefined) {
      merged.cc = Math.max(0, Math.min(127, Math.round(partial.cc)));
    } else if (partial.fn !== undefined && partial.fn !== p.fn) {
      if (!p.autoDetected && p.cc === getStandardCcForFunction(p.fn)) {
        const nextStdCc = getStandardCcForFunction(partial.fn);
        const targetSource = getEffectivePedalSource(merged, mode);
        const ccUsedByOther =
          nextStdCc !== null &&
          list.some(
            (other) =>
              other.id !== id &&
              other.fn !== 'off' &&
              getEffectivePedalSource(other, mode) === targetSource &&
              other.cc === nextStdCc
          );
        if (nextStdCc !== null && !ccUsedByOther) {
          merged.cc = nextStdCc;
        }
      }
    }

    if (merged.cc !== p.cc || getEffectivePedalSource(merged, mode) !== getEffectivePedalSource(p, mode)) {
      merged.calibration = undefined;
    }
    const isContinuous = partial.continuous ?? (merged.fn === p.fn ? p.continuous : merged.fn === 'sustain');
    return {
      ...merged,
      continuous: isContinuous,
      hardwareTag: isContinuous ? 'Continuous' : 'Switch',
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
  const [rawPedalReadings, setRawPedalReadings] = useState<Partial<Record<PedalId, PedalRawReading>>>({});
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

  const cancelPedalDetection = useCallback(() => {
    setIsDetectingPedals(false);
    isDetectingRef.current = false;
    setDetectedCandidates([]);
    detectedCandidatesRef.current = [];
  }, []);

  const updatePedal = useCallback(
    (id: PedalId, partial: Partial<PedalConfig>, mode: PedalSourceMode = 'piano') => {
      setPedals((prev) => updatePedalConfig(prev, id, partial, mode));
    },
    []
  );

  const replacePedals = useCallback((nextPedals: PedalConfig[]) => {
    const normalized = normalizePedalList(nextPedals);
    setPedals(normalized);
    setPedalValues({ 1: 0, 2: 0, 3: 0 });
    setRawPedalReadings({});
  }, []);

  const setPedalCount = useCallback(
    (count: PedalId, mode: PedalSourceMode = 'piano') => {
      if (pedalsRef.current.length === count) return;
      cancelPedalDetection();
      setLearningPedalId((curr) => (curr !== null && curr > count ? null : curr));
      const next = resizePedalList(pedalsRef.current, count, mode);
      pedalsRef.current = next;
      setPedals(next);
      setPedalValues({ 1: 0, 2: 0, 3: 0 });
      setRawPedalReadings({});
      onNotify?.(`Pedal setup: ${count} ${count === 1 ? 'Pedal' : 'Pedals'}`);
    },
    [cancelPedalDetection, onNotify]
  );

  const syncPedalsForSourceMode = useCallback((nextMode: PedalSourceMode) => {
    const next = preparePedalsForSourceMode(pedalsRef.current, nextMode);
    if (next !== pedalsRef.current) {
      pedalsRef.current = next;
      setPedals(next);
    }
    setPedalValues({ 1: 0, 2: 0, 3: 0 });
    setRawPedalReadings({});
  }, []);

  /**
   * Always-on passive auto-expansion during live playing:
   * Automatically adds pedal slots (up to 3) when an unmapped standard piano pedal CC (64/66/67)
   * arrives from an allowed input source.
   */
  const autoDetectIncomingCc = useCallback(
    (
      cc: number,
      rawValue: number,
      incomingSource: PedalInputSource,
      mode: PedalSourceMode
    ): PedalConfig | null => {
      if (!isIncomingSourceAllowed(incomingSource, mode)) return null;

      const current = pedalsRef.current;
      const existingMatch = current.find((p) =>
        doesPedalMatchIncoming(p, incomingSource, cc, mode)
      );
      if (existingMatch) return null;

      const standard = STANDARD_PEDAL_CCS[cc];
      if (standard && current.length < 3 && rawValue > 10) {
        const nextId = (current.length + 1) as PedalId;
        const usedFns = new Set(current.map((p) => p.fn));
        const nextFn = suggestFunctionForCc(cc, usedFns);
        const continuous = nextFn === 'sustain';
        const newPedal: PedalConfig = {
          id: nextId,
          label: `Pedal ${nextId}`,
          hardwareTag: continuous ? 'Continuous' : 'Switch',
          fn: nextFn,
          cc,
          invert: false,
          continuous,
          source: incomingSource,
          autoDetected: true,
        };
        const updated = [...current, newPedal];
        pedalsRef.current = updated;
        setPedals(updated);
        const sourceLabel = incomingSource === 'external' ? 'Adapter' : 'Piano';
        onNotify?.(`Detected ${sourceLabel} pedal: ${PEDAL_FUNCTION_LABELS[nextFn]} (CC ${cc})`);
        return newPedal;
      }

      return null;
    },
    [onNotify]
  );

  // Guided Auto-Detect wizard
  const startPedalDetection = useCallback(() => {
    setLearningPedalId(null);
    setDetectedCandidates([]);
    detectedCandidatesRef.current = [];
    setIsDetectingPedals(true);
    isDetectingRef.current = true;
  }, []);

  const recordDetectionCc = useCallback(
    (cc: number, value: number, source: PedalInputSource) => {
      if (cc >= 120 || IGNORED_UTILITY_CCS.has(cc)) return;

      setDetectedCandidates((prev) => {
        const idx = prev.findIndex((c) => c.cc === cc && c.source === source);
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

        if (prev.length >= 3) return prev;

        const usedFns = new Set(prev.map((c) => c.suggestedFn));
        const suggestedFn = suggestFunctionForCc(cc, usedFns);
        const candidate: PedalDetectionCandidate = {
          cc,
          source,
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
    },
    []
  );

  const applyDetectedPedals = useCallback(() => {
    const candidates = detectedCandidatesRef.current;
    if (candidates.length === 0) {
      cancelPedalDetection();
      return;
    }

    const fnRank: Record<PedalFunction, number> = {
      sustain: 0,
      sostenuto: 1,
      soft: 2,
      off: 3,
    };
    const sorted = candidates.toSorted((a, b) => fnRank[a.suggestedFn] - fnRank[b.suggestedFn]);

    const nextPedals: PedalConfig[] = sorted.map((c, index) => {
      const id = (index + 1) as PedalId;
      const isContinuous = c.suggestedFn === 'sustain';
      return {
        id,
        label: `Pedal ${id}`,
        hardwareTag: isContinuous ? 'Continuous' : 'Switch',
        fn: c.suggestedFn,
        cc: c.cc,
        invert: c.invert,
        continuous: isContinuous,
        source: c.source,
        autoDetected: true,
      };
    });

    setPedals(nextPedals);
    setPedalValues({ 1: 0, 2: 0, 3: 0 });
    setRawPedalReadings({});
    setIsDetectingPedals(false);
    isDetectingRef.current = false;
    setDetectedCandidates([]);
    detectedCandidatesRef.current = [];

    onNotify?.(
      `Applied ${nextPedals.length} detected pedal${nextPedals.length > 1 ? 's' : ''}`
    );
  }, [cancelPedalDetection, onNotify]);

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
    setRawPedalReadings({});
  }, []);

  const resetPedalsToDefault = useCallback(() => {
    setPedals(DEFAULT_PEDALS);
    setPedalValues({ 1: 0, 2: 0, 3: 0 });
    setRawPedalReadings({});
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
    rawPedalReadings,
    setRawPedalReadings,
    learningPedalId,
    learningRef,
    setLearningPedalId,
    isDetectingPedals,
    isDetectingRef,
    detectedCandidates,
    sustainCcValue,
    updatePedal,
    replacePedals,
    setPedalCount,
    syncPedalsForSourceMode,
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
