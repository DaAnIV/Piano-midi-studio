import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Crosshair,
  Eye,
  EyeOff,
  FileMusic,
  Loader2,
  Play,
  Repeat,
  RotateCcw,
  Square,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import type { KeyboardVisualState, KeyboardZoomMode, ThemeMode } from '../types/midi';
import type {
  HandFilter,
  LiveStepFeedback,
  NoteGradeStatus,
  PianoGuideState,
  PracticeMode,
  PracticeRunRecord,
  PracticeSettings,
  RenderedPdfPage,
  ScoreNote,
  TrainingError,
  TrainingPiece,
  WaitPolicy,
} from '../types/training';
import {
  loadPdfDocumentWithPreviews,
  renderPdfPageHighRes,
  type PdfDocumentHandle,
} from '../utils/pdfSheetRenderer';
import { saveRawMusicXml } from '../utils/musicXmlCache';
import {
  mergeAnalyzedPages,
  parseMidiFile,
  parseMusicXmlText,
  parseMxlFileWithRaw,
  type AnalyzedPageResult,
} from '../utils/sheetParsers';
import { GrandStaffView } from './GrandStaffView';
import { PianoRoll } from './PianoRoll';
import { TrainingReportPanel } from './TrainingReportPanel';

interface TrainingViewProps {
  theme: ThemeMode;
  keyboardZoom: KeyboardZoomMode;
  showWaterfall: boolean;
  keyboardState: KeyboardVisualState;
  activePianoName: string | null;
  activeMidiOutName: string | null;
  audioState: AudioContextState | 'idle';
  playbackTarget: 'piano' | 'device' | 'both';
  pieces: TrainingPiece[];
  userPieces: TrainingPiece[];
  activePiece: TrainingPiece;
  practiceSettings: PracticeSettings;
  isPracticing: boolean;
  isPlayingPiece: boolean;
  countInBeat: number;
  playheadBeat: number;
  activeMeasure: number;
  activeStepNoteIds: Set<string>;
  noteStatuses: Record<string, NoteGradeStatus>;
  liveErrors: TrainingError[];
  liveStepFeedback: LiveStepFeedback | null;
  lastRunReport: PracticeRunRecord | null;
  pieceHistory: PracticeRunRecord[];
  pianoGuideState: PianoGuideState;
  onEnableAudio: () => void;
  onChangePlaybackTarget: (target: 'piano' | 'device' | 'both') => void;
  onSelectPiece: (pieceId: string) => void;
  onAddPiece: (piece: TrainingPiece) => void;
  onDeletePiece: (pieceId: string) => void;
  onUpdatePracticeSettings: (partial: Partial<PracticeSettings>) => void;
  onUpdateNote: (
    noteId: string,
    partial: Partial<Pick<ScoreNote, 'midi' | 'hand' | 'durationBeats'>>
  ) => void;
  onDeleteNote: (noteId: string) => void;
  onUpdatePieceBpm: (bpm: number) => void;
  onStartListenPlayback: (fromMeasure?: number) => void;
  onStopListenPlayback: () => void;
  onStartPractice: (fromMeasure?: number) => void;
  onStopPractice: (saveReport?: boolean) => void;
  onResetPractice: () => void;
  onJumpToMeasure: (measure: number) => void;
  onLoopProblemMeasures: (startMeasure: number, endMeasure: number) => void;
  onClearHistory: () => void;
  onToggleWaterfall: () => void;
  onToggleKeyboardZoom: () => void;
  onNoteOn: (midi: number, velocity?: number) => void;
  onNoteOff: (midi: number) => void;
  onAuditionNote: (midi: number) => void;
  onNotify: (msg: string) => void;
}

interface PendingPdfImport {
  fileName: string;
  doc: PdfDocumentHandle;
  pageCount: number;
  pages: RenderedPdfPage[];
  selectedPages: number[];
  keyHint: string;
  timeSigHint: string;
}

function readFileAsBase64(file: File): Promise<{ dataUrl: string; base64: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      const base64 = dataUrl.split(',')[1] ?? '';
      resolve({ dataUrl, base64 });
    };
    reader.onerror = () => reject(new Error('Failed to read uploaded file.'));
    reader.readAsDataURL(file);
  });
}

export function TrainingView({
  theme,
  keyboardZoom,
  showWaterfall,
  keyboardState,
  activePianoName,
  activeMidiOutName,
  audioState,
  playbackTarget,
  pieces,
  userPieces,
  activePiece,
  practiceSettings,
  isPracticing,
  isPlayingPiece,
  countInBeat,
  playheadBeat,
  activeMeasure,
  activeStepNoteIds,
  noteStatuses,
  liveErrors,
  liveStepFeedback,
  lastRunReport,
  pieceHistory,
  pianoGuideState,
  onEnableAudio,
  onChangePlaybackTarget,
  onSelectPiece,
  onAddPiece,
  onDeletePiece,
  onUpdatePracticeSettings,
  onUpdateNote,
  onDeleteNote,
  onUpdatePieceBpm,
  onStartListenPlayback,
  onStopListenPlayback,
  onStartPractice,
  onStopPractice,
  onResetPractice,
  onJumpToMeasure,
  onLoopProblemMeasures,
  onClearHistory,
  onToggleWaterfall,
  onToggleKeyboardZoom,
  onNoteOn,
  onNoteOff,
  onAuditionNote,
  onNotify,
}: TrainingViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [aiAvailable, setAiAvailable] = useState<boolean | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisStatus, setAnalysisStatus] = useState<string>('');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [pendingPdf, setPendingPdf] = useState<PendingPdfImport | null>(null);
  const [referenceSheetUrl, setReferenceSheetUrl] = useState<string | null>(null);
  const [referenceSheetLabel, setReferenceSheetLabel] = useState<string>('');
  const [showReferenceSheet, setShowReferenceSheet] = useState(false);
  const [pickingSectionStep, setPickingSectionStep] = useState<'start' | 'end' | null>(null);

  useEffect(() => {
    setPickingSectionStep(null);
  }, [activePiece.id]);

  const handlePickSectionMeasure = (measure: number) => {
    if (pickingSectionStep === 'start') {
      onUpdatePracticeSettings({
        sectionEnabled: true,
        loopStartMeasure: measure,
        loopEndMeasure: Math.max(measure, practiceSettings.loopEndMeasure),
      });
      setPickingSectionStep('end');
      onNotify(`Section start set to M${measure} — tap end measure on staff`);
    } else if (pickingSectionStep === 'end') {
      const start = Math.min(practiceSettings.loopStartMeasure, measure);
      const end = Math.max(practiceSettings.loopStartMeasure, measure);
      onUpdatePracticeSettings({
        sectionEnabled: true,
        loopStartMeasure: start,
        loopEndMeasure: end,
      });
      setPickingSectionStep(null);
      onNotify(
        start === end
          ? `Selected measure M${start}`
          : `Selected section M${start}–M${end}`
      );
    }
  };

  // Detect whether full-stack AI backend is reachable (vs. static GitHub Pages)
  useEffect(() => {
    let cancelled = false;
    fetch('./api/health')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { ok?: boolean; aiAvailable?: boolean } | null) => {
        if (!cancelled) {
          setAiAvailable(Boolean(data?.ok && data?.aiAvailable));
        }
      })
      .catch(() => {
        if (!cancelled) setAiAvailable(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const isUserPiece = useMemo(
    () => userPieces.some((p) => p.id === activePiece.id),
    [activePiece.id, userPieces]
  );

  const rhNoteCount = useMemo(
    () => activePiece.notes.filter((n) => n.hand === 'rh').length,
    [activePiece.notes]
  );
  const lhNoteCount = activePiece.notes.length - rhNoteCount;

  const activeExpectedIds = useMemo(() => {
    if (isPracticing && practiceSettings.mode === 'wait' && !isPlayingPiece) {
      return activeStepNoteIds;
    }
    const ids = new Set<string>();
    const activeMidiSet = new Set<number>([
      ...pianoGuideState.expectedRh,
      ...pianoGuideState.expectedLh,
    ]);
    if (activeMidiSet.size === 0) return ids;
    const transpose = practiceSettings.transposeSemitones || 0;

    for (const n of activePiece.notes) {
      if (practiceSettings.handFilter !== 'both' && n.hand !== practiceSettings.handFilter) {
        continue;
      }
      const st = noteStatuses[n.id];
      if (st && st !== 'pending' && st !== 'active') continue;
      const shiftedMidi = Math.max(21, Math.min(108, Math.round(n.midi + transpose)));
      if (
        Math.abs(n.startBeat - playheadBeat) <= (practiceSettings.mode === 'wait' ? 0.08 : 0.75) &&
        activeMidiSet.has(shiftedMidi)
      ) {
        ids.add(n.id);
      }
    }
    return ids;
  }, [
    activePiece.notes,
    activeStepNoteIds,
    isPlayingPiece,
    isPracticing,
    noteStatuses,
    pianoGuideState.expectedLh,
    pianoGuideState.expectedRh,
    playheadBeat,
    practiceSettings.handFilter,
    practiceSettings.mode,
    practiceSettings.transposeSemitones,
  ]);

  const callSheetAnalysisApi = async (payload: {
    mimeType: string;
    data: string;
    fileName: string;
    pageNumber: number;
    keyHint?: string;
    timeSigHint?: string;
  }): Promise<AnalyzedPageResult> => {
    const response = await fetch('./api/training/analyze-sheet', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.includes('application/json')) {
      throw new Error(
        'AI sheet scanning requires the full-stack server (not available on static GitHub Pages). Upload a .mxl, .musicxml, or .mid file for 100% offline tracking.'
      );
    }

    const body = (await response.json()) as AnalyzedPageResult & { error?: string };
    if (!response.ok) {
      throw new Error(body.error || 'Sheet analysis failed. Please try again.');
    }
    return body;
  };

  const handleIncomingFile = async (file: File) => {
    setUploadError(null);
    const lower = file.name.toLowerCase();

    try {
      // 1. Compressed MusicXML (.mxl) — 100% local in-browser + raw XML cached for native OSMD engraving
      if (lower.endsWith('.mxl')) {
        setIsAnalyzing(true);
        setAnalysisStatus('Extracting compressed MusicXML (.mxl)…');
        const buffer = await file.arrayBuffer();
        const { piece, rawXml } = await parseMxlFileWithRaw(buffer, file.name);
        await saveRawMusicXml(piece.id, rawXml);
        onAddPiece(piece);
        setPendingPdf(null);
        setReferenceSheetUrl(null);
        setShowReferenceSheet(false);
        onNotify(`Loaded "${piece.title}" (${piece.notes.length} notes)`);
        return;
      }

      // 2. Plain MusicXML (.musicxml / .xml) — 100% local in-browser + raw XML cached for native OSMD engraving
      if (lower.endsWith('.musicxml') || lower.endsWith('.xml')) {
        setIsAnalyzing(true);
        setAnalysisStatus('Parsing MusicXML score…');
        const text = await file.text();
        const piece = parseMusicXmlText(text, file.name);
        await saveRawMusicXml(piece.id, text);
        onAddPiece(piece);
        setPendingPdf(null);
        setReferenceSheetUrl(null);
        setShowReferenceSheet(false);
        onNotify(`Loaded "${piece.title}" (${piece.notes.length} notes)`);
        return;
      }

      // 3. Standard MIDI (.mid / .midi) — 100% local in-browser
      if (lower.endsWith('.mid') || lower.endsWith('.midi')) {
        setIsAnalyzing(true);
        setAnalysisStatus('Parsing Standard MIDI tracks…');
        const buffer = await file.arrayBuffer();
        const piece = parseMidiFile(buffer, file.name);
        onAddPiece(piece);
        setPendingPdf(null);
        setReferenceSheetUrl(null);
        setShowReferenceSheet(false);
        onNotify(`Loaded "${piece.title}" (${piece.notes.length} notes)`);
        return;
      }

      // 4. PDF Sheet Music — Render browser previews & open Page Picker
      if (lower.endsWith('.pdf') || file.type === 'application/pdf') {
        setIsAnalyzing(true);
        setAnalysisStatus('Rendering PDF pages in browser…');
        const loaded = await loadPdfDocumentWithPreviews(file);
        setPendingPdf({
          fileName: file.name,
          doc: loaded.doc,
          pageCount: loaded.pageCount,
          pages: loaded.pages,
          selectedPages: [1],
          keyHint: '',
          timeSigHint: '',
        });
        // Render page 1 immediately for the built-in Reference Sheet Viewer too
        const page1 = await renderPdfPageHighRes(loaded.doc, 1);
        setReferenceSheetUrl(page1.dataUrl);
        setReferenceSheetLabel(`${file.name} · Page 1`);
        onNotify(`Rendered ${loaded.pages.length} PDF page${loaded.pages.length === 1 ? '' : 's'} — pick pages to analyze`);
        return;
      }

      // 5. Sheet Image (.png / .jpg / .webp)
      if (
        file.type === 'image/png' ||
        file.type === 'image/jpeg' ||
        file.type === 'image/webp' ||
        lower.endsWith('.png') ||
        lower.endsWith('.jpg') ||
        lower.endsWith('.jpeg') ||
        lower.endsWith('.webp')
      ) {
        setIsAnalyzing(true);
        setAnalysisStatus('Reading sheet music image with AI vision…');
        const { dataUrl, base64 } = await readFileAsBase64(file);
        setReferenceSheetUrl(dataUrl);
        setReferenceSheetLabel(file.name);
        setShowReferenceSheet(true);

        const mimeType =
          file.type && ['image/png', 'image/jpeg', 'image/webp'].includes(file.type)
            ? file.type
            : lower.endsWith('.png')
              ? 'image/png'
              : lower.endsWith('.webp')
                ? 'image/webp'
                : 'image/jpeg';

        const analyzed = await callSheetAnalysisApi({
          mimeType,
          data: base64,
          fileName: file.name,
          pageNumber: 1,
        });
        const piece = mergeAnalyzedPages([analyzed], file.name, 'image');
        onAddPiece(piece);
        setPendingPdf(null);
        onNotify(`Analyzed "${piece.title}" (${piece.notes.length} notes)`);
        return;
      }

      setUploadError(
        'Unsupported format. Upload .mxl, .musicxml, .xml, .mid, .pdf, .png, .jpg, or .webp.'
      );
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Unable to process this sheet file.');
    } finally {
      setIsAnalyzing(false);
      setAnalysisStatus('');
    }
  };

  const handleAnalyzeSelectedPdfPages = async () => {
    if (!pendingPdf || pendingPdf.selectedPages.length === 0) return;
    setUploadError(null);
    setIsAnalyzing(true);

    const sortedPages = [...pendingPdf.selectedPages].sort((a, b) => a - b);
    const results: AnalyzedPageResult[] = [];
    let firstPageDataUrl: string | null = null;

    try {
      for (let i = 0; i < sortedPages.length; i++) {
        const pageNum = sortedPages[i];
        setAnalysisStatus(
          `Rendering & analyzing page ${pageNum} (${i + 1} of ${sortedPages.length})…`
        );
        const rendered = await renderPdfPageHighRes(pendingPdf.doc, pageNum);
        if (!firstPageDataUrl) {
          firstPageDataUrl = rendered.dataUrl;
          setReferenceSheetUrl(rendered.dataUrl);
          setReferenceSheetLabel(`${pendingPdf.fileName} · Page ${pageNum}`);
        }
        const analyzed = await callSheetAnalysisApi({
          mimeType: rendered.mimeType,
          data: rendered.base64,
          fileName: pendingPdf.fileName,
          pageNumber: pageNum,
          keyHint: pendingPdf.keyHint,
          timeSigHint: pendingPdf.timeSigHint,
        });
        results.push(analyzed);
      }

      const merged = mergeAnalyzedPages(results, pendingPdf.fileName, 'pdf');
      onAddPiece(merged);
      setShowReferenceSheet(true);
      setPendingPdf(null);
      onNotify(
        `Analyzed ${sortedPages.length} PDF page${sortedPages.length === 1 ? '' : 's'} · ${merged.notes.length} notes ready`
      );
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'PDF analysis failed.');
    } finally {
      setIsAnalyzing(false);
      setAnalysisStatus('');
    }
  };

  const handlePreviewPdfPageOnly = async (pageNumber: number) => {
    if (!pendingPdf) return;
    try {
      const rendered = await renderPdfPageHighRes(pendingPdf.doc, pageNumber);
      setReferenceSheetUrl(rendered.dataUrl);
      setReferenceSheetLabel(`${pendingPdf.fileName} · Page ${pageNumber}`);
      setShowReferenceSheet(true);
    } catch {
      // Ignore preview error
    }
  };

  const togglePdfPageSelection = (pageNumber: number) => {
    setPendingPdf((prev) => {
      if (!prev) return null;
      const exists = prev.selectedPages.includes(pageNumber);
      if (exists) {
        return {
          ...prev,
          selectedPages: prev.selectedPages.filter((p) => p !== pageNumber),
        };
      }
      if (prev.selectedPages.length >= 3) {
        onNotify('Select up to 3 pages at a time for highest accuracy');
        return prev;
      }
      return {
        ...prev,
        selectedPages: [...prev.selectedPages, pageNumber].sort((a, b) => a - b),
      };
    });
  };

  const effectiveBpm = Math.round(activePiece.bpm * practiceSettings.tempoScale);

  const scopeBadgeParts: string[] = [];
  if (practiceSettings.handFilter === 'rh') scopeBadgeParts.push('RH');
  else if (practiceSettings.handFilter === 'lh') scopeBadgeParts.push('LH');
  if (practiceSettings.sectionEnabled) {
    scopeBadgeParts.push(
      practiceSettings.loopStartMeasure === practiceSettings.loopEndMeasure
        ? `M${practiceSettings.loopStartMeasure}`
        : `M${practiceSettings.loopStartMeasure}–M${practiceSettings.loopEndMeasure}`
    );
  }
  const playPieceLabel =
    scopeBadgeParts.length > 0 ? `Play ${scopeBadgeParts.join(' · ')}` : 'Play Piece';

  return (
    <div className="flex flex-col gap-4 sm:gap-5">
      {/* 1. Sheet Upload, Piece Selector & Analysis Metadata Bar */}
      <section
        aria-label="Sheet music upload, library, and analysis summary"
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDragging(false);
          const dropped = e.dataTransfer.files?.[0];
          if (dropped) void handleIncomingFile(dropped);
        }}
        className={`rounded-2xl border bg-white p-4 shadow-xs transition-colors sm:p-5 dark:bg-[#11151e] dark:shadow-none ${
          isDragging
            ? 'border-sky-500 ring-2 ring-sky-500/20 dark:border-sky-400'
            : 'border-slate-200 dark:border-[#232b3d]'
        }`}
      >
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          {/* Active Piece Selector */}
          <div className="flex flex-1 flex-wrap items-center gap-2.5">
            <label htmlFor="training-piece-select" className="sr-only">
              Select practice piece
            </label>
            <select
              id="training-piece-select"
              value={activePiece.id}
              onChange={(e) => onSelectPiece(e.target.value)}
              className="min-h-[44px] min-w-[220px] flex-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-900 focus:border-sky-500 focus:outline-none sm:max-w-md dark:border-[#2a3347] dark:bg-[#0d1017] dark:text-slate-100"
            >
              {userPieces.length > 0 && (
                <optgroup label="Your Uploaded Sheets">
                  {userPieces.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title} ({p.totalMeasures} bars)
                    </option>
                  ))}
                </optgroup>
              )}
              <optgroup label="Built-in Classical Studies">
                {pieces
                  .filter((p) => p.sourceType === 'builtin')
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
              </optgroup>
            </select>

            {isUserPiece && (
              <button
                type="button"
                onClick={() => onDeletePiece(activePiece.id)}
                aria-label="Delete uploaded sheet"
                title="Remove this uploaded sheet"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-500 transition-colors hover:border-rose-400 hover:text-rose-600 dark:border-[#2a3347] dark:bg-[#151b28] dark:text-slate-400 dark:hover:border-rose-500/50 dark:hover:text-rose-300"
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>

          {/* Upload Sheet & Reference Viewer Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".mxl,.musicxml,.xml,.mid,.midi,.pdf,.png,.jpg,.jpeg,.webp"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleIncomingFile(file);
                e.currentTarget.value = '';
              }}
            />

            <button
              type="button"
              disabled={isAnalyzing}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap rounded-xl border border-sky-600 bg-sky-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-sky-500 disabled:opacity-60 sm:text-sm"
            >
              {isAnalyzing ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Upload className="h-4 w-4" aria-hidden="true" />
              )}
              {isAnalyzing ? 'Analyzing…' : 'Upload Sheet'}
            </button>

            {referenceSheetUrl && (
              <button
                type="button"
                onClick={() => setShowReferenceSheet((v) => !v)}
                className={`inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors ${
                  showReferenceSheet
                    ? 'border-sky-400 bg-sky-50 text-sky-800 dark:border-sky-500/50 dark:bg-sky-500/15 dark:text-sky-200'
                    : 'border-slate-300 bg-white text-slate-700 hover:border-slate-400 dark:border-[#2a3347] dark:bg-[#151b28] dark:text-slate-300'
                }`}
              >
                {showReferenceSheet ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
                {showReferenceSheet ? 'Hide PDF / Image' : 'View Original Sheet'}
              </button>
            )}
          </div>
        </div>

        {/* Clean Unboxed Sheet Analysis Metadata Strip */}
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-slate-100 pt-3 text-xs text-slate-500 dark:border-[#1f2636] dark:text-slate-400">
          <span>
            Key:{' '}
            <strong className="font-medium text-slate-800 dark:text-slate-200">
              {activePiece.keySignatureLabel}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Time:{' '}
            <strong className="font-mono font-medium text-slate-800 dark:text-slate-200">
              {activePiece.timeSignatureBeats}/{activePiece.timeSignatureBeatType}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1.5">
            Base BPM:
            <input
              type="number"
              aria-label="Piece base BPM"
              min={36}
              max={220}
              value={activePiece.bpm}
              onChange={(e) => {
                const n = parseInt(e.target.value, 10);
                if (Number.isFinite(n)) onUpdatePieceBpm(n);
              }}
              className="w-14 rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-xs font-semibold tabular-nums text-slate-900 focus:border-sky-500 focus:outline-none dark:border-[#2a3347] dark:bg-[#0d1017] dark:text-slate-100"
            />
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">
            {activePiece.totalMeasures} bars · {activePiece.notes.length} notes ({rhNoteCount} RH /{' '}
            {lhNoteCount} LH)
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Piano:{' '}
            <strong
              className={
                activePianoName
                  ? 'font-medium text-emerald-700 dark:text-emerald-400'
                  : 'font-normal text-slate-500'
              }
            >
              {activePianoName ?? 'On-screen touch / QWERTY'}
            </strong>
          </span>
        </div>

        <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
          {activePiece.analysisNotes}{' '}
          <span className="text-slate-400 dark:text-slate-500">
            Supports .mxl, .musicxml, .xml, .mid (100% offline) and .pdf / .png / .jpg.
          </span>
        </p>

        {/* Live Analysis Progress Banner */}
        {isAnalyzing && analysisStatus && (
          <div className="mt-3 flex items-center gap-2.5 rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-xs font-medium text-sky-900 dark:border-sky-500/40 dark:bg-sky-500/10 dark:text-sky-200">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
            <span>{analysisStatus}</span>
          </div>
        )}

        {/* Error Recovery Callout */}
        {uploadError && (
          <div
            role="alert"
            className="mt-3 flex items-start justify-between gap-3 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800 dark:border-rose-500/40 dark:bg-rose-500/15 dark:text-rose-200"
          >
            <span>{uploadError}</span>
            <button
              type="button"
              onClick={() => setUploadError(null)}
              aria-label="Dismiss error"
              className="shrink-0 text-rose-600 hover:text-rose-900 dark:text-rose-300"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}
      </section>

      {/* 2. Upgraded PDF Page Picker (Shown when a PDF is uploaded) */}
      {pendingPdf && (
        <section
          aria-label="PDF sheet page selector"
          className="rounded-2xl border border-sky-300 bg-white p-4 shadow-xs sm:p-5 dark:border-sky-500/40 dark:bg-[#11151e] dark:shadow-none"
        >
          <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                <FileMusic className="h-4 w-4 text-sky-600 dark:text-sky-400" aria-hidden="true" />
                PDF Sheet Picker · {pendingPdf.fileName}
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Select 1–3 pages to extract into interactive grand staff notation (page-by-page
                scanning yields much higher note accuracy than full multi-page uploads).
              </p>
            </div>

            <button
              type="button"
              onClick={() => setPendingPdf(null)}
              className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 dark:border-[#2a3347] dark:bg-[#151b28] dark:text-slate-300"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              Close Picker
            </button>
          </div>

          {aiAvailable === false && (
            <div className="mb-3 rounded-xl border border-amber-300 bg-amber-50/80 px-3.5 py-2.5 text-xs leading-relaxed text-amber-900 dark:border-amber-500/40 dark:bg-amber-500/10 dark:text-amber-200">
              <strong>Static Hosting Notice:</strong> Direct AI PDF scanning requires the full-stack
              server (available in AI Studio or Cloud Run). On static GitHub Pages, you can still
              tap any page below to read it in the built-in viewer, or convert the PDF to{' '}
              <span className="font-mono font-semibold">.mxl / .musicxml</span> (using MuseScore,
              Audiveris, or PlayScore 2) and upload it here for 100% offline note-perfect tracking.
            </div>
          )}

          {/* Page Thumbnails Grid */}
          <div className="studio-scroll grid max-h-72 grid-cols-2 gap-3 overflow-y-auto pb-1 sm:grid-cols-4 md:grid-cols-6">
            {pendingPdf.pages.map((pg) => {
              const isSelected = pendingPdf.selectedPages.includes(pg.pageNumber);
              return (
                <div
                  key={pg.pageNumber}
                  className={`flex flex-col overflow-hidden rounded-xl border transition-colors ${
                    isSelected
                      ? 'border-sky-500 bg-sky-50/70 ring-1 ring-sky-500/40 dark:border-sky-400 dark:bg-sky-500/15'
                      : 'border-slate-200 bg-slate-50 dark:border-[#232b3d] dark:bg-[#0d1017]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => togglePdfPageSelection(pg.pageNumber)}
                    className="relative flex flex-col items-center p-1.5 text-left"
                  >
                    <img
                      src={pg.thumbnailUrl}
                      alt={`Page ${pg.pageNumber} of ${pendingPdf.fileName}`}
                      className="h-32 w-full rounded-lg border border-slate-200 bg-white object-contain dark:border-[#1f2636]"
                    />
                    <div className="mt-1.5 flex w-full items-center justify-between px-1 text-xs font-semibold">
                      <span className="font-mono text-slate-700 dark:text-slate-200">
                        Page {pg.pageNumber}
                      </span>
                      {isSelected && (
                        <Check
                          className="h-4 w-4 text-sky-600 dark:text-sky-400"
                          aria-hidden="true"
                        />
                      )}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handlePreviewPdfPageOnly(pg.pageNumber)}
                    className="border-t border-slate-200 py-1 text-[11px] font-medium text-slate-600 hover:bg-white hover:text-sky-700 dark:border-[#1f2636] dark:text-slate-400 dark:hover:bg-[#151b28] dark:hover:text-sky-300"
                  >
                    View Page
                  </button>
                </div>
              );
            })}
          </div>

          {/* Optional Key / Time Hints + Analyze CTA */}
          <div className="mt-4 flex flex-col gap-3 border-t border-slate-200 pt-3 sm:flex-row sm:items-end sm:justify-between dark:border-[#1f2636]">
            <div className="grid grid-cols-2 gap-2.5 sm:flex sm:items-center">
              <div>
                <label
                  htmlFor="pdf-key-hint"
                  className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400"
                >
                  Key Hint (Optional)
                </label>
                <input
                  id="pdf-key-hint"
                  type="text"
                  placeholder="e.g. G Major"
                  value={pendingPdf.keyHint}
                  onChange={(e) =>
                    setPendingPdf((prev) => (prev ? { ...prev, keyHint: e.target.value } : null))
                  }
                  className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-sky-500 focus:outline-none sm:w-32 dark:border-[#2a3347] dark:bg-[#0d1017] dark:text-slate-100"
                />
              </div>

              <div>
                <label
                  htmlFor="pdf-time-hint"
                  className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-400"
                >
                  Time Hint (Optional)
                </label>
                <input
                  id="pdf-time-hint"
                  type="text"
                  placeholder="e.g. 3/4"
                  value={pendingPdf.timeSigHint}
                  onChange={(e) =>
                    setPendingPdf((prev) =>
                      prev ? { ...prev, timeSigHint: e.target.value } : null
                    )
                  }
                  className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-sky-500 focus:outline-none sm:w-28 dark:border-[#2a3347] dark:bg-[#0d1017] dark:text-slate-100"
                />
              </div>
            </div>

            <button
              type="button"
              disabled={isAnalyzing || pendingPdf.selectedPages.length === 0}
              onClick={() => void handleAnalyzeSelectedPdfPages()}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-sky-600 bg-sky-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-45 sm:text-sm"
            >
              {isAnalyzing ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <FileMusic className="h-4 w-4" aria-hidden="true" />
              )}
              Analyze Selected ({pendingPdf.selectedPages.length}{' '}
              {pendingPdf.selectedPages.length === 1 ? 'Page' : 'Pages'})
            </button>
          </div>
        </section>
      )}

      {/* Optional Reference Original PDF / Image Viewer */}
      {showReferenceSheet && referenceSheetUrl && (
        <section
          aria-label="Original uploaded sheet reference view"
          className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs sm:p-4 dark:border-[#232b3d] dark:bg-[#11151e] dark:shadow-none"
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              Original Sheet Reference · {referenceSheetLabel}
            </span>
            <button
              type="button"
              onClick={() => setShowReferenceSheet(false)}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              Hide
            </button>
          </div>
          <div className="studio-scroll max-h-80 overflow-auto rounded-xl border border-slate-200 bg-white p-2 dark:border-[#1f2636]">
            <img
              src={referenceSheetUrl}
              alt={referenceSheetLabel || 'Uploaded music sheet'}
              className="mx-auto max-w-full rounded object-contain"
            />
          </div>
        </section>
      )}

      {/* 3. Practice Transport, Mode, Hand Isolation, Tempo & A-B Loop Controls */}
      <section
        aria-label="Practice mode, tempo, hand isolation, and A-B loop controls"
        className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5 dark:border-[#232b3d] dark:bg-[#11151e] dark:shadow-none"
      >
        <div className="flex flex-col gap-3.5 lg:flex-row lg:items-center lg:justify-between">
          {/* Primary Start Practice / Play Piece / Reset Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => (isPracticing ? onStopPractice(true) : onStartPractice())}
              className={`inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap rounded-xl border px-4 py-2 text-sm font-semibold transition-colors ${
                isPracticing
                  ? 'border-rose-500 bg-rose-600 text-white hover:bg-rose-500'
                  : 'border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-500'
              }`}
            >
              {isPracticing ? (
                <>
                  <Square className="h-4 w-4 fill-current" aria-hidden="true" />
                  Stop &amp; Grade
                </>
              ) : (
                <>
                  <Play className="h-4 w-4 fill-current" aria-hidden="true" />
                  Start Practice
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() =>
                isPlayingPiece ? onStopListenPlayback() : onStartListenPlayback()
              }
              className={`inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors sm:text-sm ${
                isPlayingPiece
                  ? 'border-sky-500 bg-sky-600 text-white hover:bg-sky-500'
                  : 'border-sky-400/60 bg-sky-50 text-sky-800 hover:bg-sky-100 dark:border-sky-500/50 dark:bg-sky-500/15 dark:text-sky-200 dark:hover:bg-sky-500/25'
              }`}
              title={
                activeMidiOutName
                  ? `Play the piece out loud through ${activeMidiOutName} or Device Audio`
                  : 'Play the piece out loud through the built-in concert piano'
              }
            >
              {isPlayingPiece ? (
                <>
                  <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  Stop Piece
                </>
              ) : (
                <>
                  <Volume2 className="h-4 w-4" aria-hidden="true" />
                  {playPieceLabel}
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onResetPractice}
              className="inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:border-slate-400 hover:text-slate-950 dark:border-[#2a3347] dark:bg-[#151b28] dark:text-slate-200 dark:hover:border-slate-500"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              Reset
            </button>

            {(!activeMidiOutName || playbackTarget !== 'piano') && audioState !== 'running' && (
              <button
                type="button"
                onClick={onEnableAudio}
                className="inline-flex min-h-[44px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-amber-400 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-900 transition-colors hover:bg-amber-100 dark:border-amber-400/70 dark:bg-amber-500/20 dark:text-amber-200 dark:hover:bg-amber-500/30"
                title="Tap to unlock and test Device Audio in your browser"
              >
                <Volume2 className="h-4 w-4" aria-hidden="true" />
                Enable Audio
              </button>
            )}

            {/* Live Status Readout */}
            <div className="ml-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-xs tabular-nums text-slate-600 dark:text-slate-300">
              <span>
                M{activeMeasure} / {activePiece.totalMeasures}
              </span>
              <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                ·
              </span>
              {isPlayingPiece ? (
                <strong className="font-semibold text-sky-700 dark:text-sky-300">
                  Playing{scopeBadgeParts.length > 0 ? ` ${scopeBadgeParts.join(' · ')}` : ''} (
                  {activeMidiOutName && playbackTarget !== 'device'
                    ? activeMidiOutName
                    : 'Device Audio'}
                  )
                </strong>
              ) : countInBeat > 0 ? (
                <strong className="font-bold text-amber-600 dark:text-amber-400">
                  Count-in: {countInBeat}
                </strong>
              ) : (
                <span
                  className={
                    liveErrors.length > 0
                      ? 'font-semibold text-rose-700 dark:text-rose-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }
                >
                  {liveErrors.length} {liveErrors.length === 1 ? 'error' : 'errors'}
                </span>
              )}
            </div>
          </div>

          {/* Wait Mode vs Tempo Mode + Hand Isolation Segmented Controls */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div
              role="group"
              aria-label="Practice tracking mode"
              className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-[#232b3d] dark:bg-[#0d1017]"
            >
              {(
                [
                  ['wait', 'Wait Mode'],
                  ['tempo', 'Tempo Mode'],
                ] as Array<[PracticeMode, string]>
              ).map(([id, label]) => {
                const active = practiceSettings.mode === id;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onUpdatePracticeSettings({ mode: id })}
                    className={`min-h-[38px] whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                      active
                        ? 'bg-white text-sky-700 shadow-xs dark:bg-sky-500/20 dark:text-sky-200 dark:shadow-none'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            {practiceSettings.mode === 'wait' && (
              <div
                role="group"
                aria-label="Wait mode error behavior"
                title="Flow-Through marks partial hits green, missed notes red, and advances smoothly; Strict Wait waits until every note in the chord is played"
                className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-[#232b3d] dark:bg-[#0d1017]"
              >
                {(
                  [
                    ['flow', 'Flow-Through'],
                    ['strict', 'Strict Wait'],
                  ] as Array<[WaitPolicy, string]>
                ).map(([id, label]) => {
                  const active = practiceSettings.waitPolicy === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onUpdatePracticeSettings({ waitPolicy: id })}
                      className={`min-h-[38px] whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                        active
                          ? id === 'flow'
                            ? 'bg-white text-emerald-700 shadow-xs dark:bg-emerald-500/20 dark:text-emerald-200 dark:shadow-none'
                            : 'bg-white text-amber-700 shadow-xs dark:bg-amber-500/20 dark:text-amber-200 dark:shadow-none'
                          : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            )}

            <div
              role="group"
              aria-label="Hand selection for playback and practice"
              className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-[#232b3d] dark:bg-[#0d1017]"
            >
              {(
                [
                  ['both', 'Both Hands'],
                  ['rh', 'Right Only'],
                  ['lh', 'Left Only'],
                ] as Array<[HandFilter, string]>
              ).map(([id, label]) => {
                const active = practiceSettings.handFilter === id;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onUpdatePracticeSettings({ handFilter: id })}
                    className={`min-h-[38px] whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                      active
                        ? id === 'rh'
                          ? 'bg-white text-sky-700 shadow-xs dark:bg-sky-500/20 dark:text-sky-200 dark:shadow-none'
                          : id === 'lh'
                            ? 'bg-white text-violet-700 shadow-xs dark:bg-violet-500/20 dark:text-violet-200 dark:shadow-none'
                            : 'bg-white text-slate-950 shadow-xs dark:bg-[#1c2436] dark:text-slate-100 dark:shadow-none'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Second Row: Tempo Slowdown, A-B Measure Loop, Key Guides & Inactive Hand Accompaniment */}
        <div className="mt-3.5 grid grid-cols-1 gap-3 border-t border-slate-100 pt-3.5 md:grid-cols-12 md:items-center dark:border-[#1f2636]">
          {/* Tempo Slider */}
          <div className="flex items-center gap-3 md:col-span-5">
            <label
              htmlFor="tempo-scale-slider"
              className="whitespace-nowrap text-xs font-medium text-slate-600 dark:text-slate-400"
            >
              Speed
            </label>
            <input
              id="tempo-scale-slider"
              type="range"
              min={0.4}
              max={1.25}
              step={0.05}
              value={practiceSettings.tempoScale}
              onChange={(e) =>
                onUpdatePracticeSettings({ tempoScale: parseFloat(e.target.value) })
              }
              className="studio-slider flex-1"
            />
            <button
              type="button"
              onClick={() => onUpdatePracticeSettings({ tempoScale: 1.0 })}
              title="Tap to reset speed to 100%"
              className="min-w-[96px] text-right font-mono text-xs font-semibold tabular-nums text-sky-700 hover:underline dark:text-sky-300"
            >
              {Math.round(practiceSettings.tempoScale * 100)}% ({effectiveBpm})
            </button>
          </div>

          {/* Section Range + Independent Loop Controls */}
          <div className="flex flex-wrap items-center gap-2 md:col-span-7 md:justify-end">
            <div
              role="group"
              aria-label="Playback and practice scope"
              className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-100 p-0.5 dark:border-[#232b3d] dark:bg-[#0d1017]"
            >
              <button
                type="button"
                aria-pressed={!practiceSettings.sectionEnabled}
                onClick={() => {
                  setPickingSectionStep(null);
                  onUpdatePracticeSettings({ sectionEnabled: false });
                }}
                className={`min-h-[34px] whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                  !practiceSettings.sectionEnabled
                    ? 'bg-white text-slate-950 shadow-xs dark:bg-[#1a2234] dark:text-slate-100 dark:shadow-none'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                Full Piece
              </button>
              <button
                type="button"
                aria-pressed={practiceSettings.sectionEnabled}
                onClick={() => onUpdatePracticeSettings({ sectionEnabled: true })}
                className={`min-h-[34px] whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors ${
                  practiceSettings.sectionEnabled
                    ? 'bg-white text-sky-700 shadow-xs dark:bg-sky-500/20 dark:text-sky-200 dark:shadow-none'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                Section
              </button>
            </div>

            <div className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
              <label htmlFor="loop-start-m" className="sr-only">
                Section start measure
              </label>
              <select
                id="loop-start-m"
                value={practiceSettings.loopStartMeasure}
                onChange={(e) => {
                  const nextStart = parseInt(e.target.value, 10);
                  onUpdatePracticeSettings({
                    sectionEnabled: true,
                    loopStartMeasure: nextStart,
                    loopEndMeasure: Math.max(nextStart, practiceSettings.loopEndMeasure),
                  });
                }}
                className="min-h-[38px] rounded-xl border border-slate-300 bg-white px-2.5 py-1 font-mono text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-[#2a3347] dark:bg-[#0d1017] dark:text-slate-100"
              >
                {Array.from({ length: activePiece.totalMeasures }).map((_, idx) => (
                  <option key={`ls-${idx + 1}`} value={idx + 1}>
                    M{idx + 1}
                  </option>
                ))}
              </select>
              <span aria-hidden="true">to</span>
              <label htmlFor="loop-end-m" className="sr-only">
                Section end measure
              </label>
              <select
                id="loop-end-m"
                value={practiceSettings.loopEndMeasure}
                onChange={(e) => {
                  const nextEnd = parseInt(e.target.value, 10);
                  onUpdatePracticeSettings({
                    sectionEnabled: true,
                    loopStartMeasure: Math.min(practiceSettings.loopStartMeasure, nextEnd),
                    loopEndMeasure: nextEnd,
                  });
                }}
                className="min-h-[38px] rounded-xl border border-slate-300 bg-white px-2.5 py-1 font-mono text-xs text-slate-900 focus:border-sky-500 focus:outline-none dark:border-[#2a3347] dark:bg-[#0d1017] dark:text-slate-100"
              >
                {Array.from({ length: activePiece.totalMeasures }).map((_, idx) => (
                  <option key={`le-${idx + 1}`} value={idx + 1}>
                    M{idx + 1}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              aria-pressed={pickingSectionStep !== null}
              onClick={() =>
                setPickingSectionStep((curr) => (curr ? null : 'start'))
              }
              className={`inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
                pickingSectionStep !== null
                  ? 'border-sky-500 bg-sky-600 text-white hover:bg-sky-500'
                  : 'border-slate-300 bg-white text-slate-600 hover:text-slate-900 dark:border-[#2a3347] dark:bg-[#0d1017] dark:text-slate-300'
              }`}
              title="Tap start and end measures directly on the Grand Staff"
            >
              <Crosshair className="h-3.5 w-3.5" aria-hidden="true" />
              {pickingSectionStep === 'start'
                ? 'Tap Start (A)…'
                : pickingSectionStep === 'end'
                  ? 'Tap End (B)…'
                  : 'Pick on Staff'}
            </button>

            <button
              type="button"
              aria-pressed={practiceSettings.loopEnabled}
              onClick={() =>
                onUpdatePracticeSettings({ loopEnabled: !practiceSettings.loopEnabled })
              }
              className={`inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                practiceSettings.loopEnabled
                  ? 'border-sky-500/50 bg-sky-50 text-sky-800 dark:bg-sky-500/15 dark:text-sky-200'
                  : 'border-slate-300 bg-white text-slate-600 hover:text-slate-900 dark:border-[#2a3347] dark:bg-[#0d1017] dark:text-slate-400'
              }`}
              title="Repeat the active section or piece continuously"
            >
              <Repeat className="h-3.5 w-3.5" aria-hidden="true" />
              Loop
            </button>

            {practiceSettings.handFilter !== 'both' && (
              <button
                type="button"
                aria-pressed={practiceSettings.playInactiveHand}
                onClick={() =>
                  onUpdatePracticeSettings({
                    playInactiveHand: !practiceSettings.playInactiveHand,
                  })
                }
                className={`inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
                  practiceSettings.playInactiveHand
                    ? 'border-violet-400/60 bg-violet-50 text-violet-800 dark:border-violet-500/50 dark:bg-violet-500/15 dark:text-violet-200'
                    : 'border-slate-300 bg-white text-slate-600 dark:border-[#2a3347] dark:bg-[#0d1017] dark:text-slate-400'
                }`}
                title="Automatically play the other hand softly as accompaniment"
              >
                <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                Auto {practiceSettings.handFilter === 'rh' ? 'LH' : 'RH'}
              </button>
            )}

            {activeMidiOutName && (
              <div
                role="group"
                aria-label="Audio and playback output"
                className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-100 p-0.5 dark:border-[#232b3d] dark:bg-[#0d1017]"
                title="Choose whether live playing and piece playback use your piano or Device Audio"
              >
                {(
                  [
                    ['piano', 'Piano Out'],
                    ['device', 'Device'],
                    ['both', 'Both'],
                  ] as Array<['piano' | 'device' | 'both', string]>
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={playbackTarget === id}
                    onClick={() => onChangePlaybackTarget(id)}
                    className={`min-h-[34px] whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                      playbackTarget === id
                        ? 'bg-white text-sky-700 shadow-xs dark:bg-[#1a2234] dark:text-sky-200 dark:shadow-none'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}

            <button
              type="button"
              aria-pressed={practiceSettings.showKeyGuides}
              onClick={() =>
                onUpdatePracticeSettings({ showKeyGuides: !practiceSettings.showKeyGuides })
              }
              className={`min-h-[38px] whitespace-nowrap rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
                practiceSettings.showKeyGuides
                  ? 'border-slate-300 bg-slate-100 text-slate-900 dark:border-[#2a3347] dark:bg-[#1a2234] dark:text-slate-100'
                  : 'border-slate-200 bg-white text-slate-500 dark:border-[#232b3d] dark:bg-[#0d1017] dark:text-slate-400'
              }`}
            >
              Key Guides: {practiceSettings.showKeyGuides ? 'On' : 'Off'}
            </button>
          </div>
        </div>
      </section>

      {/* 4. Focal Anchor: Live Interactive Grand Staff */}
      <GrandStaffView
        piece={activePiece}
        theme={theme}
        practiceMode={practiceSettings.mode}
        waitPolicy={practiceSettings.waitPolicy}
        handFilter={practiceSettings.handFilter}
        playheadBeat={playheadBeat}
        activeMeasure={activeMeasure}
        isPracticing={isPracticing || isPlayingPiece}
        isPracticingActive={isPracticing}
        isPlayingPiece={isPlayingPiece}
        continuousFollow={isPlayingPiece || (isPracticing && practiceSettings.mode === 'tempo')}
        playPieceLabel={playPieceLabel}
        countInBeat={countInBeat}
        liveErrorCount={liveErrors.length}
        liveStepFeedback={liveStepFeedback}
        tempoScale={practiceSettings.tempoScale}
        transposeSemitones={practiceSettings.transposeSemitones}
        sectionEnabled={practiceSettings.sectionEnabled}
        focusSectionOnly={practiceSettings.focusSectionOnly}
        loopEnabled={practiceSettings.loopEnabled}
        loopStartMeasure={practiceSettings.loopStartMeasure}
        loopEndMeasure={practiceSettings.loopEndMeasure}
        pickingSectionStep={pickingSectionStep}
        noteStatuses={noteStatuses}
        activeExpectedIds={activeExpectedIds}
        onJumpToMeasure={onJumpToMeasure}
        onPickSectionMeasure={handlePickSectionMeasure}
        onTogglePractice={() => (isPracticing ? onStopPractice(true) : onStartPractice())}
        onToggleListenPlayback={() =>
          isPlayingPiece ? onStopListenPlayback() : onStartListenPlayback()
        }
        onResetPractice={onResetPractice}
        onChangeWaitPolicy={(waitPolicy) => onUpdatePracticeSettings({ waitPolicy })}
        onChangeHandFilter={(hand) => onUpdatePracticeSettings({ handFilter: hand })}
        onToggleLoop={() =>
          onUpdatePracticeSettings({ loopEnabled: !practiceSettings.loopEnabled })
        }
        onToggleFocusSectionOnly={() =>
          onUpdatePracticeSettings({
            focusSectionOnly: !practiceSettings.focusSectionOnly,
          })
        }
        onChangeTempoScale={(scale) => onUpdatePracticeSettings({ tempoScale: scale })}
        onChangeTranspose={(semitones) =>
          onUpdatePracticeSettings({ transposeSemitones: semitones })
        }
        onUpdateNote={onUpdateNote}
        onDeleteNote={onDeleteNote}
        onAuditionNote={onAuditionNote}
      />

      {/* 5. Synchronized 88-Key Guided Piano Stage */}
      <PianoRoll
        keyboardState={keyboardState}
        showWaterfall={showWaterfall}
        keyboardZoom={keyboardZoom}
        theme={theme}
        guideState={pianoGuideState}
        onToggleWaterfall={onToggleWaterfall}
        onToggleKeyboardZoom={onToggleKeyboardZoom}
        onNoteOn={onNoteOn}
        onNoteOff={onNoteOff}
      />

      {/* 6. Post-Run Error Breakdown & Practice History */}
      <TrainingReportPanel
        lastRunReport={lastRunReport}
        liveErrors={liveErrors}
        isPracticing={isPracticing}
        pieceHistory={pieceHistory}
        onLoopProblemMeasures={onLoopProblemMeasures}
        onClearHistory={onClearHistory}
      />
    </div>
  );
}
