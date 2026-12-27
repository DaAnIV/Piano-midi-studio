import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface PdfDocumentHandle {
  doc: pdfjsLib.PDFDocumentProxy;
  destroy: () => Promise<void>;
}

/**
 * Loads a PDF file 100% locally in the browser for the built-in Reference Sheet Viewer.
 * Call `handle.destroy()` when closing or replacing the PDF to release worker memory.
 */
export async function loadPdfDocument(file: File): Promise<{
  handle: PdfDocumentHandle;
  pageCount: number;
}> {
  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer) });
  const doc = await loadingTask.promise;
  return {
    handle: {
      doc,
      destroy: () => loadingTask.destroy(),
    },
    pageCount: doc.numPages,
  };
}

/**
 * Renders a specific PDF page at high DPI (capped around 1750px width) as PNG
 * for crisp viewing alongside the interactive grand staff.
 */
export async function renderPdfPageHighRes(
  doc: pdfjsLib.PDFDocumentProxy,
  pageNumber: number
): Promise<{
  dataUrl: string;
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
  return {
    dataUrl,
    width: canvas.width,
    height: canvas.height,
  };
}
