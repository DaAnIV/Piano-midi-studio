import { ChevronDown } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { isAndroidShell } from '../platform/capacitorEnvironment';
import type { ScoreFileAttachment, ScoreFileFormat, ScoreLibraryEntry, ScoreLibraryMetadata } from '../types/scoreLibrary';
import type { PracticeRunRecord, TrainingPiece } from '../types/training';
import { measureAtBeat } from '../utils/scoreTimeline';
import { activeLibraryVersion, libraryScore, metadataForScore, normalizeScoreMetadata } from '../utils/scoreLibraryMetadata';
import { createLibraryEntry, parseLibraryAttachment, parseLibraryFile, type ParsedScoreFile } from '../utils/scoreLibraryFiles';
import { trainingPieceToMusicXml } from '../utils/musicXmlSerializer';
import { applyScoreEdits } from '../utils/scoreEdits';

export interface ScoreLibraryControls {
  scores: TrainingPiece[];
  entries: ScoreLibraryEntry[];
  ready: boolean;
  saving: boolean;
  history: PracticeRunRecord[];
  pendingFiles: ReadonlySet<string>;
  getResumeBeat: (pieceId: string) => number;
  open: (pieceId: string, fromBeginning: boolean) => void;
  archive: (pieceId: string, archived: boolean) => void;
  save: (entry: ScoreLibraryEntry, xml: string | undefined, replace: boolean, select: boolean) => Promise<boolean>;
  metadata: (id: string, metadata: ScoreLibraryMetadata) => Promise<boolean>;
  delete: (id: string) => void;
  removeFile: (id: string, file: string) => boolean;
  reference?: (file: ScoreFileAttachment) => void;
}

const blankMetadata: ScoreLibraryMetadata = {
  title: '', composer: '', arranger: '', edition: '', description: '', tags: [], sourceUrl: '',
};
const fields: readonly [keyof Omit<ScoreLibraryMetadata, 'title' | 'tags'>, string][] = [
  ['composer', 'Composer'], ['arranger', 'Arranger'],
  ['edition', 'Edition'], ['sourceUrl', 'MuseScore URL'], ['description', 'Description'],
];
const action = 'min-h-11 rounded-lg border border-slate-300 px-3 text-sm font-semibold hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:hover:bg-[#1a2234]';
const fieldClass = 'min-h-11 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-2.5 text-sm dark:border-slate-600 dark:bg-[#0d1017]';
const formats: Record<ScoreFileFormat, string> = { mxl: 'MXL', musicxml: 'MusicXML', midi: 'MIDI' };

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadGenerated(piece: TrainingPiece) {
  download(new Blob([trainingPieceToMusicXml(applyScoreEdits(piece))], { type: 'application/vnd.recordare.musicxml+xml' }),
    `${piece.title.replace(/[^\p{L}\p{N}._-]+/gu, '-').slice(0, 100) || 'score'}-generated.musicxml`);
}

export function ScoreLibrary({ activePieceId, ...library }: ScoreLibraryControls & { activePieceId: string }) {
  const [query, setQuery] = useState('');
  const [archived, setArchived] = useState(false);
  const [format, setFormat] = useState<ScoreFileFormat | ''>('');
  const [sort, setSort] = useState('recent');
  const [selectedId, setSelectedId] = useState('');
  const [phoneDetail, setPhoneDetail] = useState(false);
  const [pane, setPane] = useState<'overview' | 'files' | 'history'>('overview');
  const [editor, setEditor] = useState<'new' | 'metadata' | 'files' | null>(null);
  const [draft, setDraft] = useState(blankMetadata);
  const [staged, setStaged] = useState<ParsedScoreFile[]>([]);
  const [primaryId, setPrimaryId] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [fileErrors, setFileErrors] = useState<string[]>([]);
  const [replacement, setReplacement] = useState<ScoreFileAttachment | null>(null);
  const [duplicate, setDuplicate] = useState<ScoreLibraryEntry | null>(null);
  const [deleteCandidate, setDeleteCandidate] = useState<ScoreLibraryEntry | null>(null);
  const listFocus = useRef<HTMLButtonElement | null>(null);
  const editorFocus = useRef<HTMLButtonElement | null>(null);
  const editorHeading = useRef<HTMLHeadingElement>(null);
  const filePicker = useRef<HTMLInputElement>(null);
  const editorId = useId();
  useEffect(() => {
    if (!editor) return;
    editorHeading.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
    editorHeading.current?.focus({ preventScroll: true });
  }, [editor]);
  useEffect(() => {
    if (editor || busy) return;
    editorFocus.current?.focus();
    editorFocus.current = null;
  }, [editor, busy]);
  const results = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return library.entries.filter(entry => {
      if (Boolean(entry.archivedAt) !== archived) return false;
      if (format && !entry.files.some(file => !file.removed && !file.superseded && file.format === format)) return false;
      const text = [entry.title, entry.composer, entry.arranger, entry.edition, entry.description, ...entry.tags].join(' ').toLowerCase();
      return terms.every(term => text.includes(term));
    }).sort((a, b) => sort === 'title' ? a.title.localeCompare(b.title)
      : sort === 'added' ? b.createdAt - a.createdAt : (b.lastOpenedAt ?? b.createdAt) - (a.lastOpenedAt ?? a.createdAt));
  }, [archived, format, library.entries, query, sort]);
  const entry = results.find(candidate => candidate.id === selectedId) ??
    results.find(candidate => candidate.activeVersionId === activePieceId) ?? results[0];
  const version = entry ? activeLibraryVersion(entry) : undefined;
  const score = entry ? libraryScore(entry) : null;
  const resume = score ? library.getResumeBeat(score.id) : 0;
  const recentRuns = entry ? library.history.filter(run => entry.versions.some(version => version.score.id === run.pieceId)) : [];
  const visibleFiles = entry?.files.filter(file => !file.removed && !file.superseded && !library.pendingFiles.has(file.id)) ?? [];

  function begin(mode: NonNullable<typeof editor>, trigger: HTMLButtonElement) {
    editorFocus.current = trigger;
    setDraft(mode === 'new' ? blankMetadata : entry ?? blankMetadata);
    setStaged([]);
    setPrimaryId('');
    setDuplicate(null);
    setReplacement(null);
    setStatus('');
    setFileErrors([]);
    setEditor(mode);
  }

  function closeEditor() {
    setEditor(null);
    setDuplicate(null);
  }

  async function loadFiles(files: File[]) {
    if (!files.length) return;
    setBusy(true);
    setStatus('');
    setDuplicate(null);
    try {
      const additions: ParsedScoreFile[] = [];
      const errors: string[] = [];
      const results = await Promise.allSettled(files.map(parseLibraryFile));
      results.forEach((result, index) => {
        if (result.status === 'fulfilled') additions.push(result.value);
        else {
          const reason = result.reason instanceof Error ? result.reason.message : 'Could not read this file.';
          errors.push(`${files[index].name} · ${reason}`);
        }
      });
      setFileErrors(errors);
      if (!additions.length) return;
      const combined = [...staged, ...additions];
      setStaged(combined);
      if (!primaryId) {
        setPrimaryId((combined.find(file => file.attachment.format !== 'midi') ?? combined[0]).attachment.id);
        if (editor === 'new') {
          const parsed = metadataForScore((combined.find(file => file.attachment.format !== 'midi') ?? combined[0]).score);
          setDraft(previous => ({ ...previous, title: previous.title || parsed.title, composer: previous.composer || parsed.composer }));
        }
      }
    } finally {
      setBusy(false);
    }
  }

  async function save(allowDuplicate = false, attachTo?: ScoreLibraryEntry) {
    setBusy(true);
    setStatus('');
    try {
      if (replacement && entry) {
        const [incoming] = staged;
        if (!incoming || staged.length !== 1) throw new Error('Choose a single replacement file.');
        const oldPractice = activeLibraryVersion(entry)?.fileId === replacement.id;
        const referenced = entry.versions.some(version => version.fileId === replacement.id);
        const attachment = { ...incoming.attachment, role: replacement.role };
        const next: ScoreLibraryEntry = {
          ...entry,
          activeVersionId: oldPractice ? incoming.score.id : entry.activeVersionId,
          versions: oldPractice ? [...entry.versions, { score: incoming.score, fileId: attachment.id }] : entry.versions,
          files: [
            ...entry.files.flatMap(file => file.id !== replacement.id ? [file]
              : referenced ? [{ ...file, superseded: true, role: 'attachment' as const }] : []),
            attachment,
          ],
        };
        if (!await library.save(next, oldPractice ? incoming.rawXml : undefined, true, oldPractice)) {
          throw new Error('The previous file is still available. Could not save its replacement.');
        }
        setPane('files');
      } else if (attachTo || editor === 'files') {
        const destination = attachTo ?? entry;
        if (!destination || !staged.length) throw new Error('Choose at least one file.');
        const next = { ...destination, files: [...destination.files, ...staged.map(({ attachment }) => ({
          ...attachment, role: attachment.format === 'midi' ? 'reference' as const : 'attachment' as const,
        }))] };
        if (!await library.save(next, undefined, true, false)) throw new Error('Could not save the attachments.');
        setSelectedId(next.id);
        setPane('files');
      } else if (editor === 'metadata' && entry) {
        if (!await library.metadata(entry.id, normalizeScoreMetadata(draft))) throw new Error('Could not save the details.');
      } else {
        const primary = staged.find(file => file.attachment.id === primaryId);
        if (!primary) throw new Error('Choose a valid practice file before saving.');
        const metadata = normalizeScoreMetadata(draft);
        if (!allowDuplicate) {
          const match = library.entries.find(candidate =>
            (metadata.sourceUrl && metadata.sourceUrl === candidate.sourceUrl) ||
            candidate.files.some(file => !file.removed && file.digest &&
              staged.some(ready => ready.attachment.digest === file.digest)));
          if (match) { setDuplicate(match); return; }
        }
        const next = createLibraryEntry(metadata, primary, staged.filter(file => file !== primary));
        if (!await library.save(next, primary.rawXml, false, true)) {
          throw new Error('The piece could not be saved to browser storage. Your files are still selected. Check that site storage is allowed and has space, then try again.');
        }
        setArchived(false);
        setQuery('');
        setFormat('');
        setSelectedId(next.id);
        setPhoneDetail(true);
        setPane('overview');
      }
      setStatus('Saved.');
      closeEditor();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not change this piece.');
    } finally {
      setBusy(false);
    }
  }

  async function makePractice(file: ScoreFileAttachment, previousVersionId?: string) {
    if (!entry || file.id === version?.fileId && !previousVersionId) return;
    setStatus('');
    setBusy(true);
    try {
      const previous = entry.versions.find(candidate => candidate.score.id === previousVersionId) ??
        entry.versions.find(candidate => candidate.fileId === file.id);
      const parsed = previous ? undefined : await parseLibraryAttachment(file);
      const nextVersion = previous ?? (parsed && { score: parsed.score, fileId: file.id });
      if (!nextVersion) return;
      const next: ScoreLibraryEntry = {
        ...entry, activeVersionId: nextVersion.score.id, lastOpenedAt: Date.now(),
        versions: previous ? entry.versions : [...entry.versions, nextVersion],
        files: entry.files.map(candidate => candidate.id === file.id ? { ...candidate, role: 'practice', superseded: false }
          : candidate.role === 'practice' ? { ...candidate, role: candidate.format === 'midi' ? 'reference' : 'attachment' } : candidate),
      };
      if (!await library.save(next, parsed?.rawXml, true, true)) throw new Error('The practice version could not be saved.');
      setStatus('Practice version selected.');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Could not select this file.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="group min-w-0 rounded-xl border border-slate-200 dark:border-[#2a3347] sm:col-span-1 sm:open:col-span-3">
      <summary className="flex min-h-11 cursor-pointer items-center justify-between px-3 text-sm font-semibold">
        Score library <ChevronDown aria-hidden="true" className="size-4 group-open:rotate-180" />
      </summary>
      <div className="grid min-w-0 gap-3 border-t border-slate-200 p-3 dark:border-[#2a3347]">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={action} aria-expanded={editor === 'new'} disabled={!library.ready || busy} onClick={event => begin('new', event.currentTarget)}>Add piece</button>
          <p role="status" className="text-sm">
            {(!editor && status) || (!library.ready ? 'Opening the score library…' : library.saving ? 'Saving scores…' : '')}
          </p>
        </div>
        {editor ? (
          <form aria-labelledby={editorId} className="grid min-w-0 gap-4 rounded-xl border border-slate-300 p-3 sm:p-4 dark:border-slate-600"
            onSubmit={event => { event.preventDefault(); void save(); }}>
            <h2 id={editorId} ref={editorHeading} tabIndex={-1} className="scroll-mt-32 text-xl font-semibold">
              {editor === 'new' ? 'Add a piece' : editor === 'metadata' ? 'Edit details' : replacement ? 'Replace file' : 'Add files'}
            </h2>
            {editor !== 'files' && (
              <label className="grid min-w-0 gap-1 text-sm font-medium">
                Piece title
                <input className={fieldClass} type="text" required value={draft.title}
                  onChange={event => setDraft({ ...draft, title: event.target.value })} />
              </label>
            )}
            {editor !== 'metadata' && (
              <>
                <div className="grid min-w-0 gap-2 rounded-lg bg-slate-50 p-3 text-sm dark:bg-[#0d1017]">
                  <h3 className="font-medium">
                    {editor === 'new' ? 'Score files' : replacement ? 'Replacement file' : 'Additional files'}
                  </h3>
                  <p id={`${editorId}-formats`} className="wrap-anywhere text-slate-600 dark:text-slate-300">
                    {editor === 'new'
                      ? 'Choose an MXL, MusicXML, or MIDI file for practice. You can also attach a MIDI file for reference playback.'
                      : 'Supported formats are MXL, MusicXML, and MIDI.'}
                  </p>
                  {/* Android maps extension filters to MIME types and can drop unrecognized score formats. */}
                  <input ref={filePicker} type="file" hidden
                    accept={isAndroidShell() ? undefined : '.mxl,.musicxml,.xml,.mid,.midi'} multiple={!replacement} disabled={busy}
                    onChange={event => {
                      const files = Array.from(event.currentTarget.files ?? []);
                      event.currentTarget.value = '';
                      void loadFiles(files);
                    }} />
                  <button type="button" aria-describedby={`${editorId}-formats`} disabled={busy}
                    className="min-h-11 w-fit cursor-pointer rounded-lg border border-sky-700 bg-sky-700 px-4 text-sm font-semibold text-white
                      hover:bg-sky-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 disabled:opacity-50"
                    onClick={() => filePicker.current?.click()}>
                    {replacement ? 'Choose file' : 'Choose files'}
                  </button>
                  <div role="status" className="wrap-anywhere text-rose-800 empty:absolute dark:text-rose-300">
                    {fileErrors.length > 0 && (
                      <ul className="grid gap-1">
                        {fileErrors.map((error, index) => <li key={index}>{error}</li>)}
                      </ul>
                    )}
                  </div>
                </div>
                {staged.length > 0 && <ul className="grid gap-2">
                  {staged.map(file => <li key={file.attachment.id} className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
                    {editor === 'new' ? (
                      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                        <input type="radio" name="primary-practice-file" aria-label={`Practice source ${file.attachment.name}`}
                          disabled={busy} checked={primaryId === file.attachment.id} onChange={() => setPrimaryId(file.attachment.id)} />
                        <span className="min-w-0 wrap-anywhere">
                          {file.attachment.name} · {formats[file.attachment.format]}
                          <span className="block text-xs text-slate-600 dark:text-slate-300">
                            {primaryId === file.attachment.id ? 'Practice score' : file.attachment.format === 'midi' ? 'Reference playback' : 'Attachment'}
                          </span>
                        </span>
                      </label>
                    ) : (
                      <span className="min-w-0 flex-1 wrap-anywhere">{file.attachment.name} · {formats[file.attachment.format]}</span>
                    )}
                    <button type="button" className={action} disabled={busy} onClick={() => {
                      const remaining = staged.filter(item => item !== file);
                      setStaged(remaining);
                      if (primaryId === file.attachment.id) setPrimaryId(remaining[0]?.attachment.id ?? '');
                    }}>Remove</button>
                  </li>)}
                </ul>}
              </>
            )}
            {editor !== 'files' && (
              <div className="grid gap-2 sm:grid-cols-2">
                {fields.map(([key, label]) => <label key={key} className="grid min-w-0 gap-1 text-sm">
                  {label}
                  {key === 'description' ? (
                    <textarea className={fieldClass} value={draft[key]} onChange={event => setDraft({ ...draft, [key]: event.target.value })} />
                  ) : (
                    <input className={fieldClass} type={key === 'sourceUrl' ? 'url' : 'text'}
                      value={draft[key]} onChange={event => setDraft({ ...draft, [key]: event.target.value })} />
                  )}
                </label>)}
                <label className="grid gap-1 text-sm">
                  Tags
                  <input className={fieldClass} defaultValue={draft.tags.join(', ')} placeholder="Separate tags with commas"
                    onChange={event => setDraft({ ...draft, tags: event.target.value.split(',') })} />
                </label>
              </div>
            )}
            <p role="status" className="wrap-anywhere text-sm text-rose-800 empty:absolute dark:text-rose-300">{status}</p>
            {duplicate ? (
              <div className="grid gap-2 text-sm">
                <p>A file or source URL matches {duplicate.title}.</p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={action} onClick={() => {
                    setArchived(Boolean(duplicate.archivedAt));
                    setQuery('');
                    setFormat('');
                    setSelectedId(duplicate.id);
                    setPhoneDetail(true);
                    closeEditor();
                  }}>Open matching piece</button>
                  <button type="button" className={action} disabled={busy} onClick={() => void save(true, duplicate)}>Attach to matching piece</button>
                  <button type="button" className={action} disabled={busy} onClick={() => void save(true)}>Keep separate</button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                <button type="submit" className={action} disabled={busy || editor !== 'metadata' && !staged.length}>
                  {editor === 'files' ? 'Save files' : 'Save piece'}
                </button>
                <button type="button" className={action} disabled={busy} onClick={closeEditor}>Cancel</button>
              </div>
            )}
          </form>
        ) : (
          <div className="grid min-w-0 gap-4 lg:grid-cols-[1fr_1.6fr]">
            <div className={`min-w-0 ${phoneDetail ? 'hidden lg:block' : ''}`}>
              <label className="grid gap-1 text-sm">Search scores
                <input type="search" className={fieldClass} value={query} onChange={event => setQuery(event.target.value)} />
              </label>
              <div className="my-2 flex flex-wrap gap-2">
                <label className="grid text-xs">Format
                  <select className={fieldClass} value={format} onChange={event => setFormat(event.target.value as ScoreFileFormat | '')}>
                    <option value="">All formats</option>
                    {Object.entries(formats).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </label>
                <label className="grid text-xs">Sort by
                  <select className={fieldClass} value={sort} onChange={event => setSort(event.target.value)}>
                    <option value="recent">Last practiced</option><option value="title">Title</option><option value="added">Date added</option>
                  </select>
                </label>
                <label className="flex min-h-11 items-center gap-1 text-xs">
                  <input type="checkbox" checked={archived} onChange={event => setArchived(event.target.checked)} />
                  Archived scores
                </label>
              </div>
              {results.length ? (
                <ul className="studio-scroll max-h-[34rem] divide-y divide-slate-200 overflow-auto dark:divide-slate-800">
                  {results.map(candidate => (
                    <li key={candidate.id}>
                      <button type="button" className="grid min-h-12 w-full gap-1 rounded-lg px-2 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-[#1a2234]"
                        aria-current={entry?.id === candidate.id ? 'true' : undefined}
                        onClick={event => {
                          listFocus.current = event.currentTarget;
                          setSelectedId(candidate.id);
                          setPhoneDetail(true);
                          setPane('overview');
                        }}>
                        <strong className="wrap-anywhere text-sm">{candidate.title}</strong>
                        <span className="wrap-anywhere text-xs">{[candidate.composer, ...new Set(candidate.files.filter(file => !file.removed).map(file => formats[file.format]))].filter(Boolean).join(' · ')}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : <p className="text-sm">No matching scores.</p>}
            </div>
            {entry && score && (
              <section className={`min-w-0 space-y-2 rounded-xl border border-slate-200 p-3 dark:border-slate-700 ${phoneDetail ? '' : 'hidden lg:block'}`}
                aria-label="Selected library piece">
                <button type="button" className="min-h-11 text-sm underline lg:hidden" onClick={() => {
                  setPhoneDetail(false);
                  requestAnimationFrame(() => listFocus.current?.focus());
                }}>Back to library</button>
                <h2 className="wrap-anywhere text-base font-semibold">{entry.title}</h2>
                {(entry.composer || entry.arranger || entry.edition) && <p className="wrap-anywhere text-sm">
                  {[entry.composer, entry.arranger && `Arr. ${entry.arranger}`, entry.edition].filter(Boolean).join(' · ')}
                </p>}
                <div className="flex flex-wrap gap-2">
                  {!entry.archivedAt && <>
                    <button type="button" className={action} onClick={() => library.open(score.id, false)}>
                      {resume > 0 ? `Resume M${measureAtBeat(score, resume)}` : 'Practice'}
                    </button>
                    {resume > 0 && <button type="button" className={action} onClick={() => library.open(score.id, true)}>Start over</button>}
                  </>}
                  <button type="button" className={action} onClick={event => begin('metadata', event.currentTarget)}>Edit details</button>
                </div>
                <nav aria-label="Library piece sections" className="flex flex-wrap gap-2">
                  {(['overview', 'files', 'history'] as const).map(section => (
                    <button type="button" key={section} className="min-h-11 px-2 text-sm underline" aria-pressed={pane === section} onClick={() => setPane(section)}>
                      {section === 'overview' ? 'Overview' : section === 'files' ? `Files (${visibleFiles.length})` : 'Practice history'}
                    </button>
                  ))}
                </nav>
                {pane === 'overview' && (
                  <>
                    {entry.description && <p className="whitespace-pre-wrap wrap-anywhere text-sm">{entry.description}</p>}
                    {entry.tags.length > 0 && <p className="wrap-anywhere text-sm">{entry.tags.join(' · ')}</p>}
                    {entry.sourceUrl && <a className="inline-flex min-h-11 items-center text-sm underline" href={entry.sourceUrl} target="_blank" rel="noreferrer">Open on MuseScore ↗</a>}
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className={action} onClick={() => library.archive(entry.id, !entry.archivedAt)}>{entry.archivedAt ? 'Restore' : 'Archive'}</button>
                      <button type="button" className={action} onClick={() => setDeleteCandidate(entry)}>Delete piece</button>
                    </div>
                  </>
                )}
                {pane === 'files' && (
                  <>
                    <button type="button" className={action} onClick={event => begin('files', event.currentTarget)}>Add files</button>
                    <ul className="divide-y divide-slate-200 dark:divide-slate-700">
                      {visibleFiles.map(file => (
                        <li key={file.id} className="grid min-w-0 gap-2 py-2 text-sm">
                          <p className="wrap-anywhere"><strong>{file.name}</strong> · {formats[file.format]} · {file.id === version?.fileId ? 'Practice score' : file.format === 'midi' ? 'Reference playback' : 'Attachment'}</p>
                          <div className="flex flex-wrap gap-2">
                            {file.bytes && (
                              <button type="button" className={action} onClick={() => download(new Blob([file.bytes!]), file.cached ? 'cached.musicxml' : file.name)}>
                                {file.cached ? 'Download cached MusicXML' : 'Download original'}
                              </button>
                            )}
                            {file.bytes && file.id !== version?.fileId && (
                              <button type="button" className={action} disabled={busy} onClick={() => void makePractice(file)}>Use for practice</button>
                            )}
                            {file.bytes && file.format === 'midi' && file.id !== version?.fileId && library.reference && (
                              <button type="button" className={action} onClick={() => library.reference?.(file)}>Play reference</button>
                            )}
                            <button type="button" className={action} onClick={event => {
                              begin('files', event.currentTarget);
                              setReplacement(file);
                            }}>Replace file</button>
                            {file.id === version?.fileId ? (
                              !file.bytes && <p className="text-xs">The original file is unavailable.</p>
                            ) : (
                              <button type="button" className={action} onClick={() => {
                                if (library.removeFile(entry.id, file.id)) setStatus('File removed. Undo is available.');
                              }}>Remove file</button>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                    <button type="button" className={action} onClick={() => downloadGenerated(score)}>Export generated MusicXML</button>
                  </>
                )}
                {pane === 'history' && (
                  <ul className="grid gap-2 text-sm">
                    {entry.versions.map((item, index) => {
                      const file = entry.files.find(candidate => candidate.id === item.fileId);
                      const runs = recentRuns.filter(run => run.pieceId === item.score.id);
                      return <li key={item.score.id} className="rounded-lg border border-slate-200 p-2 dark:border-slate-700">
                        <p className="wrap-anywhere"><strong>Version {index + 1}</strong> · {file?.name ?? 'Original unavailable'} · {runs.length} {runs.length === 1 ? 'pass' : 'passes'}</p>
                        {runs.length > 0 && <p className="text-xs">Latest pass · {runs[0].accuracyPct}% at {Math.round(runs[0].tempoScale * 100)}% speed</p>}
                        {file?.superseded && file.bytes && (
                          <button type="button" className={action} onClick={() => download(new Blob([file.bytes!]), file.name)}>Download version original</button>
                        )}
                        {item.score.id === version?.score.id ? <p className="text-xs">Current practice version</p>
                          : file && <button type="button" className={action} onClick={() => void makePractice(file, item.score.id)}>Open version</button>}
                      </li>;
                    })}
                  </ul>
                )}
              </section>
            )}
          </div>
        )}
        {deleteCandidate && (
          <section aria-label="Confirm score removal" className="grid gap-2 rounded-lg border border-rose-400 p-3 text-sm">
            <p>Remove {deleteCandidate.title}, its {deleteCandidate.files.filter(file => !file.removed).length} files, {deleteCandidate.versions.length} practice versions, and {library.history.filter(run => deleteCandidate.versions.some(version => version.score.id === run.pieceId)).length} passes?</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={action} onClick={() => {
                library.delete(deleteCandidate.id);
                setDeleteCandidate(null);
                setPhoneDetail(false);
              }}>Confirm removal</button>
              <button type="button" className={action} onClick={() => setDeleteCandidate(null)}>Cancel removal</button>
            </div>
          </section>
        )}
      </div>
    </details>
  );
}
