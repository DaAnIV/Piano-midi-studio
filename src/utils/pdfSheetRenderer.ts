import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { RenderedPdfPage } from '../types/training';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export type PdfDocumentHandle = pdfjsLib.PDFDocumentProxy;

/**
 * Loads a PDF file 100% locally in the browser and renders crisp preview thumbnails
 * for up to 16 pages so the user can view the sheet and select exact pages to analyze.
 */
export async function loadPdfDocumentWithPreviews(
  file: File,
  maxPreviewPages = 16
): Promise<{
  doc: PdfDocumentHandle;
  pageCount: number;
  pages: RenderedPdfPage[];
}> {
  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
  const doc = await loadingTask.promise;

  const pageCount = doc.numPages;
  const limit = Math.min(pageCount, maxPreviewPages);
  const pages: RenderedPdfPage[] = [];

  for (let p = 1; p <= limit; p++) {
    const page = await doc.getPage(p);
    const baseViewport = page.getViewport({ scale: 1 });
    const targetThumbWidth = 360;
    const scale = Math.min(1.1, targetThumbWidth / Math.max(1, baseViewport.width));
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
    }

    pages.push({
      pageNumber: p,
      thumbnailUrl: canvas.toDataURL('image/jpeg', 0.86),
      width: canvas.width,
      height: canvas.height,
    });
  }

  return { doc, pageCount, pages };
}

/**
 * Renders a specific PDF page at high DPI (capped around 1900px width) as PNG
 * for crisp side-by-side viewing and high-accuracy optical note extraction.
 */
export async function renderPdfPageHighRes(
  doc: PdfDocumentHandle,
  pageNumber: number
): Promise<{
  dataUrl: string;
  base64: string;
  mimeType: 'image/png';
  width: number;
  height: number;
}> {
  const page = await doc.getPage(pageNumber);
  const baseViewport = page.getViewport({ scale: 1 });
  const targetWidth = 1750;
  const scale = Math.max(1.2, Math.min(2.4, targetWidth / Math.max(1, baseViewport.width)));
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Browser canvas context unavailable for PDF rendering.');
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: ctx, viewport }).promise;

  const dataUrl = canvas.toDataURL('image/png');
  const base64 = dataUrl.split(',')[1] ?? '';

  return {
    dataUrl,
    base64,
    mimeType: 'image/png',
    width: canvas.width,
    height: canvas.height,
  };
}
