import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { NormalizedRect } from '../types';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const PT_TO_MM = 25.4 / 72;

export interface AyushmanDetectedBoundaries {
  frontRect: NormalizedRect;
  backRect: NormalizedRect;
  confidence: 'high' | 'low';
}

export interface AyushmanExtractedResult {
  frontDataUrl: string;
  backDataUrl: string;
  frontWidthMm: number;
  frontHeightMm: number;
  backWidthMm: number;
  backHeightMm: number;
  pageWidthMm: number;
  pageHeightMm: number;
  pagePreviewDataUrl: string;
  frontRect: NormalizedRect;
  backRect: NormalizedRect;
  confidence: 'high' | 'low';
}

function safeZeroBytes(buf: Uint8Array | null | undefined): void {
  if (!buf) return;
  try {
    if (buf.byteLength > 0 && buf.buffer && buf.buffer.byteLength > 0) {
      buf.fill(0);
    }
  } catch {
    // Transferred buffer owned by PDF.js worker; released on destroy().
  }
}

function cloneStandaloneBytes(src: Uint8Array): Uint8Array {
  const copy = new Uint8Array(src.byteLength);
  copy.set(src);
  return copy;
}

function isPasswordError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: number };
  if (e.name === 'PasswordException') return true;
  return (
    e.code === pdfjsLib.PasswordResponses.NEED_PASSWORD ||
    e.code === pdfjsLib.PasswordResponses.INCORRECT_PASSWORD
  );
}

/**
 * Adaptive pixel-based detector for Ayushman Card PDFs (AB PM-JAY / MJPJAY):
 * - Left half: solid colored Front card (orange header + photo + QR + green footer).
 * - Right half: informational Reverse section on white background, automatically
 *   excluding unrelated top-right timestamp headers like "Card Generated on : ...".
 * Works across wide landscape sheets (e.g. 850×300 pt) and portrait A4 variants.
 */
export function detectAyushmanCardRegionsFromPixels(
  data: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  channels: number
): AyushmanDetectedBoundaries {
  const midX = Math.floor(width * 0.5);
  const leftW = Math.max(1, midX);
  const rightW = Math.max(1, width - midX);

  // ── 1. FRONT CARD (Left Half: strong orange/green horizontal bands) ──
  const leftRowColored = new Float32Array(height);
  const leftRowNonWhite = new Float32Array(height);
  for (let y = 0; y < height; y++) {
    let colored = 0;
    let nonWhite = 0;
    const rowOff = y * width * channels;
    for (let x = 0; x < midX; x++) {
      const o = rowOff + x * channels;
      const r = data[o];
      const g = data[o + 1];
      const b = data[o + 2];
      const maxC = r > g ? (r > b ? r : b) : (g > b ? g : b);
      const minC = r < g ? (r < b ? r : b) : (g < b ? g : b);
      if (minC < 235) nonWhite++;
      if (maxC - minC > 22) colored++;
    }
    leftRowColored[y] = colored / leftW;
    leftRowNonWhite[y] = nonWhite / leftW;
  }

  let fTop = -1;
  let fBot = -1;
  for (let y = 0; y < height; y++) {
    if (leftRowColored[y] >= 0.22) {
      if (fTop === -1) fTop = y;
      fBot = y;
    }
  }

  let frontRect: NormalizedRect | null = null;
  if (fTop !== -1 && fBot > fTop + Math.round(height * 0.12)) {
    const maxExpandY = Math.max(3, Math.round(height * 0.012));
    for (let s = 0; s < maxExpandY && fTop > 0; s++) {
      if (leftRowNonWhite[fTop - 1] >= 0.25) fTop--;
      else break;
    }
    for (let s = 0; s < maxExpandY && fBot < height - 1; s++) {
      if (leftRowNonWhite[fBot + 1] >= 0.25) fBot++;
      else break;
    }

    const fBandH = Math.max(1, fBot - fTop + 1);
    const leftColColored = new Float32Array(midX);
    const leftColNonWhite = new Float32Array(midX);
    for (let x = 0; x < midX; x++) {
      let colored = 0;
      let nonWhite = 0;
      for (let y = fTop; y <= fBot; y++) {
        const o = (y * width + x) * channels;
        const r = data[o];
        const g = data[o + 1];
        const b = data[o + 2];
        const maxC = r > g ? (r > b ? r : b) : (g > b ? g : b);
        const minC = r < g ? (r < b ? r : b) : (g < b ? g : b);
        if (minC < 235) nonWhite++;
        if (maxC - minC > 22) colored++;
      }
      leftColColored[x] = colored / fBandH;
      leftColNonWhite[x] = nonWhite / fBandH;
    }

    let fL = -1;
    let fR = -1;
    for (let x = 0; x < midX; x++) {
      if (leftColColored[x] >= 0.14) {
        if (fL === -1) fL = x;
        fR = x;
      }
    }

    if (fL !== -1 && fR > fL + Math.round(width * 0.15)) {
      const maxExpandX = Math.max(3, Math.round(width * 0.01));
      for (let s = 0; s < maxExpandX && fL > 0; s++) {
        if (leftColNonWhite[fL - 1] >= 0.30) fL--;
        else break;
      }
      for (let s = 0; s < maxExpandX && fR < midX - 1; s++) {
        if (leftColNonWhite[fR + 1] >= 0.30) fR++;
        else break;
      }

      const fW = fR - fL + 1;
      const fAspect = fW / fBandH;
      if (fAspect >= 1.25 && fAspect <= 2.35) {
        frontRect = {
          x: fL / width,
          y: fTop / height,
          w: fW / width,
          h: fBandH / height,
        };
      }
    }
  }

  // ── 2. REVERSE / INFORMATIONAL SECTION (Right Half: skip top timestamp header) ──
  const rightRowInk = new Float32Array(height);
  for (let y = 0; y < height; y++) {
    let ink = 0;
    const rowOff = y * width * channels;
    for (let x = midX; x < width; x++) {
      const o = rowOff + x * channels;
      const minC = Math.min(data[o], data[o + 1], data[o + 2]);
      if (minC < 228) ink++;
    }
    rightRowInk[y] = ink / rightW;
  }

  // Group horizontal ink bands with a gap tolerance large enough to merge wrapped bullets
  // but small enough to isolate the top-right "Card Generated on : ..." line.
  const minInkRow = 0.004;
  const maxGapRows = Math.max(6, Math.round(height * 0.036));
  const bands: Array<[number, number]> = [];
  let bStart = -1;
  let bLast = -1;
  for (let y = 0; y < height; y++) {
    if (rightRowInk[y] >= minInkRow) {
      if (bStart === -1) bStart = y;
      bLast = y;
    } else if (bStart !== -1 && y - bLast > maxGapRows) {
      bands.push([bStart, bLast]);
      bStart = -1;
    }
  }
  if (bStart !== -1) bands.push([bStart, bLast]);

  // Select the tallest non-header band (ignores thin timestamp lines in top-right)
  let mainBand: [number, number] | null = null;
  let bestHeight = 0;
  for (const band of bands) {
    const bh = band[1] - band[0] + 1;
    if (bh > bestHeight) {
      bestHeight = bh;
      mainBand = band;
    }
  }

  let backRect: NormalizedRect | null = null;
  if (mainBand && bestHeight >= Math.round(height * 0.14)) {
    const [rTopRaw, rBotRaw] = mainBand;
    // Find tight left/right ink bounds strictly inside mainBand
    let rL = -1;
    let rR = -1;
    for (let x = midX; x < width; x++) {
      let colInk = 0;
      for (let y = rTopRaw; y <= rBotRaw; y++) {
        const o = (y * width + x) * channels;
        if (Math.min(data[o], data[o + 1], data[o + 2]) < 228) {
          colInk++;
        }
      }
      if (colInk >= 2) {
        if (rL === -1) rL = x;
        rR = x;
      }
    }

    if (rL !== -1 && rR > rL + Math.round(width * 0.15)) {
      // Gentle clean padding so text descenders, borders, and QR edges never clip
      const padX = Math.round(width * 0.012);
      const padY = Math.round(height * 0.025);
      const minAllowedTop = bands.length > 1 && bands[0][1] < rTopRaw ? bands[0][1] + Math.round(height * 0.01) : 0;

      const x0 = Math.max(midX, rL - padX);
      const x1 = Math.min(width - 1, rR + padX);
      const y0 = Math.max(minAllowedTop, rTopRaw - padY);
      const y1 = Math.min(height - 1, rBotRaw + padY);

      backRect = {
        x: x0 / width,
        y: y0 / height,
        w: (x1 - x0 + 1) / width,
        h: (y1 - y0 + 1) / height,
      };
    }
  }

  if (frontRect && backRect) {
    return { frontRect, backRect, confidence: 'high' };
  }

  return {
    frontRect: frontRect ?? { x: 0.08, y: 0.25, w: 0.38, h: 0.58 },
    backRect: backRect ?? { x: 0.52, y: 0.30, w: 0.42, h: 0.55 },
    confidence: 'low',
  };
}

function cropNormalizedRect(srcCanvas: HTMLCanvasElement, rect: NormalizedRect): string {
  const sx = Math.max(0, Math.min(srcCanvas.width - 1, Math.round(rect.x * srcCanvas.width)));
  const sy = Math.max(0, Math.min(srcCanvas.height - 1, Math.round(rect.y * srcCanvas.height)));
  const sw = Math.max(1, Math.min(srcCanvas.width - sx, Math.round(rect.w * srcCanvas.width)));
  const sh = Math.max(1, Math.min(srcCanvas.height - sy, Math.round(rect.h * srcCanvas.height)));

  const c = document.createElement('canvas');
  c.width = sw;
  c.height = sh;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('Could not initialize crop canvas for Ayushman card.');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, sw, sh);
  ctx.drawImage(srcCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
  const url = c.toDataURL('image/png');
  c.width = 0;
  c.height = 0;
  return url;
}

function buildPagePreviewDataUrl(fullCanvas: HTMLCanvasElement, maxSide = 2200): string {
  const scale = Math.min(1, maxSide / Math.max(fullCanvas.width, fullCanvas.height));
  const pw = Math.max(1, Math.round(fullCanvas.width * scale));
  const ph = Math.max(1, Math.round(fullCanvas.height * scale));
  const pc = document.createElement('canvas');
  pc.width = pw;
  pc.height = ph;
  const ctx = pc.getContext('2d');
  if (!ctx) return '';
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, pw, ph);
  ctx.drawImage(fullCanvas, 0, 0, pw, ph);
  const url = pc.toDataURL('image/jpeg', 0.94);
  pc.width = 0;
  pc.height = 0;
  return url;
}

async function renderAndDetectAyushmanDoc(doc: pdfjsLib.PDFDocumentProxy): Promise<AyushmanExtractedResult> {
  if (doc.numPages < 1) {
    throw new Error('Ayushman PDF contains no pages.');
  }
  const page = await doc.getPage(1);
  const vp1 = page.getViewport({ scale: 1 });
  const pageWidthMm = vp1.width * PT_TO_MM;
  const pageHeightMm = vp1.height * PT_TO_MM;

  // Render at high resolution (600 DPI = scale 600/72 ≈ 8.333 on compact 850×300 pt Ayushman sheets;
  // automatically caps to safe pixel ceiling so large portrait A4 variants stay memory-safe!)
  const targetMaxSidePx = 7200;
  const idealScale = Math.min(600 / 72, targetMaxSidePx / Math.max(1, vp1.width, vp1.height));
  let canvas: HTMLCanvasElement | null = null;
  const scalesToTry = [idealScale, 4.5, 3.0];

  try {
    for (const s of scalesToTry) {
      try {
        const vp = page.getViewport({ scale: s });
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(vp.width));
        c.height = Math.max(1, Math.round(vp.height));
        const ctx = c.getContext('2d');
        if (!ctx) continue;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, c.width, c.height);
        await page.render({ canvas: c, canvasContext: ctx, viewport: vp }).promise;
        canvas = c;
        break;
      } catch {
        // step down scale gently on memory pressure
      }
    }
    if (!canvas) {
      throw new Error('Unable to render Ayushman PDF page.');
    }

    // Fast adaptive detection on ~1200 px-wide proxy
    const detScale = Math.min(1, 1200 / Math.max(1, canvas.width));
    const dw = Math.max(120, Math.round(canvas.width * detScale));
    const dh = Math.max(60, Math.round(canvas.height * detScale));
    const detCanvas = document.createElement('canvas');
    detCanvas.width = dw;
    detCanvas.height = dh;
    const dCtx = detCanvas.getContext('2d');
    if (!dCtx) throw new Error('Could not initialize detection canvas.');
    dCtx.fillStyle = '#ffffff';
    dCtx.fillRect(0, 0, dw, dh);
    dCtx.drawImage(canvas, 0, 0, dw, dh);
    const imgData = dCtx.getImageData(0, 0, dw, dh);
    const detected = detectAyushmanCardRegionsFromPixels(imgData.data, dw, dh, 4);
    detCanvas.width = 0;
    detCanvas.height = 0;

    // Extract Front & Reverse directly from the FULL high-resolution canvas as lossless PNG!
    const frontDataUrl = cropNormalizedRect(canvas, detected.frontRect);
    const backDataUrl = cropNormalizedRect(canvas, detected.backRect);
    const pagePreviewDataUrl = buildPagePreviewDataUrl(canvas, 2200);

    return {
      frontDataUrl,
      backDataUrl,
      frontWidthMm: +(detected.frontRect.w * pageWidthMm).toFixed(2),
      frontHeightMm: +(detected.frontRect.h * pageHeightMm).toFixed(2),
      backWidthMm: +(detected.backRect.w * pageWidthMm).toFixed(2),
      backHeightMm: +(detected.backRect.h * pageHeightMm).toFixed(2),
      pageWidthMm: +pageWidthMm.toFixed(2),
      pageHeightMm: +pageHeightMm.toFixed(2),
      pagePreviewDataUrl,
      frontRect: detected.frontRect,
      backRect: detected.backRect,
      confidence: detected.confidence,
    };
  } finally {
    page.cleanup();
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}

/**
 * Extracts an Ayushman PDF strictly locally in memory (no password required or prompted).
 */
export async function extractAyushmanPdf(filePath: string): Promise<AyushmanExtractedResult> {
  const rawBytes = await window.epoint.readPdfBytes(filePath);
  const workerCopy = cloneStandaloneBytes(rawBytes);
  const loadingTask = pdfjsLib.getDocument({
    data: workerCopy,
    useSystemFonts: true,
    disableFontFace: false,
  });

  try {
    const doc = await loadingTask.promise;
    return await renderAndDetectAyushmanDoc(doc);
  } catch (err) {
    if (isPasswordError(err)) {
      throw new Error('This PDF appears to be password-protected. Standard Ayushman e-Cards do not require a password.');
    }
    throw err instanceof Error ? err : new Error('Unable to read Ayushman PDF.');
  } finally {
    safeZeroBytes(rawBytes);
    await loadingTask.destroy().catch(() => {});
  }
}

/**
 * Re-crops Front & Reverse from the high-res in-memory page preview when user adjusts manually.
 */
export async function recropAyushmanFromPagePreview(
  pagePreviewDataUrl: string,
  frontRect: NormalizedRect,
  backRect: NormalizedRect,
  pageWidthMm: number,
  pageHeightMm: number
): Promise<{
  frontDataUrl: string;
  backDataUrl: string;
  frontWidthMm: number;
  frontHeightMm: number;
  backWidthMm: number;
  backHeightMm: number;
}> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Failed to load page preview for recropping.'));
    el.src = pagePreviewDataUrl;
  });

  const c = document.createElement('canvas');
  c.width = img.naturalWidth || img.width;
  c.height = img.naturalHeight || img.height;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('Could not initialize recrop canvas.');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0);

  try {
    return {
      frontDataUrl: cropNormalizedRect(c, frontRect),
      backDataUrl: cropNormalizedRect(c, backRect),
      frontWidthMm: +(frontRect.w * pageWidthMm).toFixed(2),
      frontHeightMm: +(frontRect.h * pageHeightMm).toFixed(2),
      backWidthMm: +(backRect.w * pageWidthMm).toFixed(2),
      backHeightMm: +(backRect.h * pageHeightMm).toFixed(2),
    };
  } finally {
    c.width = 0;
    c.height = 0;
  }
}
