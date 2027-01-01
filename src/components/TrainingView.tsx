import { LibraryReferencePlayer, type LibraryReferenceAudio } from './LibraryReferencePlayer';
import { GuidedPracticePanel, type GuidedPracticeTransport } from './GuidedPracticePanel';
import { ScoreLibrary, type ScoreLibraryControls } from './ScoreLibrary';
import { PracticeNavigationControls, type PracticeNavigationProps } from './PracticeNavigationControls';
import { isAndroidShell, isIosShell, keepScreenAwake } from '../platform/capacitorEnvironment';
import type { OfflineStudioFile } from '../platform/offlineStudioFiles';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Eye,
  EyeOff,
  Loader2,
  Play,
  Repeat,
  Square,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import type { KeyboardVisualState, KeyboardZoomMode, ThemeMode } from '../types/midi';
import type {
  FingerNumber,
  HandFilter,
  LiveStepFeedback,
  NoteGradeStatus,
  PianoGuideState,
  PracticeRunRecord,
  PracticeMeasureSummary,
  PracticeSettings,
  ScoreNote,
  TrainingError,
  TrainingPiece,
  WaitPolicy,
} from '../types/training';
import type { PdfDocumentHandle } from '../utils/pdfSheetRenderer';
import { midiToNoteName } from '../utils/midiProtocol';
import { createLibraryEntry, parseLibraryFile, type ParsedScoreFile } from '../utils/scoreLibraryFiles';
import { metadataForScore } from '../utils/scoreLibraryMetadata';
import type { ScoreFileAttachment, ScoreLibraryEntry } from '../types/scoreLibrary';
import { GrandStaffView, type StandScoreReader } from './GrandStaffView';
import { PracticeProgressPanel, type MeasureReview } from './PracticeProgressPanel';
import { PracticeKeyboardGuide } from './PracticeKeyboardGuide';
import { PracticeToolbar } from './PracticeToolbar';
import { MusicStand, type MusicStandProps } from './MusicStand';
import type { TurnDirection } from '../utils/standPageTurns';
import { beatInMeasure, measureTiming } from '../utils/scoreTimeline';
import { useStandFollow } from '../hooks/useStandFollow';
import { useStandInk, type StandInkStore } from '../hooks/useStandInk';
import { referenceDocumentId } from '../types/standInk';
import { StandInkControls } from './StandInkControls';
import { StandInkLayer } from './StandInkLayer';
import { PianoRoll } from './PianoRoll';
import { TrainingReportPanel } from './TrainingReportPanel';

type StandDocument = 'score' | 'reference';

interface TrainingViewProps {
  referenceAudio: LibraryReferenceAudio;
  configureGuidedPractice: GuidedPracticeTransport['configure'];
  restoreManualPractice: GuidedPracticeTransport['restore'];
  keyboardTranspose: number;
  annotationStorage: StandInkStore;
  hasStandMidi: boolean;
  hasStandKeyboard: boolean;
  standMetronome: NonNullable<MusicStandProps['metronome']>;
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
  library: ScoreLibraryControls;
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
  practiceHistory: PracticeRunRecord[];
  pianoGuideState: PianoGuideState;
  onEnableAudio: () => void;
  onChangePlaybackTarget: (target: 'piano' | 'device' | 'both') => void;
  onSelectPiece: (pieceId: string) => void;
  onUpdatePracticeSettings: (partial: Partial<PracticeSettings>) => void;
  onUpdateNote: (
    noteId: string,
    partial: Partial<Pick<ScoreNote, 'midi' | 'hand' | 'durationBeats'>>
  ) => void;
  onDeleteNote: (noteId: string) => void;
  onSetFingering: (noteId: string, finger: FingerNumber | null) => void;
  onUndoScoreEdit: () => void;
  onRestoreScore: () => void;
  onUpdatePieceBpm: (bpm: number) => void;
  onStartListenPlayback: (fromMeasure?: number) => void;
  onStopListenPlayback: () => void;
  onStartPractice: (fromMeasure?: number) => void;
  onStopPractice: (saveReport?: boolean) => void;
  navigation: PracticeNavigationProps;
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

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(typeof reader.result === 'string' ? reader.result : '');
    };
    reader.onerror = () => reject(new Error('Failed to read uploaded file.'));
    reader.readAsDataURL(file);
  });
}

const noGradeStatuses: Record<string, NoteGradeStatus> = {};
const noGradeTargets = new Set<string>();

export function TrainingView({
  referenceAudio,
  configureGuidedPractice,
  restoreManualPractice,
  keyboardTranspose,
  annotationStorage,
  hasStandMidi,
  hasStandKeyboard,
  standMetronome,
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
  library,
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
  practiceHistory,
  pianoGuideState,
  onEnableAudio,
  onChangePlaybackTarget,
  onSelectPiece,
  onUpdatePracticeSettings,
  onUpdateNote,
  onDeleteNote,
  onSetFingering,
  onUndoScoreEdit,
  onRestoreScore,
  onUpdatePieceBpm,
  onStartListenPlayback,
  onStopListenPlayback,
  onStartPractice,
  onStopPractice,
  navigation,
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
  const pdfDocRef = useRef<PdfDocumentHandle | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isLoadingFile, setIsLoadingFile] = useState(false);
  const [loadStatus, setLoadStatus] = useState<string>('');
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [stand, setStand] = useState<StandDocument | null>(null);
  const [standIntent, setStandIntent] = useState<StandDocument | null>(null);
  const [standMeasure, setStandMeasure] = useState(1);
  const [standZoom, setStandZoom] = useState(1);
  const [standNextAvailable, setStandNextAvailable] = useState(false);
  const [autoFollow, setAutoFollow] = useState(false);
  const [referenceInkId, setReferenceInkId] = useState('');
  const ink = useStandInk(annotationStorage, stand === 'reference' ? referenceInkId : activePiece.id);
  const [guidedActive, setGuidedActive] = useState(false);
  const [showHeatmap, setShowHeatmap] = useState(false);
  const [heatmapMeasures, setHeatmapMeasures] = useState<PracticeMeasureSummary[]>([]);
  const [measureReview, setMeasureReview] = useState<MeasureReview | null>(null);
  useEffect(() => setMeasureReview(null), [activePiece.id]);
  const [showKeyboard, setShowKeyboard] = useState(true);
  const standReader = useRef<StandScoreReader | null>(null);
  const standTrigger = useRef<HTMLButtonElement>(null);
  const standConfirmation = useRef<HTMLDialogElement>(null);
  const pausedForStand = useRef(false);
  const standTransport = useRef({ isPracticing, isPlayingPiece, activeMeasure, navigation });
  standTransport.current = { isPracticing, isPlayingPiece, activeMeasure, navigation };
  const canFollow = stand === 'score' && hasStandKeyboard && activePiece.notes.length > 0;
  const following = canFollow && autoFollow && !ink.editing;
  const standFollow = useStandFollow({
    enabled: following,
    piece: activePiece,
    transpose: practiceSettings.transposeSemitones,
    measure: standMeasure,
    onAdvance: setStandMeasure,
  });
  const hasFollowCursor = Boolean(standFollow.cursor);
  const standSheet = useMemo(() => stand === 'score'
    ? { zoom: standZoom, reader: standReader, onNextAvailable: setStandNextAvailable, followCursor: hasFollowCursor }
    : undefined, [stand, standZoom, hasFollowCursor]);

  function setReadingMeasure(measure: number) {
    setStandMeasure(measure);
    if (following) standFollow.reset(measure);
  }

  const [midiReference, setMidiReference] = useState<ScoreFileAttachment | null>(null);
  useEffect(() => {
    if (midiReference && (library.pendingFiles.has(midiReference.id) ||
      !library.entries.some(entry => entry.files.some(file => file.id === midiReference.id && !file.removed)))) {
      setMidiReference(null);
    }
  }, [library.entries, library.pendingFiles, midiReference]);
  const [referenceSheetUrl, setReferenceSheetUrl] = useState<string | null>(null);
  const [referenceSheetLabel, setReferenceSheetLabel] = useState<string>('');
  const [pdfFileName, setPdfFileName] = useState<string>('');
  const [pdfPageNumber, setPdfPageNumber] = useState<number>(1);
  const [pdfPageCount, setPdfPageCount] = useState<number>(0);
  const [isTurningPdfPage, setIsTurningPdfPage] = useState<boolean>(false);
  const [showReferenceSheet, setShowReferenceSheet] = useState(false);
  const [keepReferenceAwake, setKeepReferenceAwake] = useState(false);
  const [offlineFiles, setOfflineFiles] = useState<OfflineStudioFile[]>([]);
  const iosFiles = isIosShell();
  const availableOfflineFiles = offlineFiles.filter((file) =>
    !file.pieceId || library.scores.some((piece) => piece.id === file.pieceId)
  );
  const [phoneLayout, setPhoneLayout] = useState(() => matchMedia('(max-width: 639px)').matches);
  const phoneTransportRef = useRef<HTMLElement>(null);
  const compactPractice = phoneLayout && isPracticing;

  function enterStand(document: StandDocument, savePartial?: boolean) {
    const transport = standTransport.current;
    if (transport.isPracticing && savePartial === undefined) {
      pausedForStand.current = !transport.navigation.isPaused;
      if (pausedForStand.current) transport.navigation.onTogglePause();
      setStandIntent(document);
      return;
    }
    pausedForStand.current = false;
    if (transport.isPracticing) onStopPractice(savePartial);
    if (transport.isPlayingPiece) onStopListenPlayback();
    if (document === 'score') setStandMeasure(Math.max(1, transport.activeMeasure));
    setPickingSectionStep(null);
    setStandIntent(null);
    setStand(document);
  }

  function cancelStand() {
    setStandIntent(null);
    const { navigation: currentNavigation, isPracticing: active } = standTransport.current;
    if (pausedForStand.current && active && currentNavigation.isPaused) currentNavigation.onTogglePause();
    pausedForStand.current = false;
  }

  useEffect(() => {
    const dialog = standConfirmation.current;
    if (!dialog || !standIntent) return;
    dialog.showModal();
    return () => { if (dialog.open) dialog.close(); };
  }, [standIntent]);

  function leaveStand(beside = false) {
    if (stand === 'score') onJumpToMeasure(standMeasure);
    if (stand === 'reference') {
      setShowReferenceSheet(beside);
    }
    setStand(null);
    setAutoFollow(false);
    ink.setEditing(false);
    requestAnimationFrame(() => standTrigger.current?.focus());
  }

  useEffect(() => {
    if (!iosFiles) return;
    let current = true;
    void import('../platform/offlineStudioFiles').then(({ listOfflineStudioFiles }) =>
      listOfflineStudioFiles().then((files) => { if (current) setOfflineFiles(files); })
    ).catch(() => {});
    return () => { current = false; };
  }, [iosFiles]);

  useEffect(() => {
    const query = matchMedia('(max-width: 639px)');
    const update = () => setPhoneLayout(query.matches);
    query.addEventListener('change', update);
    update();
    return () => query.removeEventListener('change', update);
  }, []);

  useLayoutEffect(() => {
    if (compactPractice) phoneTransportRef.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }, [compactPractice]);

  const [pickingSectionStep, setPickingSectionStep] = useState<'start' | 'end' | null>(null);

  const destroyActivePdfDoc = useCallback(() => {
    const doc = pdfDocRef.current;
    pdfDocRef.current = null;
    if (doc) {
      void doc.destroy();
    }
    setPdfFileName('');
    setPdfPageNumber(1);
    setPdfPageCount(0);
  }, []);

  useEffect(() => {
    return () => {
      const doc = pdfDocRef.current;
      pdfDocRef.current = null;
      if (doc) {
        void doc.destroy();
      }
    };
  }, []);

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

  const handleTurnPdfPage = async (nextPage: number) => {
    const handle = pdfDocRef.current;
    if (!handle || pdfPageCount < 1) return;
    const clamped = Math.max(1, Math.min(pdfPageCount, nextPage));
    if (clamped === pdfPageNumber) return;
    setIsTurningPdfPage(true);
    try {
      const { renderPdfPageHighRes } = await import('../utils/pdfSheetRenderer');
      const rendered = await renderPdfPageHighRes(handle.doc, clamped);
      if (pdfDocRef.current !== handle) return;
      setPdfPageNumber(clamped);
      setReferenceSheetUrl(rendered.dataUrl);
      setReferenceSheetLabel(`${pdfFileName} · Page ${clamped} of ${pdfPageCount}`);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Unable to render this PDF page.');
    } finally {
      setIsTurningPdfPage(false);
    }
  };

  const handleCloseReferenceSheet = () => {
    setShowReferenceSheet(false);
    setReferenceSheetUrl(null);
    setReferenceSheetLabel('');
    setReferenceInkId('');
    destroyActivePdfDoc();
  };

  useEffect(() => {
    if (!showReferenceSheet) return;
    let lock: Awaited<ReturnType<typeof keepScreenAwake>> = null;
    let request = 0;
    const updateWakeLock = async () => {
      const version = ++request;
      if (!keepReferenceAwake || document.hidden) {
        void lock?.release().catch(() => {});
        lock = null;
        return;
      }
      if (lock && !lock.released) return;
      const acquired = await keepScreenAwake();
      if (version === request) lock = acquired;
      else void acquired?.release().catch(() => {});
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      setShowReferenceSheet(false);
    };
    document.addEventListener('visibilitychange', updateWakeLock);
    document.addEventListener('keydown', closeOnEscape);
    void updateWakeLock();
    return () => {
      request++;
      document.removeEventListener('visibilitychange', updateWakeLock);
      document.removeEventListener('keydown', closeOnEscape);
      void lock?.release().catch(() => {});
    };
  }, [keepReferenceAwake, showReferenceSheet]);

  const [duplicateUpload, setDuplicateUpload] = useState<{ parsed: ParsedScoreFile; entry: ScoreLibraryEntry } | null>(null);

  async function importQuickScore(parsed: ParsedScoreFile, file?: File, offline?: OfflineStudioFile) {
    const entry = createLibraryEntry(metadataForScore(parsed.score), parsed, []);
    if (!await library.save(entry, parsed.rawXml, false, true)) {
      throw new Error('The score could not be saved. The existing library is still available.');
    }
    if (file && iosFiles && !offline) {
      try {
        const { storeOfflineStudioFile } = await import('../platform/offlineStudioFiles');
        const copied = await storeOfflineStudioFile(file, parsed.score.id);
        setOfflineFiles(previous => [copied, ...previous.filter(item => item.id !== copied.id)]);
      } catch {
        onNotify('The library saved this score. The additional offline copy was unavailable.');
      }
    }
    setDuplicateUpload(null);
    handleCloseReferenceSheet();
    onNotify(`Loaded "${parsed.score.title}" (${parsed.score.notes.length} notes)`);
  }

  const handleIncomingFile = async (source: File, offline?: OfflineStudioFile) => {
    setUploadError(null);
    const lower = source.name.toLowerCase();
    const saveCopy = async (file: File, pieceId?: string) => {
      if (!iosFiles || (offline && offline.pieceId === pieceId)) return;
      const { storeOfflineStudioFile } = await import('../platform/offlineStudioFiles');
      const copied = await storeOfflineStudioFile(file, pieceId, offline?.id);
      setOfflineFiles((previous) => [copied, ...previous.filter((entry) => entry.id !== copied.id)]);
    };

    try {
      if (iosFiles) {
        setIsLoadingFile(true);
        setLoadStatus('Reading the selected file…');
      }
      const file = iosFiles && !offline
        ? new File([await source.arrayBuffer()], source.name, { type: source.type, lastModified: source.lastModified })
        : source;
      if (/\.(mxl|musicxml|xml|mid|midi)$/.test(lower)) {
        if (!library.ready) throw new Error('Wait for the score library to finish opening.');
        setIsLoadingFile(true);
        setLoadStatus('Reading the score…');
        const parsed = await parseLibraryFile(file);
        const duplicate = parsed.attachment.digest && library.entries.find(entry =>
          entry.files.some(attachment => !attachment.removed && attachment.digest === parsed.attachment.digest));
        if (duplicate) {
          setDuplicateUpload({ parsed, entry: duplicate });
          return;
        }
        await importQuickScore(parsed, file, offline);
        return;
      }

      // 4. PDF Sheet Music — Lazy-load pdfjs-dist locally for the Reference Sheet Viewer
      if (lower.endsWith('.pdf') || file.type === 'application/pdf') {
        setIsLoadingFile(true);
        setLoadStatus('Opening PDF on reference stand…');
        const { loadPdfDocument, renderPdfPageHighRes } = await import(
          '../utils/pdfSheetRenderer'
        );
        const loaded = await loadPdfDocument(file);
        let page1;
        try {
          const [rendered, annotationId] = await Promise.all([
            renderPdfPageHighRes(loaded.handle.doc, 1), referenceDocumentId(file),
          ]);
          page1 = rendered;
          await saveCopy(file);
          setReferenceInkId(annotationId);
        } catch (error) {
          void loaded.handle.destroy();
          throw error;
        }
        destroyActivePdfDoc();
        pdfDocRef.current = loaded.handle;
        setPdfFileName(file.name);
        setPdfPageCount(loaded.pageCount);
        setPdfPageNumber(1);
        setReferenceSheetUrl(page1.dataUrl);
        setReferenceSheetLabel(`${file.name} · Page 1 of ${loaded.pageCount}`);
        enterStand('reference');

        return;
      }

      // 5. Sheet Image (.png / .jpg / .webp) — Reference Sheet Viewer
      if (
        file.type === 'image/png' ||
        file.type === 'image/jpeg' ||
        file.type === 'image/webp' ||
        lower.endsWith('.png') ||
        lower.endsWith('.jpg') ||
        lower.endsWith('.jpeg') ||
        lower.endsWith('.webp')
      ) {
        setIsLoadingFile(true);
        setLoadStatus('Opening sheet image on reference stand…');
        const [dataUrl, annotationId] = await Promise.all([readFileAsDataUrl(file), referenceDocumentId(file)]);
        await saveCopy(file);
        setReferenceInkId(annotationId);
        destroyActivePdfDoc();
        setReferenceSheetUrl(dataUrl);
        setReferenceSheetLabel(file.name);
        enterStand('reference');

        return;
      }

      setUploadError(
        'Unsupported format. Upload .mxl, .musicxml, .xml, .mid for grading, or .pdf/.png/.jpg/.webp for the reference stand.'
      );
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Unable to process this sheet file.');
    } finally {
      setIsLoadingFile(false);
      setLoadStatus('');
    }
  };

  const reopenOfflineFile = async (entry: OfflineStudioFile) => {
    const score = library.scores.find((piece) => piece.id === entry.pieceId);
    if (score && !score.archivedAt) {
      handleCloseReferenceSheet();
      onSelectPiece(score.id);
      return;
    }
    if (score) {
      setUploadError('Restore the archived score in the score library to open it.');
      return;
    }
    try {
      const { openOfflineStudioFile } = await import('../platform/offlineStudioFiles');
      await handleIncomingFile(await openOfflineStudioFile(entry), entry);
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : 'Unable to reopen this file.');
    }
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
  const tempoBeat = Math.floor(beatInMeasure(activePiece, playheadBeat) + 1e-7);
  const tempoTargets = compactPractice && practiceSettings.mode === 'tempo'
    ? [...new Set([...pianoGuideState.expectedRh, ...pianoGuideState.expectedLh])].map(midiToNoteName)
    : [];

  const practiceButton = (
    <button
      type="button"
      onClick={() => (isPracticing ? onStopPractice(true) : onStartPractice())}
      className={`inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap rounded-xl border px-4 py-2 text-sm font-semibold text-white transition-colors ${
        isPracticing
          ? 'border-rose-500 bg-rose-600 hover:bg-rose-500'
          : 'border-emerald-600 bg-emerald-600 hover:bg-emerald-500'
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
  );

  const staff = (
      <GrandStaffView
        reading={standSheet}
        standInk={standSheet ? ink : undefined}
        heatmap={showHeatmap ? heatmapMeasures : undefined}
        reviewMeasure={measureReview?.measure}
        piece={activePiece}
        compactPractice={compactPractice}
        theme={theme}
        practiceMode={practiceSettings.mode}
        waitPolicy={practiceSettings.waitPolicy}
        handFilter={standSheet ? 'both' : practiceSettings.handFilter}
        playheadBeat={standSheet ? standFollow.cursor?.beat ?? measureTiming(activePiece, standMeasure).startBeat : playheadBeat}
        activeMeasure={standSheet ? standMeasure : activeMeasure}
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
        sectionEnabled={!standSheet && practiceSettings.sectionEnabled}
        focusSectionOnly={!standSheet && practiceSettings.focusSectionOnly}
        loopEnabled={practiceSettings.loopEnabled}
        loopStartMeasure={practiceSettings.loopStartMeasure}
        loopEndMeasure={practiceSettings.loopEndMeasure}
        pickingSectionStep={pickingSectionStep}
        noteStatuses={standSheet ? noGradeStatuses : noteStatuses}
        activeExpectedIds={standSheet ? noGradeTargets : activeExpectedIds}
        onJumpToMeasure={standSheet ? setReadingMeasure : onJumpToMeasure}
        onPickSectionMeasure={handlePickSectionMeasure}
        onTogglePractice={() => (isPracticing ? onStopPractice(true) : onStartPractice())}
        onToggleListenPlayback={() =>
          isPlayingPiece ? onStopListenPlayback() : onStartListenPlayback()
        }
        navigation={navigation}
        onChangePracticeMode={(mode) => onUpdatePracticeSettings({ mode })}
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
        onSetFingering={onSetFingering}
        onUndoScoreEdit={onUndoScoreEdit}
        onRestoreScore={onRestoreScore}
        onAuditionNote={onAuditionNote}
      />
  );

  if (stand) {
    const readingReference = stand === 'reference';
    const hasTurns = readingReference ? pdfPageCount > 1 : activePiece.totalMeasures > 1;
    const previous = readingReference ? pdfPageNumber > 1 : standMeasure > 1;
    const next = readingReference ? pdfPageNumber < pdfPageCount : standNextAvailable;
    const turn = (direction: TurnDirection) => {
      if (ink.drawing.current) return;
      if ((direction < 0 && !previous) || (direction > 0 && !next)) return;
      if (readingReference) {
        if (!isTurningPdfPage) void handleTurnPdfPage(pdfPageNumber + direction);
      } else {
        standReader.current?.turn(direction);
      }
    };
    return (
      <MusicStand
        title={readingReference ? pdfFileName || referenceSheetLabel : activePiece.title}
        position={readingReference ? `Page ${pdfPageNumber} of ${pdfPageCount}` : `Measure ${standMeasure} of ${activePiece.totalMeasures}`}
        referencePage={readingReference ? pdfPageNumber : undefined}
        zoom={standZoom}
        onZoom={zoom => { if (!ink.drawing.current) setStandZoom(zoom); }}
        canTurn={{ previous: previous && !isTurningPdfPage, next: next && !isTurningPdfPage }}
        hasTurns={hasTurns}
        hasMidiInput={hasStandMidi}
        onTurn={turn}

        onExit={() => { if (!ink.drawing.current) leaveStand(); }}
        drawMode={ink.editing}
        onToggleInk={ink.toggleEditing}
        drawing={ink.drawing}
        follow={{
          enabled: following,
          available: canFollow && !ink.editing,
          onToggle: setAutoFollow,
          status: ink.editing ? 'Auto Follow is paused during annotation editing.'
            : readingReference ? 'Auto Follow requires a score with notes.'
            : !hasStandKeyboard ? 'Connect a MIDI keyboard to follow your playing.'
            : !activePiece.notes.length ? 'There are no notes to follow in this score.'
            : !following ? ''
            : standFollow.status === 'uncertain' ? 'Position uncertain. Tap a measure to resync.'
            : standFollow.status === 'complete' ? 'End of score'
            : standFollow.status === 'following' ? 'Following MIDI' : 'Play from the selected measure.',
        }}
        metronome={readingReference ? undefined : standMetronome}
        secondaryActions={
          <>
            <StandInkControls ink={ink} missing={readingReference ? 0 : ink.strokes.filter(stroke =>
              stroke.anchor.kind === 'measure' && stroke.anchor.number > activePiece.totalMeasures).length} />
            {readingReference && (
              <button type="button" className="min-h-11 text-left underline" onClick={() => leaveStand(true)}>
                Use beside current score
              </button>
            )}
          </>
        }
      >
        {readingReference ? (
          <div aria-label="Original uploaded sheet reference view" className="h-full">
            <p className="sr-only">Ungraded reference</p>
            {isTurningPdfPage && <span role="status" className="sr-only">Rendering page…</span>}
            {uploadError && <p role="alert" className="text-rose-700 dark:text-rose-300">{uploadError}</p>}
            {referenceSheetUrl && (
              <div className="relative mx-auto" style={{ width: `${standZoom * 100}%` }}>
                <img src={referenceSheetUrl} alt={referenceSheetLabel}
                  className="block w-full select-none object-contain"
                  draggable={false}
                />
                <StandInkLayer key={pdfPageNumber} ink={ink} anchor={{ kind: 'page', number: pdfPageNumber }} />
              </div>
            )}
          </div>
        ) : staff}
      </MusicStand>
    );
  }

  return (
    <div className={`flex min-w-0 flex-col ${compactPractice ? 'gap-2' : 'gap-4 sm:gap-5'}`}>
      {standIntent && (
        <dialog
          className="fixed m-auto w-[min(90vw,28rem)] rounded-xl border border-slate-300 bg-white p-4 text-slate-900 shadow-lg backdrop:bg-slate-950/65 dark:border-slate-600 dark:bg-[#11151e] dark:text-slate-100"
          ref={standConfirmation}
          aria-labelledby="stand-confirm-heading"
          onCancel={(event) => { event.preventDefault(); cancelStand(); }}
        >
          <h2 id="stand-confirm-heading" className="text-base font-semibold">Open Music Stand?</h2>
          <p className="mt-1 text-sm">Save the current practice attempt or discard it before switching to reading.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className="min-h-11 rounded-lg border border-slate-300 px-3" onClick={() => enterStand(standIntent, true)}>Save partial</button>
            <button type="button" className="min-h-11 rounded-lg border border-slate-300 px-3" onClick={() => enterStand(standIntent, false)}>Discard attempt</button>
            <button type="button" className="min-h-11 px-2 underline" onClick={cancelStand}>Cancel</button>
          </div>
        </dialog>
      )}
      {phoneLayout && !guidedActive && (
        <section
          ref={phoneTransportRef}
          aria-label="Phone practice controls"
          className={`flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-2 dark:border-[#232b3d] dark:bg-[#11151e] ${
            compactPractice ? 'z-20 scroll-mt-14 sticky top-14' : ''
          }`}
        >
          {practiceButton}
          {compactPractice && (
            <>
              <button
                type="button"
                onClick={navigation.onTogglePause}
                className="min-h-11 rounded-lg border border-slate-300 px-2 text-sm dark:border-[#323b4e]"
              >
                {navigation.isPaused ? 'Resume' : 'Pause'}
              </button>
              <button type="button" onClick={() => enterStand('score')} className="min-h-11 rounded-lg border border-slate-300 px-2 text-sm dark:border-[#323b4e]">
                Music Stand
              </button>
              <span className="text-xs font-medium tabular-nums" role="status">
                {countInBeat > 0 ? `Count-in: ${countInBeat}` : practiceSettings.mode === 'tempo' ? `Measure ${activeMeasure} · Beat ${tempoBeat}` : `M${activeMeasure}`}
              </span>
              <div className="min-w-0 basis-full break-words text-xs">
                <span className="font-medium">{activePiece.title}</span>
                {tempoTargets.length > 0 && (
                  <span className="block">Next: {tempoTargets.join(' ')}</span>
                )}
              </div>
            </>
          )}
        </section>
      )}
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
        hidden={compactPractice || guidedActive}
        className={`min-w-0 rounded-2xl border bg-white p-4 shadow-xs transition-colors sm:p-5 dark:bg-[#11151e] dark:shadow-none ${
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
              className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-900 focus:border-sky-500 focus:outline-none sm:max-w-md dark:border-[#2a3347] dark:bg-[#0d1017] dark:text-slate-100"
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


          </div>

          <button
            ref={standTrigger}
            type="button"
            onClick={() => enterStand('score')}
            className="min-h-11 rounded-xl border border-sky-500/50 px-3 text-sm font-semibold text-sky-800 dark:text-sky-200"
          >
            Music Stand
          </button>

          {/* Upload Sheet & Reference Viewer Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept={isAndroidShell() ? undefined : '.mxl,.musicxml,.xml,.mid,.midi,.pdf,.png,.jpg,.jpeg,.webp'}
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleIncomingFile(file);
                e.currentTarget.value = '';
              }}
            />

            <button
              type="button"
              disabled={isLoadingFile || !library.ready}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap rounded-xl border border-sky-600 bg-sky-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-sky-500 disabled:opacity-60 sm:text-sm"
            >
              {isLoadingFile ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Upload className="h-4 w-4" aria-hidden="true" />
              )}
              {isLoadingFile ? 'Loading…' : iosFiles ? 'Import from Files' : 'Upload Sheet'}
            </button>

            {referenceSheetUrl && (
              <button
                type="button"
                onClick={() => showReferenceSheet ? setShowReferenceSheet(false) : enterStand('reference')}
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

        <div className="mt-2 grid min-w-0 items-start gap-2 sm:grid-cols-3">
          <details className="text-sm">
            <summary className="min-h-11 cursor-pointer py-2 font-semibold">Piece details</summary>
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
              {activePiece.analysisNotes}
            </p>

          </details>
          <details className="text-sm">
            <summary className="min-h-11 cursor-pointer py-2">Supported sheet formats</summary>
            <p>MusicXML, MXL, and MIDI support interactive grading. PDFs and images open in Music Stand.</p>
          </details>
          <ScoreLibrary
            {...library}
            activePieceId={activePiece.id}
            reference={setMidiReference}
          />
        </div>

        <PracticeKeyboardGuide notes={activePiece.notes} studioTranspose={keyboardTranspose} settings={practiceSettings} />

        {/* Live File Loading Banner */}
        {isLoadingFile && loadStatus && (
          <div className="mt-3 flex items-center gap-2.5 rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-xs font-medium text-sky-900 dark:border-sky-500/40 dark:bg-sky-500/10 dark:text-sky-200">
            <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
            <span>{loadStatus}</span>
          </div>
        )}

        {iosFiles && availableOfflineFiles.length > 0 && (
          <details className="mt-3 text-sm">
            <summary className="cursor-pointer font-semibold">Offline files</summary>
            <ul className="mt-1">
              {availableOfflineFiles.map((entry) => (
                <li key={entry.id}>
                  <button
                    type="button"
                    disabled={isLoadingFile}
                    onClick={() => void reopenOfflineFile(entry)}
                    className="min-h-11 max-w-full break-words text-left underline disabled:opacity-60"
                  >
                    {entry.name}
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}

        {duplicateUpload && (
          <div className="mt-3 grid gap-2 rounded-lg border border-sky-400 p-3 text-sm">
            <p>This file already appears in {duplicateUpload.entry.title}.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="min-h-11 underline" onClick={() => {
                library.open(duplicateUpload.entry.activeVersionId, false);
                setDuplicateUpload(null);
              }}>Open matching piece</button>
              <button type="button" className="min-h-11 underline" onClick={async () => {
                const { entry, parsed } = duplicateUpload;
                const next = { ...entry, files: [...entry.files, {
                  ...parsed.attachment, role: parsed.attachment.format === 'midi' ? 'reference' as const : 'attachment' as const,
                }] };
                if (await library.save(next, undefined, true, false)) setDuplicateUpload(null);
                else setUploadError('Could not attach the file.');
              }}>Attach to matching piece</button>
              <button type="button" className="min-h-11 underline" onClick={() => {
                void importQuickScore(duplicateUpload.parsed).catch(error => setUploadError(error.message));
              }}>Keep a separate piece</button>
              <button type="button" className="min-h-11 underline" onClick={() => setDuplicateUpload(null)}>Cancel import</button>
            </div>
          </div>
        )}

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

      {midiReference && !guidedActive && (
        <LibraryReferencePlayer key={midiReference.id} file={midiReference} audio={referenceAudio}
          onClose={() => setMidiReference(null)} />
      )}

      <GuidedPracticePanel
        settings={practiceSettings}
        activeMeasure={activeMeasure}
        totalMeasures={activePiece.totalMeasures}
        history={pieceHistory}
        lastPass={lastRunReport}
        isPracticing={isPracticing}
        isListening={isPlayingPiece}
        isPaused={navigation.isPaused}
        countInBeat={countInBeat}
        beat={tempoBeat}
        onActive={setGuidedActive}
        transport={{
          configure: configureGuidedPractice,
          restore: restoreManualPractice,
          practice: onStartPractice,
          stopPractice: onStopPractice,
          listen: onStartListenPlayback,
          stopListening: onStopListenPlayback,
          pause: navigation.onTogglePause,
        }}
      />

      {/* 2. Reference Original PDF / Image Viewer */}
      {showReferenceSheet && referenceSheetUrl && (
        <section
          aria-label="Original uploaded sheet reference view"
          className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs sm:p-4 dark:border-[#232b3d] dark:bg-[#11151e] dark:shadow-none"
        >
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              Ungraded reference · {referenceSheetLabel}
            </span>

            <div className="flex flex-wrap items-center gap-2">
              {pdfPageCount > 1 && (
                <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-[#2a3347] dark:bg-[#0d1017]">
                  <button
                    type="button"
                    disabled={isTurningPdfPage || pdfPageNumber <= 1}
                    onClick={() => void handleTurnPdfPage(pdfPageNumber - 1)}
                    aria-label="Previous PDF page"
                    className="inline-flex min-h-[32px] min-w-[32px] items-center justify-center rounded-md text-slate-600 hover:bg-white hover:text-slate-900 disabled:opacity-35 dark:text-slate-300 dark:hover:bg-[#1a2233]"
                  >
                    <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <span className="px-2 font-mono text-[11px] font-medium tabular-nums text-slate-700 dark:text-slate-200">
                    Page {pdfPageNumber} of {pdfPageCount}
                  </span>
                  <button
                    type="button"
                    disabled={isTurningPdfPage || pdfPageNumber >= pdfPageCount}
                    onClick={() => void handleTurnPdfPage(pdfPageNumber + 1)}
                    aria-label="Next PDF page"
                    className="inline-flex min-h-[32px] min-w-[32px] items-center justify-center rounded-md text-slate-600 hover:bg-white hover:text-slate-900 disabled:opacity-35 dark:text-slate-300 dark:hover:bg-[#1a2233]"
                  >
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => setShowReferenceSheet(false)}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
              >
                <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                Hide
              </button>

              <button
                type="button"
                onClick={handleCloseReferenceSheet}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2 text-xs font-medium text-rose-600 hover:text-rose-800 dark:text-rose-400 dark:hover:text-rose-300"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                Close
              </button>
            </div>
          </div>

          <button type="button" onClick={() => enterStand('reference')} className="mr-4 min-h-11 text-sm underline">
            View only
          </button>
          <label className="inline-flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={keepReferenceAwake} onChange={(event) => setKeepReferenceAwake(event.target.checked)} />
            Keep screen awake
          </label>
          <p role="status" className="mb-2 text-xs text-slate-600 dark:text-slate-300">
            Grading uses {activePiece.title}.
          </p>

          <div className="studio-scroll relative max-h-96 overflow-auto rounded-xl border border-slate-200 bg-white p-2 dark:border-[#1f2636]">
            {isTurningPdfPage && (
              <div className="absolute inset-0 flex items-center justify-center bg-white/75 text-xs font-medium text-slate-700">
                <Loader2 className="mr-2 h-4 w-4 animate-spin text-sky-600" aria-hidden="true" />
                Rendering page…
              </div>
            )}
            <img
              src={referenceSheetUrl}
              alt={referenceSheetLabel || 'Uploaded music sheet'}
              className="mx-auto max-w-full rounded object-contain"
            />
          </div>
        </section>
      )}

      <div className="contents">
      {/* 3. Practice Transport, Mode, Hand Isolation, Tempo & A-B Loop Controls */}
      <section
        aria-label="Practice mode, tempo, hand isolation, and A-B loop controls"
        hidden={compactPractice || guidedActive}
        className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5 dark:border-[#232b3d] dark:bg-[#11151e] dark:shadow-none"
      >
        <div className="flex flex-col gap-3.5 lg:flex-row lg:items-center lg:justify-between">
          {showReferenceSheet && (
            <p className="text-sm">
              <strong>Graded score</strong> · {activePiece.title}
            </p>
          )}
          {/* Primary Start Practice / Play Piece / Reset Actions */}
          <div className="flex flex-wrap items-center gap-2">
            {!phoneLayout && practiceButton}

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

          <PracticeNavigationControls
            {...navigation}
            active={isPracticing || isPlayingPiece}
            activeMeasure={activeMeasure}
            totalMeasures={practiceSettings.sectionEnabled ? practiceSettings.loopEndMeasure : activePiece.totalMeasures}
            piece={activePiece}
            onJumpToMeasure={onJumpToMeasure}
          />

          {practiceSettings.mode === 'wait' && (
            <p className="text-xs text-slate-700 dark:text-slate-300">
              {practiceSettings.waitPolicy === 'flow'
                ? 'Flow-Through advances after a wrong note. Play the rest of a chord together to receive credit for those notes.'
                : 'Strict Wait holds the current step until you have played every target pitch in the chord.'}
            </p>
          )}

          {/* Wait Mode vs Tempo Mode + Hand Isolation Segmented Controls */}
          <div className="flex flex-wrap items-center gap-2.5">
            <PracticeToolbar mode={practiceSettings.mode} onChangeMode={(mode) => onUpdatePracticeSettings({ mode })} />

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

            {practiceSettings.mode === 'tempo' && (
              <button
                type="button"
                aria-pressed={practiceSettings.metronomeEnabled}
                onClick={() =>
                  onUpdatePracticeSettings({
                    metronomeEnabled: !practiceSettings.metronomeEnabled,
                  })
                }
                className={`min-h-[38px] whitespace-nowrap rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors ${
                  practiceSettings.metronomeEnabled
                    ? 'border-sky-500/50 bg-sky-50 text-sky-800 dark:bg-sky-500/15 dark:text-sky-200'
                    : 'border-slate-200 bg-white text-slate-500 dark:border-[#232b3d] dark:bg-[#0d1017] dark:text-slate-400'
                }`}
                title="Play audible count-in and steady beat click during Tempo Mode"
              >
                Metronome: {practiceSettings.metronomeEnabled ? 'On' : 'Off'}
              </button>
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
      {staff}

      {/* 5. Synchronized 88-Key Guided Piano Stage */}
      <button
        type="button"
        aria-expanded={showKeyboard}
        className="min-h-11 self-start px-2 text-sm underline"
        onClick={() => setShowKeyboard((show) => !show)}
      >
        {showKeyboard ? 'Hide virtual keyboard' : 'Show virtual keyboard'}
      </button>
      {showKeyboard && (
      <PianoRoll
        compact={compactPractice}
        keyboardState={keyboardState}
        showWaterfall={showWaterfall && !compactPractice}
        keyboardZoom={keyboardZoom}
        theme={theme}
        guideState={pianoGuideState}
        onToggleWaterfall={onToggleWaterfall}
        onToggleKeyboardZoom={onToggleKeyboardZoom}
        onNoteOn={onNoteOn}
        onNoteOff={onNoteOff}
      />
      )}

      <PracticeProgressPanel
        runs={pieceHistory}
        history={practiceHistory}
        isPracticing={isPracticing}
        heatmap={showHeatmap}
        onHeatmap={setShowHeatmap}
        onMeasures={setHeatmapMeasures}
        onReview={(review) => {
          setMeasureReview(review);
          onJumpToMeasure(review.measure);
        }}
      />
      {/* 6. Post-Run Error Breakdown & Practice History */}
      <TrainingReportPanel
        lastRunReport={lastRunReport}
        liveErrors={liveErrors}
        isPracticing={isPracticing}
        pieceHistory={pieceHistory}
        measureReview={measureReview}
        onClearMeasureReview={() => setMeasureReview(null)}
        onLoopProblemMeasures={onLoopProblemMeasures}
        onClearHistory={onClearHistory}
      />
      </div>
    </div>
  );
}
