import { useState } from 'react';
import {
  Check,
  ChevronDown,
  Circle,
  Download,
  Music,
  Pencil,
  Play,
  Square,
  Trash2,
} from 'lucide-react';
import type { RecordingTake } from '../types/midi';
import { formatTimeMs } from '../utils/midiProtocol';

interface RecorderProps {
  takes: RecordingTake[];
  selectedTakeId: string | null;
  activePlaybackTake: RecordingTake | null;
  recState: 'idle' | 'armed' | 'recording';
  isPlaying: boolean;
  waitForNote: boolean;
  transportMs: number;
  playbackDurationMs: number;
  recordedEventCount: number;
  onStartRecord: () => void;
  onStopRecord: () => void;
  onPlayTake: (take: RecordingTake, offsetMs?: number) => void;
  onSeekTake: (targetMs: number, fallbackTake?: RecordingTake | null) => void;
  onStopPlayback: () => void;
  onPlayDemo: () => void;
  onSelectTake: (id: string) => void;
  onDeleteTake: (id: string) => void;
  onRenameTake: (id: string, name: string) => void;
  onDownloadMidi: (take: RecordingTake) => void;
  onToggleWaitForNote: () => void;
}

export function Recorder({
  takes,
  selectedTakeId,
  activePlaybackTake,
  recState,
  isPlaying,
  waitForNote,
  transportMs,
  playbackDurationMs,
  recordedEventCount,
  onStartRecord,
  onStopRecord,
  onPlayTake,
  onSeekTake,
  onStopPlayback,
  onPlayDemo,
  onSelectTake,
  onDeleteTake,
  onRenameTake,
  onDownloadMidi,
  onToggleWaitForNote,
}: RecorderProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');

  const selectedTake =
    takes.find((t) => t.id === selectedTakeId) ?? takes[0] ?? null;

  const scrubTargetTake = activePlaybackTake ?? selectedTake;
  const scrubDurationMs = isPlaying
    ? playbackDurationMs
    : scrubTargetTake?.durationMs ?? 0;
  const canSeek = recState === 'idle' && Boolean(scrubTargetTake) && scrubDurationMs > 0;
  const clampedTransportMs =
    scrubDurationMs > 0 ? Math.min(scrubDurationMs, transportMs) : transportMs;

  const handlePlayButton = () => {
    if (isPlaying) {
      onStopPlayback();
      return;
    }
    if (selectedTake) {
      const startAt =
        clampedTransportMs > 0 && clampedTransportMs < selectedTake.durationMs - 250
          ? clampedTransportMs
          : 0;
      onPlayTake(selectedTake, startAt);
    } else {
      onPlayDemo();
    }
  };

  const handleStopButton = () => {
    if (recState !== 'idle') onStopRecord();
    if (isPlaying) onStopPlayback();
  };

  const commitRename = (id: string) => {
    onRenameTake(id, draftName);
    setEditingId(null);
  };

  return (
    <section
      id="recorder"
      aria-label="Quick MIDI recorder and saved takes"
      className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5 dark:border-[#232b3d] dark:bg-[#11151e] dark:shadow-none"
    >
      <div>
        <div className="mb-3.5 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Quick Record</h2>
          <button
            type="button"
            onClick={onPlayDemo}
            className="inline-flex min-h-[36px] items-center gap-1.5 text-xs font-semibold text-sky-700 transition-colors hover:text-sky-800 dark:text-sky-400 dark:hover:text-sky-300"
          >
            <Music className="h-3.5 w-3.5" aria-hidden="true" />
            Demo Etude
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          <button
            type="button"
            onClick={recState === 'idle' ? onStartRecord : onStopRecord}
            className={`flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-semibold transition-colors ${
              recState === 'recording'
                ? 'border-rose-600 bg-rose-600 text-white dark:border-rose-400'
                : recState === 'armed'
                  ? 'border-amber-400 bg-amber-50 text-amber-800 dark:bg-amber-500/20 dark:text-amber-200'
                  : 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 dark:border-rose-500/35 dark:bg-rose-500/10 dark:text-rose-200 dark:hover:bg-rose-500/20'
            }`}
          >
            <Circle
              className={`h-3.5 w-3.5 ${recState === 'recording' ? 'fill-white' : 'fill-current'}`}
              aria-hidden="true"
            />
            {recState === 'recording'
              ? 'Stop Rec'
              : recState === 'armed'
                ? 'Armed'
                : 'Record'}
          </button>

          <button
            type="button"
            onClick={handlePlayButton}
            className={`flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-semibold transition-colors ${
              isPlaying
                ? 'border-emerald-600 bg-emerald-600 text-white dark:border-emerald-400 dark:bg-emerald-500 dark:text-slate-950'
                : 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-500/35 dark:bg-emerald-500/10 dark:text-emerald-200 dark:hover:bg-emerald-500/20'
            }`}
          >
            <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            {isPlaying ? 'Playing' : selectedTake ? 'Play' : 'Demo'}
          </button>

          <button
            type="button"
            onClick={handleStopButton}
            disabled={recState === 'idle' && !isPlaying}
            className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-slate-100 px-2.5 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-200 disabled:cursor-not-allowed disabled:opacity-40 dark:border-[#2a3347] dark:bg-[#181e2b] dark:text-slate-200 dark:hover:bg-[#222a3c]"
          >
            <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            Stop
          </button>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-baseline gap-2 font-mono tabular-nums">
            <span className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              {formatTimeMs(clampedTransportMs)}
            </span>
            {scrubDurationMs > 0 && recState === 'idle' && (
              <span className="text-xs text-slate-500 dark:text-slate-400">
                / {formatTimeMs(scrubDurationMs)}
              </span>
            )}
            {recState === 'recording' && (
              <span className="text-xs text-rose-600 dark:text-rose-300">
                {recordedEventCount} ev
              </span>
            )}
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={waitForNote}
            onClick={onToggleWaitForNote}
            className={`min-h-[36px] whitespace-nowrap rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 ${
              waitForNote
                ? 'border-sky-300 bg-sky-50 text-sky-800 dark:border-sky-500/50 dark:bg-sky-500/15 dark:text-sky-200'
                : 'border-slate-200 bg-slate-50 text-slate-600 hover:text-slate-900 dark:border-[#2a3347] dark:bg-[#0d1017] dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            Wait for Note: {waitForNote ? 'On' : 'Off'}
          </button>
        </div>

        {/* Interactive Seekable Scrubber */}
        <div className="mt-2.5">
          <label htmlFor="recorder-scrubber" className="sr-only">
            Seek playback position
          </label>
          <input
            id="recorder-scrubber"
            type="range"
            min={0}
            max={Math.max(1, scrubDurationMs)}
            step={50}
            disabled={!canSeek}
            value={canSeek ? Math.round(clampedTransportMs) : 0}
            onChange={(e) => {
              const targetMs = parseInt(e.target.value, 10) || 0;
              onSeekTake(targetMs, scrubTargetTake);
            }}
            className="studio-slider disabled:cursor-default disabled:opacity-45"
          />
          {scrubTargetTake && (
            <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
              <span className="truncate">
                {isPlaying ? 'Playing: ' : 'Loaded: '}
                <strong className="font-medium text-slate-700 dark:text-slate-300">
                  {scrubTargetTake.name}
                </strong>
              </span>
              {canSeek && <span className="shrink-0 font-mono">Drag to seek</span>}
            </div>
          )}
        </div>
      </div>

      {/* Inline Collapsible Saved Takes Drawer (native details keeps take names searchable) */}
      <details className="group mt-3.5 border-t border-slate-200 pt-3 dark:border-[#1f2636]">
        <summary className="flex min-h-[38px] cursor-pointer list-none items-center justify-between text-xs font-semibold text-slate-700 hover:text-slate-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 dark:text-slate-300 dark:hover:text-white [&::-webkit-details-marker]:hidden">
          <span className="inline-flex items-center gap-1.5">
            <ChevronDown
              className="h-4 w-4 text-slate-500 transition-transform group-open:rotate-180 dark:text-slate-400"
              aria-hidden="true"
            />
            Saved Takes ({takes.length})
          </span>
          <span className="font-mono text-[11px] font-normal text-slate-500">
            Local · .mid export
          </span>
        </summary>

        <div className="mt-2.5">
          {takes.length === 0 ? (
            <p className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-3 py-3 text-center text-xs text-slate-500 dark:border-[#232b3d] dark:bg-[#0d1017] dark:text-slate-400">
              No takes saved yet. Press Record to capture notes and continuous pedal curves.
            </p>
          ) : (
            <div className="studio-scroll flex max-h-[210px] flex-col gap-1.5 overflow-y-auto pr-0.5">
              {takes.map((take) => {
                const isSelected = take.id === selectedTake?.id;
                const isEditing = editingId === take.id;

                return (
                  <div
                    key={take.id}
                    className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 transition-colors ${
                      isSelected
                        ? 'border-sky-300 bg-sky-50/70 dark:border-sky-500/50 dark:bg-sky-500/10'
                        : 'border-slate-200 bg-slate-50/80 hover:border-slate-300 dark:border-[#232b3d] dark:bg-[#0d1017] dark:hover:border-slate-600'
                    }`}
                  >
                    <div
                      onClick={() => onSelectTake(take.id)}
                      className="min-w-0 flex-1 cursor-pointer"
                    >
                      {isEditing ? (
                        <div
                          className="flex items-center gap-1.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="text"
                            aria-label={`Rename ${take.name}`}
                            value={draftName}
                            autoFocus
                            onChange={(e) => setDraftName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) {
                                  return;
                                }
                                commitRename(take.id);
                              } else if (e.key === 'Escape') {
                                e.preventDefault();
                                setEditingId(null);
                              }
                            }}
                            className="w-full rounded-md border border-sky-500 bg-white px-2 py-1 text-xs text-slate-900 focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-500 dark:bg-[#11151e] dark:text-slate-100"
                          />
                          <button
                            type="button"
                            onClick={() => commitRename(take.id)}
                            aria-label="Save take name"
                            className="inline-flex min-h-[34px] min-w-[34px] items-center justify-center rounded-md bg-sky-600 text-white dark:bg-sky-500 dark:text-slate-950"
                          >
                            <Check className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      ) : (
                        <>
                          <div className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {take.name}
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                            {formatTimeMs(take.durationMs)} · {take.events.length} events
                          </div>
                        </>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => onPlayTake(take, 0)}
                        aria-label={`Play ${take.name}`}
                        className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg text-emerald-700 transition-colors hover:bg-emerald-100 dark:text-emerald-300 dark:hover:bg-emerald-500/15"
                        title="Play take"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(take.id);
                          setDraftName(take.name);
                        }}
                        aria-label={`Rename ${take.name}`}
                        className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-700/50 dark:hover:text-slate-100"
                        title="Rename take"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDownloadMidi(take)}
                        aria-label={`Download ${take.name} as MIDI`}
                        className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg text-sky-700 transition-colors hover:bg-sky-100 dark:text-sky-300 dark:hover:bg-sky-500/15"
                        title="Export Standard MIDI (.mid)"
                      >
                        <Download className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteTake(take.id)}
                        aria-label={`Delete ${take.name}`}
                        className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg text-rose-600 transition-colors hover:bg-rose-100 dark:text-rose-400 dark:hover:bg-rose-500/15"
                        title="Delete take"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </details>
    </section>
  );
}
