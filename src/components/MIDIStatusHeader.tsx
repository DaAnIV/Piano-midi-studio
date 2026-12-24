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
    <header className="sticky top-0 z-30 border-b border-slate-200/90 bg-white/95 backdrop-blur-md dark:border-[#1f2636] dark:bg-[#0a0c10]/95">
      <div className="mx-auto flex h-14 max-w-[1220px] items-center justify-between gap-3 px-4 sm:gap-8 sm:px-6">
        <button
          type="button"
          onClick={() => onNavigate('play')}
          className="shrink-0 whitespace-nowrap text-sm font-bold tracking-tight text-slate-900 transition-colors hover:text-sky-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 sm:text-base dark:text-slate-100 dark:hover:text-white"
        >
          Concert MIDI Studio
        </button>

        <nav aria-label="Primary navigation" className="flex items-center gap-4 text-sm font-medium sm:gap-6">
          <button
            type="button"
            onClick={() => onNavigate('play')}
            aria-current={activeView === 'play' ? 'page' : undefined}
            className={`relative min-h-[40px] shrink-0 whitespace-nowrap py-1 transition-colors ${
              activeView === 'play'
                ? 'text-slate-950 after:absolute after:right-0 after:bottom-[-7px] after:left-0 after:h-[2px] after:bg-sky-600 dark:text-slate-100 dark:after:bg-sky-400'
                : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
            }`}
          >
            Play
          </button>

          <button
            type="button"
            onClick={() => onNavigate('train')}
            aria-current={activeView === 'train' ? 'page' : undefined}
            className={`relative min-h-[40px] shrink-0 whitespace-nowrap py-1 transition-colors ${
              activeView === 'train'
                ? 'text-slate-950 after:absolute after:right-0 after:bottom-[-7px] after:left-0 after:h-[2px] after:bg-sky-600 dark:text-slate-100 dark:after:bg-sky-400'
                : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
            }`}
          >
            Train
          </button>

          <button
            type="button"
            onClick={() => onNavigate('settings')}
            aria-current={activeView === 'settings' ? 'page' : undefined}
            className={`relative min-h-[40px] shrink-0 whitespace-nowrap py-1 transition-colors ${
              activeView === 'settings'
                ? 'text-slate-950 after:absolute after:right-0 after:bottom-[-7px] after:left-0 after:h-[2px] after:bg-sky-600 dark:text-slate-100 dark:after:bg-sky-400'
                : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'
            }`}
          >
            Settings
          </button>
        </nav>

        <div className="flex shrink-0 items-center">
          <button
            type="button"
            onClick={onPanic}
            className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 sm:gap-2 sm:px-3.5 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200 dark:hover:bg-rose-500/20"
            title="Silence all ringing notes and reset sustain, sostenuto, and soft pedals"
          >
            <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden xs:inline sm:inline">All Notes Off</span>
            <span className="xs:hidden sm:hidden">Panic</span>
          </button>
        </div>
      </div>
    </header>
  );
}
