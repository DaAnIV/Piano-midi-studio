import { recordingEventCount } from '../utils/recordingTracks';
import { useEffect, useRef, useState } from 'react';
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
import { validateTakeLoop, type TakeLoop } from '../utils/takeLoop';

interface RecorderProps {
  takes: RecordingTake[];
  saving: boolean;
  selectedTakeId: string | null;
  activePlaybackTake: RecordingTake | null;
  recState: 'idle' | 'armed' | 'recording';
  isPlaying: boolean;
  transportMs: number;
  playbackDurationMs: number;
  recordedEventCount: number;
  playbackRate: number;
  loop: TakeLoop | null;
  onChangePlaybackRate: (rate: number) => void;
  onChangeLoop: (take: RecordingTake, loop: TakeLoop) => void;
  onStopRecord: () => void;
  onPlayTake: (take: RecordingTake, offsetMs?: number) => void;
  onSeekTake: (targetMs: number, fallbackTake?: RecordingTake | null) => void;
  onStopPlayback: () => void;
  onPlayDemo: () => void;
  onSelectTake: (id: string) => void;
  onDeleteTake: (id: string) => void;
  onRenameTake: (id: string, name: string) => void;
  onDownloadMidi: (take: RecordingTake) => void;
  overdubTakeId: string | null;
  onStartOverdub: (take: RecordingTake, offsetMs: number) => void;
  onCancelOverdub: () => void;
  onMuteTrack: (takeId: string, part: 0 | 1, muted: boolean) => void;
  onRenderWav: (take: RecordingTake, signal: AbortSignal, progress: (value: number) => void) => Promise<Blob>;
}

export function RecordToggle({
  state, onStart, onStop,
}: {
  state: RecorderProps['recState'];
  onStart: () => void;
  onStop: () => void;
}) {
  return (
    <button
      type="button"
      onClick={state === 'idle' ? onStart : onStop}
      className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-xl border px-3 text-sm font-semibold transition-colors ${
        state === 'recording'
          ? 'border-rose-600 bg-rose-600 text-white'
          : state === 'armed'
            ? 'border-amber-400 bg-amber-50 text-amber-800 dark:bg-amber-500/20 dark:text-amber-200'
            : 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 dark:border-rose-500/35 dark:bg-rose-500/10 dark:text-rose-200'
      }`}
    >
      <Circle className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
      {state === 'recording' ? 'Stop Rec' : state === 'armed' ? 'Armed' : 'Record'}
    </button>
  );
}

export function Recorder({
  takes,
  saving,
  selectedTakeId,
  activePlaybackTake,
  recState,
  isPlaying,
  transportMs,
  playbackDurationMs,
  recordedEventCount,
  playbackRate,
  loop,
  onChangePlaybackRate,
  onChangeLoop,
  onStopRecord,
  onPlayTake,
  onSeekTake,
  onStopPlayback,
  onPlayDemo,
  onSelectTake,
  onDeleteTake,
  onRenameTake,
  onDownloadMidi,
  onRenderWav,
  overdubTakeId,
  onStartOverdub,
  onCancelOverdub,
  onMuteTrack,
}: RecorderProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');

  const selectedTake =
    takes.find((t) => t.id === selectedTakeId) ?? takes[0] ?? null;

  const exportController = useRef<AbortController | null>(null);
  const [wavStatus, setWavStatus] = useState('');
  const [wavProgress, setWavProgress] = useState<number | null>(null);

  useEffect(() => () => exportController.current?.abort(), []);

  async function exportWav(take: RecordingTake) {
    if (exportController.current) return;
    const controller = new AbortController();
    exportController.current = controller;
    setWavStatus('');
    setWavProgress(0);
    try {
      const wav = await onRenderWav(take, controller.signal, setWavProgress);
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(wav);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${take.name.replace(/[^\p{L}\p{N}._ -]+/gu, '-').trim() || 'Studio take'}.wav`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setWavStatus('WAV downloaded.');
    } catch (error) {
      setWavStatus(controller.signal.aborted ? 'WAV export canceled.'
        : error instanceof Error ? error.message : 'Could not render this take as WAV.');
    } finally {
      exportController.current = null;
      setWavProgress(null);
    }
  }

  const scrubTargetTake = activePlaybackTake ?? selectedTake;
  const scrubDurationMs = isPlaying
    ? playbackDurationMs
    : scrubTargetTake?.durationMs ?? 0;
  const canSeek = recState === 'idle' && Boolean(scrubTargetTake) && scrubDurationMs > 0;
  const clampedTransportMs =
    scrubDurationMs > 0 ? Math.min(scrubDurationMs, transportMs) : transportMs;
  const storedRange = loop?.takeId === scrubTargetTake?.id ? loop : null;
  const range = scrubTargetTake && scrubDurationMs > 0
    ? storedRange ?? { takeId: scrubTargetTake.id, startMs: 0, endMs: scrubDurationMs, enabled: false }
    : null;
  const commitMarker = (key: 'startMs' | 'endMs', input: HTMLInputElement) => {
    if (!range || !scrubTargetTake) return;
    const changed = { ...range, [key]: Math.round(input.valueAsNumber * 1000) };
    if (!validateTakeLoop(changed, scrubDurationMs)) input.value = String(range[key] / 1000);
    if (changed[key] !== range[key]) onChangeLoop(scrubTargetTake, changed);
  };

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
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={handlePlayButton}
          disabled={Boolean(overdubTakeId)}
          className={`flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-semibold transition-colors ${
            isPlaying
              ? 'border-emerald-600 bg-emerald-600 text-white dark:border-emerald-400 dark:bg-emerald-500 dark:text-slate-950'
              : 'border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-500/35 dark:bg-emerald-500/10 dark:text-emerald-200 dark:hover:bg-emerald-500/20'
          }`}
        >
          <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
          {isPlaying ? 'Playing' : selectedTake ? 'Play' : 'Demo'}
        </button>

        <div className="inline-flex min-h-11 items-center gap-1.5 text-sm">
          <label htmlFor="recorder-speed">Speed</label>
          <select
            id="recorder-speed"
            value={overdubTakeId ? 1 : playbackRate}
            disabled={Boolean(overdubTakeId)}
            onChange={(event) => onChangePlaybackRate(Number(event.target.value))}
            className="min-h-11 rounded-lg border border-slate-300 bg-white px-2 dark:border-slate-700 dark:bg-slate-950"
          >
            {[0.25, 0.5, 0.75, 1, 1.25, 1.5, 2].map((rate) => (
              <option key={rate} value={rate}>{Math.round(rate * 100)}%</option>
            ))}
          </select>
        </div>
        <button
          type="button"
          onClick={() => onChangePlaybackRate(1)}
          disabled={playbackRate === 1 || Boolean(overdubTakeId)}
          aria-label="Reset speed to 100 percent"
          className="min-h-11 rounded-lg border border-slate-300 px-2 text-sm font-semibold disabled:opacity-45 dark:border-slate-700"
        >
          100%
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
        <div className="flex flex-wrap items-baseline gap-2 font-mono tabular-nums">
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

        {/* Interactive Seekable Scrubber */}
        <div className="min-w-0 basis-full sm:flex-1 sm:basis-48">
          <label htmlFor="recorder-scrubber" className="sr-only">
            Seek playback position
          </label>
          <input
            id="recorder-scrubber"
            type="range"
            min={0}
            max={Math.max(1, scrubDurationMs)}
            step={50}
            aria-valuetext={formatTimeMs(clampedTransportMs)}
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

      {range && scrubTargetTake && (
        <details className="mt-2">
          <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold">
            Loop range{range.enabled ? ' · On' : ''}
          </summary>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {(['startMs', 'endMs'] as const).map((key) => (
              <label key={key} className="inline-flex items-center gap-1.5">
                {key === 'startMs' ? 'Loop start (seconds)' : 'Loop end (seconds)'}
                <input
                  key={`${range.takeId}:${range[key]}`}
                  type="number"
                  step="0.001"
                  min={0}
                  max={scrubDurationMs / 1000}
                  defaultValue={range[key] / 1000}
                  disabled={recState !== 'idle'}
                  onBlur={(event) => commitMarker(key, event.currentTarget)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') event.currentTarget.blur();
                  }}
                  className="min-h-11 w-24 rounded-lg border border-slate-300 bg-white px-2 tabular-nums dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
            ))}
            <button
              type="button"
              aria-pressed={range.enabled}
              disabled={recState !== 'idle'}
              onClick={() => onChangeLoop(scrubTargetTake, { ...range, enabled: !range.enabled })}
              className={`min-h-11 rounded-lg border px-3 font-semibold disabled:opacity-45 ${range.enabled
                ? 'border-sky-500 bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200'
                : 'border-slate-300 dark:border-slate-700'}`}
            >
              Loop take range
            </button>
          </div>
          <div
            aria-hidden="true"
            className="mt-2 h-1.5 rounded-full bg-slate-200 dark:bg-slate-700"
          >
            <div className="h-full rounded-full bg-sky-600" style={{
              marginInlineStart: `${range.startMs / scrubDurationMs * 100}%`,
              width: `${(range.endMs - range.startMs) / scrubDurationMs * 100}%`,
            }} />
          </div>
        </details>
      )}

      {selectedTake && (
        <div className="mb-2 grid gap-2 border-t border-slate-200 pt-2 dark:border-slate-700">
          <p role="status" className="empty:hidden text-xs">{saving ? 'Saving take…' : ''}</p>
          {selectedTake.version === 2 && (
            <fieldset className="flex flex-wrap gap-3 text-sm">
              <legend className="text-xs font-semibold">Playback tracks</legend>
              {([0, 1] as const).map(part => (
                <label key={part} className="flex min-h-11 items-center gap-2">
                  <input
                    type="checkbox"
                    checked={selectedTake.tracks[part].muted}
                    disabled={recState !== 'idle'}
                    onChange={(event) => onMuteTrack(selectedTake.id, part, event.target.checked)}
                  />
                  Mute track {part + 1}
                </label>
              ))}
            </fieldset>
          )}
          {overdubTakeId ? (
            <div className="flex flex-wrap items-center gap-2">
              <span role="status" className="text-sm">Recording track 2</span>
              <button type="button" className="min-h-11 rounded-lg border border-slate-300 px-3 text-sm dark:border-slate-600"
                onClick={onStopRecord}>Save track 2</button>
              <button type="button" className="min-h-11 px-2 text-sm underline" onClick={onCancelOverdub}>
                Cancel overdub
              </button>
            </div>
          ) : (
            <button type="button" disabled={recState !== 'idle'} onClick={() => {
              const offset = transportMs < selectedTake.durationMs - 250 ? Math.max(0, transportMs) : 0;
              onStartOverdub(selectedTake, offset);
            }} className="min-h-11 justify-self-start rounded-lg border border-slate-300 px-3 text-sm font-semibold disabled:opacity-50 dark:border-slate-600">
              {selectedTake.version === 2 ? 'Replace track 2' : 'Record track 2'}
            </button>
          )}
        </div>
      )}

      {(selectedTake || wavProgress !== null || wavStatus) && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {wavProgress === null && selectedTake && (
            <button type="button" onClick={() => void exportWav(selectedTake)}
              className="min-h-11 rounded-lg border border-slate-300 px-3 font-semibold dark:border-slate-600">
              Download WAV
            </button>
          )}
          {wavProgress !== null && (
            <>
              <progress aria-label="Rendering WAV" className="max-w-40" value={wavProgress} max={100} />
              <button type="button" onClick={() => exportController.current?.abort()}
                className="min-h-11 rounded-lg border border-slate-300 px-3 dark:border-slate-600">
                Cancel WAV export
              </button>
            </>
          )}
          <p role="status" className="empty:hidden">{wavStatus}</p>
        </div>
      )}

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
          <span className="font-mono text-[11px] font-normal text-slate-500 dark:text-slate-400">
            Local · MIDI and WAV export
          </span>
        </summary>
        <button
          type="button"
          onClick={onPlayDemo}
          disabled={Boolean(overdubTakeId)}
          className="inline-flex min-h-11 items-center gap-1.5 text-xs font-semibold text-sky-700 dark:text-sky-300"
        >
          <Music className="h-3.5 w-3.5" aria-hidden="true" />
          Demo Etude
        </button>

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
                    <div className="min-w-0 flex-1">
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
                        <button
                          type="button"
                          aria-label={`Select ${take.name}`}
                          aria-pressed={isSelected}
                          onClick={() => onSelectTake(take.id)}
                          className="min-h-11 w-full text-left"
                        >
                          <span className="block truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {take.name}
                          </span>
                          <span className="mt-0.5 block font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
                            {formatTimeMs(take.durationMs)} · {recordingEventCount(take)} events
                          </span>
                        </button>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => onPlayTake(take, 0)}
                        disabled={Boolean(overdubTakeId)}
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
