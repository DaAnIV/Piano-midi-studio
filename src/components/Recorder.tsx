import { useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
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
  recState: 'idle' | 'armed' | 'recording';
  isPlaying: boolean;
  waitForNote: boolean;
  transportMs: number;
  playbackDurationMs: number;
  recordedEventCount: number;
  onStartRecord: () => void;
  onStopRecord: () => void;
  onPlayTake: (take: RecordingTake, offsetMs?: number) => void;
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
  recState,
  isPlaying,
  waitForNote,
  transportMs,
  playbackDurationMs,
  recordedEventCount,
  onStartRecord,
  onStopRecord,
  onPlayTake,
  onStopPlayback,
  onPlayDemo,
  onSelectTake,
  onDeleteTake,
  onRenameTake,
  onDownloadMidi,
  onToggleWaitForNote,
}: RecorderProps) {
  const [takesOpen, setTakesOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');

  const selectedTake =
    takes.find((t) => t.id === selectedTakeId) ?? takes[0] ?? null;

  const progressPct =
    isPlaying && playbackDurationMs > 0
      ? Math.min(100, (transportMs / playbackDurationMs) * 100)
      : 0;

  const handlePlayButton = () => {
    if (isPlaying) {
      onStopPlayback();
      return;
    }
    if (selectedTake) {
      onPlayTake(selectedTake, 0);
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
      className="flex flex-col justify-between rounded-xl border border-[#232b3d] bg-[#11151e] p-4 sm:p-5"
    >
      <div>
        <div className="mb-3.5 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-200">Quick Record</h2>
          <button
            type="button"
            onClick={onPlayDemo}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-400 transition-colors hover:text-sky-300"
          >
            <Music className="h-3.5 w-3.5" aria-hidden="true" />
            Demo Etude
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          <button
            type="button"
            onClick={recState === 'idle' ? onStartRecord : onStopRecord}
            className={`flex min-h-[48px] items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors ${
              recState === 'recording'
                ? 'border-rose-400 bg-rose-600 text-white'
                : recState === 'armed'
                  ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                  : 'border-rose-500/35 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20'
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
            className={`flex min-h-[48px] items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors ${
              isPlaying
                ? 'border-emerald-400 bg-emerald-500 text-slate-950'
                : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20'
            }`}
          >
            <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            {isPlaying ? 'Playing' : selectedTake ? 'Play' : 'Demo'}
          </button>

          <button
            type="button"
            onClick={handleStopButton}
            disabled={recState === 'idle' && !isPlaying}
            className="flex min-h-[48px] items-center justify-center gap-1.5 rounded-lg border border-[#2a3347] bg-[#181e2b] px-2.5 py-2 text-xs font-semibold text-slate-200 transition-colors hover:bg-[#222a3c] disabled:cursor-not-allowed disabled:opacity-40"
          >
            <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            Stop
          </button>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-baseline gap-2 font-mono tabular-nums">
            <span className="text-lg font-semibold text-slate-100">
              {formatTimeMs(transportMs)}
            </span>
            {isPlaying && playbackDurationMs > 0 && (
              <span className="text-xs text-slate-400">/ {formatTimeMs(playbackDurationMs)}</span>
            )}
            {recState === 'recording' && (
              <span className="text-xs text-rose-300">{recordedEventCount} ev</span>
            )}
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={waitForNote}
            onClick={onToggleWaitForNote}
            className={`min-h-[30px] whitespace-nowrap rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
              waitForNote
                ? 'border-sky-500/50 bg-sky-500/15 text-sky-200'
                : 'border-[#2a3347] bg-[#0d1017] text-slate-400 hover:text-slate-200'
            }`}
          >
            Wait for Note: {waitForNote ? 'On' : 'Off'}
          </button>
        </div>

        <div
          role="progressbar"
          aria-valuenow={Math.round(progressPct)}
          aria-valuemin={0}
          aria-valuemax={100}
          className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[#07090e]"
        >
          <div
            style={{ width: `${progressPct}%` }}
            className="h-full bg-gradient-to-r from-emerald-400 to-sky-400 transition-[width] duration-75"
          />
        </div>
      </div>

      {/* Inline Collapsible Saved Takes Drawer */}
      <div className="mt-3.5 border-t border-[#1f2636] pt-3">
        <button
          type="button"
          onClick={() => setTakesOpen((v) => !v)}
          aria-expanded={takesOpen}
          className="flex w-full items-center justify-between text-xs font-semibold text-slate-300 hover:text-white"
        >
          <span className="inline-flex items-center gap-1.5">
            {takesOpen ? (
              <ChevronUp className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
            )}
            Saved Takes ({takes.length})
          </span>
          <span className="font-mono text-[11px] font-normal text-slate-500">
            {selectedTake ? selectedTake.name : 'Saved locally · .mid export'}
          </span>
        </button>

        {takesOpen && (
          <div className="mt-2.5">
            {takes.length === 0 ? (
              <p className="rounded-lg border border-dashed border-[#232b3d] bg-[#0d1017] px-3 py-3 text-center text-xs text-slate-400">
                No takes saved yet. Press Record to capture notes and continuous pedal curves.
              </p>
            ) : (
              <div className="studio-scroll flex max-h-[190px] flex-col gap-1.5 overflow-y-auto pr-0.5">
                {takes.map((take) => {
                  const isSelected = take.id === selectedTake?.id;
                  const isEditing = editingId === take.id;

                  return (
                    <div
                      key={take.id}
                      className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 transition-colors ${
                        isSelected
                          ? 'border-sky-500/50 bg-sky-500/10'
                          : 'border-[#232b3d] bg-[#0d1017] hover:border-slate-600'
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
                              value={draftName}
                              autoFocus
                              onChange={(e) => setDraftName(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') commitRename(take.id);
                                if (e.key === 'Escape') setEditingId(null);
                              }}
                              className="w-full rounded border border-sky-500 bg-[#11151e] px-2 py-0.5 text-xs text-slate-100 focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => commitRename(take.id)}
                              aria-label="Save take name"
                              className="rounded bg-sky-500 p-1 text-slate-950"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <>
                            <div className="truncate text-xs font-semibold text-slate-100">
                              {take.name}
                            </div>
                            <div className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-400">
                              {formatTimeMs(take.durationMs)} · {take.events.length} events
                            </div>
                          </>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onPlayTake(take, 0)}
                          aria-label={`Play ${take.name}`}
                          className="rounded-md p-1.5 text-emerald-300 transition-colors hover:bg-emerald-500/15"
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
                          className="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-700/50 hover:text-slate-100"
                          title="Rename take"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDownloadMidi(take)}
                          aria-label={`Download ${take.name} as MIDI`}
                          className="rounded-md p-1.5 text-sky-300 transition-colors hover:bg-sky-500/15"
                          title="Export Standard MIDI (.mid)"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteTake(take.id)}
                          aria-label={`Delete ${take.name}`}
                          className="rounded-md p-1.5 text-rose-400 transition-colors hover:bg-rose-500/15"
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
        )}
      </div>
    </section>
  );
}
