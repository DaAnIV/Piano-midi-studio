import { VolumeX } from 'lucide-react';
import type { StudioView } from '../types/midi';

const GITHUB_REPO_URL = 'https://github.com/DaAnIV/Piano-midi-studio';

function GitHubIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
      className={className}
    >
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8" />
    </svg>
  );
}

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
      <div className="mx-auto flex h-14 max-w-[1220px] items-center justify-between gap-2 px-3 sm:gap-6 sm:px-6">
        <button
          type="button"
          onClick={() => onNavigate('play')}
          aria-label="Concert MIDI Studio"
          className="min-w-0 truncate whitespace-nowrap text-sm font-bold tracking-tight text-slate-900 transition-colors hover:text-sky-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 sm:text-base dark:text-slate-100 dark:hover:text-white"
        >
          <span className="sm:hidden">Studio</span>
          <span className="hidden sm:inline">Concert MIDI Studio</span>
        </button>

        <nav aria-label="Primary navigation" className="flex shrink-0 items-center gap-3 text-sm font-medium sm:gap-6">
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

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <a
            href={GITHUB_REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="GitHub repository (opens in a new tab)"
            title="View source on GitHub"
            className="inline-flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs font-semibold text-slate-700 transition-colors hover:border-sky-400 hover:text-sky-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 md:px-3 dark:border-[#2a3347] dark:bg-[#0d1017] dark:text-slate-200 dark:hover:border-sky-500/60 dark:hover:text-sky-200"
          >
            <GitHubIcon className="h-4 w-4 shrink-0" />
            <span className="hidden md:inline">GitHub</span>
          </a>

          <button
            type="button"
            onClick={onPanic}
            className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-700 transition-colors hover:bg-rose-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 sm:gap-2 sm:px-3.5 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-200 dark:hover:bg-rose-500/20"
            title="Silence all ringing notes and reset sustain, sostenuto, and soft pedals"
          >
            <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">All Notes Off</span>
            <span className="sm:hidden">Panic</span>
          </button>
        </div>
      </div>
    </header>
  );
}
