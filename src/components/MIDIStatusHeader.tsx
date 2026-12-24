import { VolumeX } from 'lucide-react';
import type { StudioView } from '../types/midi';

interface MIDIStatusHeaderProps {
  activeView: StudioView;
  onNavigate: (view: StudioView) => void;
  onPanic: () => void;
}

export function MIDIStatusHeader({
  activeView,
  onNavigate,
  onPanic,
}: MIDIStatusHeaderProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-[#1f2636] bg-[#0a0c10]/95 backdrop-blur-sm">
      <div className="mx-auto flex h-14 max-w-[1220px] items-center justify-between gap-8 px-4 sm:px-6">
        <button
          type="button"
          onClick={() => onNavigate('play')}
          className="whitespace-nowrap shrink-0 text-base font-bold tracking-tight text-slate-100 transition-colors hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
        >
          Concert MIDI Studio
        </button>

        <nav aria-label="Primary navigation" className="flex items-center gap-6 text-sm font-medium">
          <button
            type="button"
            onClick={() => onNavigate('play')}
            aria-current={activeView === 'play' ? 'page' : undefined}
            className={`relative py-1 whitespace-nowrap shrink-0 transition-colors ${
              activeView === 'play'
                ? 'text-slate-100 after:absolute after:right-0 after:bottom-[-13px] after:left-0 after:h-[2px] after:bg-sky-400'
                : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            Play
          </button>

          <button
            type="button"
            onClick={() => onNavigate('settings')}
            aria-current={activeView === 'settings' ? 'page' : undefined}
            className={`relative py-1 whitespace-nowrap shrink-0 transition-colors ${
              activeView === 'settings'
                ? 'text-slate-100 after:absolute after:right-0 after:bottom-[-13px] after:left-0 after:h-[2px] after:bg-sky-400'
                : 'text-slate-400 hover:text-slate-100'
            }`}
          >
            Settings
          </button>
        </nav>

        <div className="flex shrink-0 items-center">
          <button
            type="button"
            onClick={onPanic}
            className="inline-flex min-h-[36px] items-center gap-2 whitespace-nowrap shrink-0 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3.5 py-1.5 text-xs font-semibold text-rose-200 transition-colors hover:bg-rose-500/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
            title="Silence all ringing notes and reset sustain, sostenuto, and soft pedals"
          >
            <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
            All Notes Off
          </button>
        </div>
      </div>
    </header>
  );
}
