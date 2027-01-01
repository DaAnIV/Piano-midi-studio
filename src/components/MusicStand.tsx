import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { keepScreenAwake, platformCapabilities } from '../platform/capacitorEnvironment';
import { startMetronome } from '../utils/metronome';
import { isStandPedalMatch, STAND_MIDI_CONTROL, type StandMidiControl, type StandPedalBinding, type TurnDirection } from '../utils/standPageTurns';

const control = 'min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm font-semibold disabled:opacity-50 dark:border-slate-600 dark:bg-[#11151e]';
const bindingsKey = 'concert_midi_studio_stand_turns_v1';

type AssignedPedal = StandPedalBinding & { direction: TurnDirection };

function loadBindings(): AssignedPedal[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(bindingsKey) ?? '[]');
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

export interface MusicStandProps {
  title: string;
  position: string;
  referencePage?: number;
  zoom: number;
  onZoom: (value: number) => void;
  canTurn: { previous: boolean; next: boolean };
  hasTurns: boolean;
  hasMidiInput: boolean;
  onTurn: (direction: TurnDirection) => void;
  onExit: () => void;
  drawMode?: boolean;
  onToggleInk?: () => void;
  drawing?: RefObject<boolean>;
  follow?: { enabled: boolean; available: boolean; onToggle: (value: boolean) => void; status: string };
  secondaryActions?: ReactNode;
  metronome?: { bpm: number; meter: number; enableAudio: () => void; click: Parameters<typeof startMetronome>[2] };
  children: ReactNode;
}

export function MusicStand({
  title, position, referencePage, zoom, onZoom, canTurn, hasTurns, hasMidiInput, onTurn, onExit,
  drawMode, onToggleInk, drawing, follow, secondaryActions, metronome, children,
}: MusicStandProps) {
  const root = useRef<HTMLElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const fullscreenTrigger = useRef<HTMLButtonElement>(null);
  const exit = useRef<HTMLButtonElement>(null);
  const pointers = useRef(new Set<number>());
  const swipe = useRef<{ id: number; x: number; y: number } | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [chrome, setChrome] = useState(true);
  const [pinned, setPinned] = useState(false);
  const [keepAwake, setKeepAwake] = useState(false);
  const [wakeStatus, setWakeStatus] = useState('');
  const [clicking, setClicking] = useState(false);
  const [activity, setActivity] = useState(0);
  const [bindings, setBindings] = useState(loadBindings);
  const [learning, setLearning] = useState<TurnDirection | null>(null);
  const [pedalStatus, setPedalStatus] = useState('');
  const baseline = useRef<StandMidiControl | null>(null);
  const pedalLatches = useRef(new Set<string>());
  const headingId = useId();
  const nativeExpanded = useRef(false);

  function reveal() {
    setChrome(true);
    setActivity(activity => activity + 1);
  }

  function exitExpansion() {
    setExpanded(false);
    if (document.fullscreenElement === root.current) void document.exitFullscreen?.().catch(() => {});
    requestAnimationFrame(() => fullscreenTrigger.current?.focus());
  }

  function toggleExpansion() {
    if (expanded) return exitExpansion();
    const element = root.current;
    if (!element) return;
    setExpanded(true);
    void element.requestFullscreen?.().then(() => {
      nativeExpanded.current = true;
    }).catch(() => {});
    requestAnimationFrame(() => fullscreenTrigger.current?.focus());
  }

  useEffect(() => {
    exit.current?.focus();
    const syncFullscreen = () => {
      if (nativeExpanded.current && !document.fullscreenElement) {
        nativeExpanded.current = false;
        setExpanded(false);
        fullscreenTrigger.current?.focus();
      }
    };
    document.addEventListener('fullscreenchange', syncFullscreen);
    return () => document.removeEventListener('fullscreenchange', syncFullscreen);
  }, []);

  useEffect(() => {
    if (referencePage !== undefined) sheet.current?.scrollTo({ top: 0, left: 0 });
  }, [referencePage]);

  useEffect(() => {
    if (!expanded) return;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = overflow; };
  }, [expanded]);

  useEffect(() => {
    if (pinned || !chrome) return;
    const timer = window.setTimeout(() => {
      if (!root.current?.contains(document.activeElement) || sheet.current === document.activeElement) setChrome(false);
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [activity, chrome, pinned]);

  useEffect(() => {
    function key(event: KeyboardEvent) {
      const target = event.target;
      if (drawing?.current || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
          (target instanceof Element && target.closest('input, select, textarea, [contenteditable=true], dialog'))) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        if (expanded) exitExpansion();
        else onExit();
        return;
      }
      if (event.key === 'Tab' && !chrome) {
        event.preventDefault();
        reveal();
        requestAnimationFrame(() => exit.current?.focus());
        return;
      }
      if (!hasTurns || event.repeat) return;
      const direction = ['ArrowLeft', 'PageUp'].includes(event.key) ? -1
        : ['ArrowRight', 'PageDown'].includes(event.key) ? 1 : null;
      if (direction) {
        event.preventDefault();
        onTurn(direction);
      }
    }
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [chrome, drawing, expanded, hasTurns, onExit, onTurn]);

  useEffect(() => {
    if (!keepAwake) return;
    let lock: Awaited<ReturnType<typeof keepScreenAwake>> = null;
    let version = 0;
    async function sync() {
      const id = ++version;
      if (document.hidden) {
        void lock?.release().catch(() => {});
        lock = null;
        return;
      }
      if (lock && !lock.released) return;
      try {
        const acquired = await keepScreenAwake();
        if (id !== version) {
          void acquired?.release().catch(() => {});
          return;
        }
        lock = acquired;
        setWakeStatus(acquired ? 'Screen wake lock active' : 'Keep awake is unavailable on this device');
      } catch {
        if (id === version) setWakeStatus('Could not keep the screen awake');
      }
    }
    document.addEventListener('visibilitychange', sync);
    void sync();
    return () => {
      version++;
      document.removeEventListener('visibilitychange', sync);
      void lock?.release().catch(() => {});
    };
  }, [keepAwake]);

  const click = metronome?.click;
  const bpm = metronome?.bpm;
  const meter = metronome?.meter;
  useEffect(() => {
    if (!clicking || !click || !bpm || !meter) return;
    const pulse = startMetronome(bpm, meter, click);
    return pulse.stop;
  }, [bpm, click, clicking, meter]);

  function saveBindings(next: AssignedPedal[]) {
    setBindings(next);
    try {
      localStorage.setItem(bindingsKey, JSON.stringify(next));
    } catch {
      setPedalStatus('Could not save this assignment for later');
    }
  }

  useEffect(() => {
    if (!hasTurns) return;
    function handleMidi(event: Event) {
      const reading = (event as CustomEvent<StandMidiControl>).detail;
      if (learning) {
        if (reading.value > 31 && reading.value < 96) return;
        const first = baseline.current;
        if (!first || first.portId !== reading.portId || first.cc !== reading.cc || first.channel !== reading.channel) {
          baseline.current = reading;
          setPedalStatus('Move the same pedal to the opposite position');
          return;
        }
        if (Math.abs(first.value - reading.value) < 64) return;
        event.preventDefault();
        const binding: AssignedPedal = {
          portId: reading.portId, cc: reading.cc, channel: reading.channel,
          inverted: first.value > reading.value, direction: learning,
        };
        const next = bindings.filter(existing => !isStandPedalMatch(existing, reading) &&
          !(existing.portId === reading.portId && existing.direction === learning));
        next.push(binding);
        pedalLatches.current.add(`${reading.portId}:${reading.channel}:${reading.cc}`);
        setLearning(null);
        setPedalStatus('Page turn pedal assigned. Release it before the first turn.');
        saveBindings(next);
        return;
      }
      const binding = bindings.find(assignment => isStandPedalMatch(assignment, reading));
      if (!binding) return;
      event.preventDefault();
      const key = `${reading.portId}:${reading.channel}:${reading.cc}`;
      const value = binding.inverted ? 127 - reading.value : reading.value;
      if (value <= 32) pedalLatches.current.delete(key);
      if (value >= 96 && !pedalLatches.current.has(key)) {
        pedalLatches.current.add(key);
        onTurn(binding.direction);
      }
    }
    const clearLatches = () => { pedalLatches.current.clear(); baseline.current = null; };
    document.addEventListener(STAND_MIDI_CONTROL, handleMidi);
    document.addEventListener('studio-midi-disconnected', clearLatches);
    return () => {
      document.removeEventListener(STAND_MIDI_CONTROL, handleMidi);
      document.removeEventListener('studio-midi-disconnected', clearLatches);
    };
  }, [bindings, hasTurns, learning, onTurn]);

  const bars = 'absolute inset-x-0 z-20 flex flex-wrap items-center gap-2 border-slate-200 bg-white/95 px-3 py-2 dark:border-[#1f2636] dark:bg-[#11151e]/95';
  return (
    <section
      ref={root}
      aria-labelledby={headingId}
      className={`isolate flex min-w-0 flex-col overflow-hidden bg-white dark:bg-[#0b0e15] ${expanded
        ? 'fixed inset-0 z-50'
        : 'relative h-[min(78dvh,780px)] rounded-xl border border-slate-200 dark:border-[#232b3d]'}`}
      onFocusCapture={reveal}
    >
      <header aria-hidden={!chrome} inert={!chrome} className={`${bars} top-0 border-b ${chrome ? '' : 'invisible'}`}>
        <button ref={exit} type="button" className={control} onClick={onExit}>Back to Library</button>
        <h2 id={headingId} className="min-w-0 flex-1 wrap-anywhere text-sm font-semibold">{title}</h2>
        <button ref={fullscreenTrigger} className={control} type="button" onClick={toggleExpansion}>{expanded ? 'Exit Full Screen' : 'Full Screen'}</button>
      </header>
      <div
        ref={sheet}
        aria-label="Music Stand reading surface"
        tabIndex={0}
        className="studio-scroll min-h-0 min-w-0 flex-1 overflow-auto px-2 py-16 [touch-action:pan-y_pinch-zoom] sm:px-4"
        onBlur={reveal}
        onPointerDown={(event) => {
          if (drawing?.current || event.pointerType !== 'touch') return;
          pointers.current.add(event.pointerId);
          swipe.current = pointers.current.size === 1
            ? { id: event.pointerId, x: event.clientX, y: event.clientY } : null;
        }}
        onPointerUp={(event) => {
          pointers.current.delete(event.pointerId);
          const start = swipe.current;
          swipe.current = null;
          if (drawing?.current || !start || start.id !== event.pointerId) return;
          const x = event.clientX - start.x;
          const y = event.clientY - start.y;
          if (Math.abs(x) >= 45 && Math.abs(x) > Math.abs(y) * 1.5 &&
              (window.visualViewport?.scale ?? 1) <= 1.01) onTurn(x < 0 ? 1 : -1);
        }}
        onPointerCancel={(event) => {
          pointers.current.delete(event.pointerId);
          swipe.current = null;
        }}
        onClick={(event) => {
          if ((event.target as Element).closest('button, input, select, a')) return;
          sheet.current?.focus({ preventScroll: true });
          reveal();
        }}
      >
        {children}
      </div>
      <footer aria-hidden={!chrome} inert={!chrome} className={`${bars} bottom-0 border-t ${chrome ? '' : 'invisible'}`}>
        {hasTurns && (
          <div className="flex items-center gap-2">
            <button className={control} type="button" disabled={!canTurn.previous} onClick={() => onTurn(-1)}>Previous</button>
            <span role="status" className="text-sm tabular-nums">{position}</span>
            <button className={control} type="button" disabled={!canTurn.next} onClick={() => onTurn(1)}>Next</button>
          </div>
        )}
        <label className="flex min-h-11 items-center gap-2 text-sm">
          Zoom
          <input aria-label="Stand zoom" className="w-20" type="range" min={55} max={160} step={5} value={Math.round(zoom * 100)} onChange={(event) => onZoom(Number(event.target.value) / 100)} />
        </label>
        {follow?.available && (
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={follow.enabled} onChange={(event) => follow.onToggle(event.target.checked)} />
            Auto Follow
          </label>
        )}
        {follow?.enabled && follow.status && <span role="status" className="text-xs">{follow.status}</span>}
        {onToggleInk && (
          <button type="button" className={control} aria-pressed={drawMode} onClick={onToggleInk}>
            {drawMode ? 'Done editing' : 'Edit annotations'}
          </button>
        )}
        <details className="relative">
          <summary className={`${control} cursor-pointer py-2.5`}>Stand options</summary>
          <div className="absolute right-0 bottom-full z-30 grid max-h-[42dvh] w-60 gap-2 overflow-auto rounded-lg border border-slate-300 bg-white p-3 text-sm shadow-md dark:border-slate-600 dark:bg-[#11151e]">
            <label className="flex min-h-11 items-center gap-2">
              <input type="checkbox" checked={pinned} onChange={(event) => setPinned(event.target.checked)} />
              Pin controls
            </label>
            <label className="flex min-h-11 items-center gap-2">
              <input type="checkbox" checked={keepAwake} onChange={(event) => {
                setKeepAwake(event.target.checked);
                setWakeStatus('');
              }} />
              Keep screen awake
            </label>
            <p role="status">{wakeStatus || (!platformCapabilities.screenWake() ? 'Keep awake is unavailable on this device' : '')}</p>
            {metronome && (
              <button type="button" className={control} onClick={() => {
                if (!clicking) metronome.enableAudio();
                setClicking(value => !value);
              }}>
                {clicking ? 'Stop metronome' : `Start metronome · ${metronome.bpm} BPM`}
              </button>
            )}
            {hasTurns && hasMidiInput && (
              <>
                {([-1, 1] as const).map((direction) => (
                  <div key={direction} className="flex flex-wrap gap-1">
                    <button type="button" className={control} onClick={() => {
                      baseline.current = null;
                      setLearning(direction);
                      setPedalStatus('Release the pedal, then press it');
                    }}>
                      {direction < 0 ? 'Assign previous pedal' : 'Assign next pedal'}
                    </button>
                    {bindings.some(binding => binding.direction === direction) && <button type="button" className={control} onClick={() => {
                      pedalLatches.current.clear();
                      saveBindings(bindings.filter(binding => binding.direction !== direction));
                    }}>Clear {direction < 0 ? 'previous' : 'next'} assignments</button>}
                  </div>
                ))}
                <p role="status">{pedalStatus}</p>
              </>
            )}
            {follow && !follow.available && <p>{follow.status}</p>}
            {secondaryActions}
          </div>
        </details>
      </footer>
    </section>
  );
}
