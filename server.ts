import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
]);

const MAX_BINARY_BYTES = 10 * 1024 * 1024; // 10 MB

const SHEET_ANALYSIS_SCHEMA = {
  type: 'object',
  properties: {
    title: {
      type: 'string',
      description: 'Title of the piece printed at the top of the sheet, or empty string if absent.',
    },
    composer: {
      type: 'string',
      description: 'Composer name if printed, otherwise empty string.',
    },
    keySignatureFifths: {
      type: 'integer',
      description:
        'Key signature as circle-of-fifths integer from -7 (Cb major) to +7 (C# major). 0 = C major / A minor.',
    },
    keySignatureLabel: {
      type: 'string',
      description: 'Human-readable key signature such as "C Major", "G Major", "D Minor".',
    },
    timeSignatureBeats: {
      type: 'integer',
      description: 'Top number of time signature (e.g. 4 for 4/4, 3 for 3/4, 6 for 6/8).',
    },
    timeSignatureBeatType: {
      type: 'integer',
      description: 'Bottom number of time signature (e.g. 4 for quarter note, 8 for eighth note).',
    },
    bpm: {
      type: 'integer',
      description: 'Tempo in quarter-note beats per minute (default 96 if not printed).',
    },
    analysisNotes: {
      type: 'string',
      description:
        'Concise 1-sentence summary of what was detected on this page (clef layout, range, or any unclear measures).',
    },
    notes: {
      type: 'array',
      description: 'Chronological list of all notes read from the grand staff on this page.',
      items: {
        type: 'object',
        properties: {
          midi: {
            type: 'integer',
            description: 'Standard MIDI note number (21=A0, 60=C4 Middle C, 108=C8).',
          },
          measure: {
            type: 'integer',
            description: '1-indexed measure number on this page (starting at 1 for first measure shown).',
          },
          beat: {
            type: 'number',
            description:
              '1-indexed beat position inside the measure (1.0 = beat 1, 1.5 = eighth after beat 1, 2.0 = beat 2).',
          },
          durationBeats: {
            type: 'number',
            description:
              'Duration in beats (4 = whole, 2 = half, 1 = quarter, 0.5 = eighth, 0.25 = sixteenth).',
          },
          hand: {
            type: 'string',
            enum: ['rh', 'lh'],
            description: 'rh for upper/treble staff (right hand), lh for lower/bass staff (left hand).',
          },
          accidental: {
            type: 'string',
            enum: ['none', 'sharp', 'flat', 'natural'],
            description: 'Explicit accidental printed beside the notehead, or none.',
          },
        },
        required: ['midi', 'measure', 'beat', 'durationBeats', 'hand'],
      },
    },
  },
  required: [
    'title',
    'composer',
    'keySignatureFifths',
    'keySignatureLabel',
    'timeSignatureBeats',
    'timeSignatureBeatType',
    'bpm',
    'analysisNotes',
    'notes',
  ],
};

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function sanitizeText(value: unknown, fallback: string, maxLen = 120): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.replace(/\s+/g, ' ').trim();
  return trimmed ? trimmed.slice(0, maxLen) : fallback;
}

interface AnalyzeSheetRequestBody {
  mimeType?: unknown;
  data?: unknown;
  fileName?: unknown;
  pageNumber?: unknown;
  keyHint?: unknown;
  timeSigHint?: unknown;
}

interface RawExtractedNote {
  midi?: unknown;
  measure?: unknown;
  beat?: unknown;
  durationBeats?: unknown;
  hand?: unknown;
  accidental?: unknown;
}

interface RawAnalysisPayload {
  title?: unknown;
  composer?: unknown;
  keySignatureFifths?: unknown;
  keySignatureLabel?: unknown;
  timeSignatureBeats?: unknown;
  timeSignatureBeatType?: unknown;
  bpm?: unknown;
  analysisNotes?: unknown;
  notes?: unknown;
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      aiAvailable: Boolean(process.env.GEMINI_API_KEY?.trim()),
    });
  });

  app.post('/api/training/analyze-sheet', async (req: Request, res: Response) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error:
          'Sheet image/PDF AI analysis is not configured on this server. You can upload .mxl, .musicxml, or .mid files locally with 100% accuracy.',
      });
      return;
    }

    const body = (req.body ?? {}) as AnalyzeSheetRequestBody;
    const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase() : '';
    const base64Data = typeof body.data === 'string' ? body.data.trim() : '';
    const fileName = sanitizeText(body.fileName, 'Uploaded Sheet', 80);
    const pageNumber =
      typeof body.pageNumber === 'number' && Number.isFinite(body.pageNumber)
        ? clamp(Math.round(body.pageNumber), 1, 200)
        : 1;
    const keyHint = sanitizeText(body.keyHint, '', 24);
    const timeSigHint = sanitizeText(body.timeSigHint, '', 16);

    if (!ALLOWED_MIME_TYPES.has(mimeType)) {
      res.status(400).json({
        error: 'Unsupported file type. Upload PNG, JPEG, WebP, or PDF sheet music.',
      });
      return;
    }

    if (!base64Data || !/^[A-Za-z0-9+/=\r\n]+$/.test(base64Data)) {
      res.status(400).json({ error: 'Invalid or empty file payload.' });
      return;
    }

    const approxBytes = Math.floor((base64Data.length * 3) / 4);
    if (approxBytes > MAX_BINARY_BYTES) {
      res.status(413).json({
        error: 'File exceeds the 10 MB analysis limit. Try selecting a single page or lower resolution.',
      });
      return;
    }

    const hintLines: string[] = [];
    if (keyHint) hintLines.push(`User key signature hint: ${keyHint}.`);
    if (timeSigHint) hintLines.push(`User time signature hint: ${timeSigHint}.`);

    const promptText = [
      `Transcribe all playable piano notes on page ${pageNumber} of "${fileName}" into structured JSON.`,
      'Read system by system from top to bottom, measure by measure from left to right.',
      'Apply the printed key signature and in-measure accidentals accurately to every MIDI pitch number (Middle C = 60, treble clef bottom line E4 = 64, bass clef top line A3 = 57).',
      'Assign treble/upper staff notes to "rh" and bass/lower staff notes to "lh".',
      'Ensure chord tones played together share the exact same measure and beat value.',
      ...hintLines,
    ].join(' ');

    const contentBlock =
      mimeType === 'application/pdf'
        ? {
            type: 'document' as const,
            mime_type: 'application/pdf',
            data: base64Data,
          }
        : {
            type: 'image' as const,
            mime_type: mimeType,
            data: base64Data,
          };

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction:
          'You are an expert piano musicologist and optical music recognition (OMR) transcriber. Return strictly accurate structured piano grand-staff notation in JSON matching the requested schema. Never invent decorative filler notes; transcribe only notes actually visible in the score.',
        input: [
          contentBlock,
          {
            type: 'text',
            text: promptText,
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: SHEET_ANALYSIS_SCHEMA,
        },
        generation_config: {
          thinking_level: 'medium',
        },
        store: false,
      });

      const rawText = interaction.output_text?.trim();
      if (!rawText) {
        res.status(502).json({
          error: 'Could not extract readable notation from this sheet page. Try a sharper scan or upload MusicXML/MIDI.',
        });
        return;
      }

      const parsed = JSON.parse(rawText) as RawAnalysisPayload;
      const beatsPerMeasure = clamp(
        Math.round(Number(parsed.timeSignatureBeats) || 4),
        1,
        12
      );
      const beatTypeRaw = Math.round(Number(parsed.timeSignatureBeatType) || 4);
      const beatType = [2, 4, 8, 16].includes(beatTypeRaw) ? beatTypeRaw : 4;
      const fifths = clamp(Math.round(Number(parsed.keySignatureFifths) || 0), -7, 7);
      const bpm = clamp(Math.round(Number(parsed.bpm) || 96), 36, 220);

      const rawNotes = Array.isArray(parsed.notes) ? (parsed.notes as RawExtractedNote[]) : [];
      const normalizedNotes = rawNotes
        .map((n, index) => {
          const midi = Math.round(Number(n.midi));
          const measure = Math.max(1, Math.round(Number(n.measure) || 1));
          const beatRaw = Number(n.beat);
          const beat = Number.isFinite(beatRaw)
            ? clamp(Math.round(beatRaw * 16) / 16, 1, beatsPerMeasure + 0.875)
            : 1;
          const durRaw = Number(n.durationBeats);
          const durationBeats = Number.isFinite(durRaw)
            ? clamp(Math.round(durRaw * 16) / 16, 0.25, beatsPerMeasure * 2)
            : 1;
          const hand = n.hand === 'lh' ? 'lh' : n.hand === 'rh' ? 'rh' : midi < 60 ? 'lh' : 'rh';
          const acc =
            n.accidental === 'sharp' || n.accidental === 'flat' || n.accidental === 'natural'
              ? n.accidental
              : null;

          if (!Number.isFinite(midi) || midi < 21 || midi > 108) return null;

          return {
            id: `p${pageNumber}-n${index}`,
            midi,
            measure,
            beat,
            startBeat: (measure - 1) * beatsPerMeasure + (beat - 1),
            durationBeats,
            hand,
            accidental: acc,
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null)
        .sort((a, b) => a.startBeat - b.startBeat || a.midi - b.midi);

      if (normalizedNotes.length === 0) {
        res.status(422).json({
          error:
            'No playable piano notes were detected on this page. Make sure the page contains clear musical staves or try another page.',
        });
        return;
      }

      const totalMeasures = normalizedNotes.reduce((max, n) => Math.max(max, n.measure), 1);

      res.json({
        title: sanitizeText(parsed.title, fileName.replace(/\.[^.]+$/, ''), 90),
        composer: sanitizeText(parsed.composer, '', 60),
        keySignatureFifths: fifths,
        keySignatureLabel: sanitizeText(parsed.keySignatureLabel, 'C Major', 32),
        timeSignatureBeats: beatsPerMeasure,
        timeSignatureBeatType: beatType,
        bpm,
        totalMeasures,
        analysisNotes: sanitizeText(
          parsed.analysisNotes,
          `Extracted ${normalizedNotes.length} notes across ${totalMeasures} measures from page ${pageNumber}.`,
          220
        ),
        notes: normalizedNotes,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unexpected analysis error';
      const status =
        msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')
          ? 429
          : msg.includes('403') || msg.includes('PERMISSION_DENIED') || msg.includes('API_KEY')
            ? 403
            : 502;
      const friendly =
        status === 429
          ? 'AI analysis quota limit reached right now. Please retry shortly or upload a .mxl/.musicxml/.mid file.'
          : status === 403
            ? 'Gemini API key permission error on the server. Please check Settings > Secrets.'
            : 'Unable to analyze this sheet image right now. Try selecting a single clean page or uploading MusicXML/MIDI.';
      res.status(status).json({ error: friendly });
    }
  });

  if (IS_PROD) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Concert MIDI Studio server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
