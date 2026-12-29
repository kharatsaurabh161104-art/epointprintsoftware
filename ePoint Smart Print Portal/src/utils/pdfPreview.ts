import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const taskCache = new Map<string, pdfjsLib.PDFDocumentLoadingTask>();
const docCache = new Map<string, Promise<pdfjsLib.PDFDocumentProxy>>();

export async function loadPdfDocument(filePath: string): Promise<pdfjsLib.PDFDocumentProxy> {
  const existing = docCache.get(filePath);
  if (existing) return existing;

  const loadPromise = (async () => {
    const bytes = await window.epoint.readPdfBytes(filePath);
    const copy = bytes.slice();
    const loadingTask = pdfjsLib.getDocument({
      data: copy,
      useSystemFonts: true,
      disableFontFace: false,
    });
    taskCache.set(filePath, loadingTask);
    return loadingTask.promise;
  })();

  docCache.set(filePath, loadPromise);
  loadPromise.catch(() => {
    docCache.delete(filePath);
    taskCache.delete(filePath);
  });
  return loadPromise;
}

export function evictPdfDocument(filePath: string): void {
  docCache.delete(filePath);
  const task = taskCache.get(filePath);
  if (!task) return;
  taskCache.delete(filePath);
  void task.destroy().catch(() => {
    // ignore cleanup errors
  });
}

export async function renderPdfPageToDataUrl(
  filePath: string,
  pageNumber: number,
  targetWidth = 220
): Promise<string> {
  const doc = await loadPdfDocument(filePath);
  const clamped = Math.max(1, Math.min(doc.numPages, pageNumber));
  const page = await doc.getPage(clamped);
  const baseViewport = page.getViewport({ scale: 1 });
  const scale = targetWidth / Math.max(1, baseViewport.width);
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize 2D canvas for PDF preview.');
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({
    canvas,
    canvasContext: ctx,
    viewport,
  }).promise;

  const url = canvas.toDataURL('image/jpeg', 0.8);
  page.cleanup();
  return url;
}

export async function renderPdfThumbnails(
  filePath: string,
  maxPages = 4,
  targetWidth = 170
): Promise<{ thumbnails: string[]; pageCount: number }> {
  const doc = await loadPdfDocument(filePath);
  const count = Math.min(doc.numPages, maxPages);
  const thumbnails: string[] = [];
  for (let i = 1; i <= count; i++) {
    const thumb = await renderPdfPageToDataUrl(filePath, i, targetWidth);
    thumbnails.push(thumb);
  }
  return { thumbnails, pageCount: doc.numPages };
}
