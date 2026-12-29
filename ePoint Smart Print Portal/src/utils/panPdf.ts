import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { NormalizedRect } from '../types';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const PT_TO_MM = 25.4 / 72;

export interface PanDetectedBoundaries {
  frontRect: NormalizedRect;
  backRect: NormalizedRect;
  confidence: 'high' | 'low';
}

export interface PanExtractedResult {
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

/**
 * Safely zeroes a main-thread Uint8Array WITHOUT throwing if an ArrayBuffer
 * was transferred (detached) to a Web Worker by PDF.js.
 */
function safeZeroBytes(buf: Uint8Array | null | undefined): void {
  if (!buf) return;
  try {
    if (buf.byteLength > 0 && buf.buffer && buf.buffer.byteLength > 0) {
      buf.fill(0);
    }
  } catch {
    // Buffer ownership was transferred to the PDF.js worker; worker releases it on destroy().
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
 * PAN PDF password validation (intentionally NOT Aadhaar's AAAA0000 regex!).
 * NSDL e-PAN uses DOB format DDMMYYYY (8 digits), and we always validate strictly
 * by attempting to decrypt the PDF itself.
 */
export function checkPanPasswordInput(raw: string): { ok: true; value: string } | { ok: false; message: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      ok: false,
      message: 'Please enter the PDF password (NSDL e-PAN uses Date of Birth: DDMMYYYY).',
    };
  }
  if (/\s/.test(trimmed)) {
    return {
      ok: false,
      message: 'Password must not contain spaces. Enter your PAN PDF password (e.g., DDMMYYYY).',
    };
  }
  return { ok: true, value: trimmed };
}

function findRuns(arr: Float32Array, threshold: number, minLen: number, maxGap = 3): Array<[number, number]> {
  const runs: Array<[number, number]> = [];
  let start = -1;
  let lastHit = -1;

  for (let i = 0; i < arr.length; i++) {
    if (arr[i] >= threshold) {
      if (start === -1) start = i;
      lastHit = i;
    } else if (start !== -1 && i - lastHit > maxGap) {
      if (lastHit - start + 1 >= minLen) runs.push([start, lastHit]);
      start = -1;
    }
  }
  if (start !== -1 && lastHit - start + 1 >= minLen) {
    runs.push([start, lastHit]);
  }
  return runs;
}

/**
 * Adaptive boundary detector calibrated for NSDL e-PAN PDFs (works across shifts/DPI/margins).
 * Scans the lower half of the rendered page upward for the lowest card-colored band,
 * isolates Front & Back card bodies, and refines onto each card's solid hairline border
 * while strictly excluding outer dotted cutting lines and white page margins.
 */
export function detectPanCardRegionsFromPixels(
  data: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  channels: number
): PanDetectedBoundaries {
  const ySearchStart = Math.floor(height * 0.48);

  const rowColored = new Float32Array(height);
  const rowNonWhite = new Float32Array(height);

  for (let y = ySearchStart; y < height; y++) {
    let colored = 0;
    let nonWhite = 0;
    const rowOff = y * width * channels;
    for (let x = 0; x < width; x++) {
      const o = rowOff + x * channels;
      const r = data[o];
      const g = data[o + 1];
      const b = data[o + 2];
      const maxC = r > g ? (r > b ? r : b) : (g > b ? g : b);
      const minC = r < g ? (r < b ? r : b) : (g < b ? g : b);
      if (minC < 238) nonWhite++;
      if (maxC - minC > 18) colored++;
    }
    rowColored[y] = colored / width;
    rowNonWhite[y] = nonWhite / width;
  }

  // Step 1: Locate the lowest substantial card-colored horizontal band (ignores instructions above & dotted lines!)
  const yRuns = findRuns(rowColored, 0.22, Math.max(12, Math.round(height * 0.08)), 4);
  if (yRuns.length > 0) {
    let [yTop, yBot] = yRuns[yRuns.length - 1];

    // Refine top & bottom outward onto solid dark card hairline border; stop strictly at pure white gap
    const maxExpandY = Math.max(4, Math.round(height * 0.015));
    for (let step = 0; step < maxExpandY && yTop > ySearchStart; step++) {
      const above = yTop - 1;
      if (rowNonWhite[above] >= 0.30) yTop = above;
      else break;
    }
    for (let step = 0; step < maxExpandY && yBot < height - 1; step++) {
      const below = yBot + 1;
      if (rowNonWhite[below] >= 0.30) yBot = below;
      else break;
    }

    const bandH = Math.max(1, yBot - yTop + 1);
    const colColored = new Float32Array(width);
    const colNonWhite = new Float32Array(width);

    for (let x = 0; x < width; x++) {
      let colored = 0;
      let nonWhite = 0;
      for (let y = yTop; y <= yBot; y++) {
        const o = (y * width + x) * channels;
        const r = data[o];
        const g = data[o + 1];
        const b = data[o + 2];
        const maxC = r > g ? (r > b ? r : b) : (g > b ? g : b);
        const minC = r < g ? (r < b ? r : b) : (g < b ? g : b);
        if (minC < 238) nonWhite++;
        if (maxC - minC > 18) colored++;
      }
      colColored[x] = colored / bandH;
      colNonWhite[x] = nonWhite / bandH;
    }

    const xRuns = findRuns(colColored, 0.16, Math.max(16, Math.round(width * 0.22)), 4);
    if (xRuns.length >= 2) {
      // Pick the two widest horizontal runs, ordered left -> right (Front -> Back)
      const twoLargest = [...xRuns]
        .sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]))
        .slice(0, 2)
        .sort((a, b) => a[0] - b[0]);

      let [fL, fR] = twoLargest[0];
      let [bL, bR] = twoLargest[1];

      // Refine each card's left/right edges outward across solid card border, stopping before white gap / dashed line
      const maxExpandX = Math.max(4, Math.round(width * 0.012));
      for (let step = 0; step < maxExpandX && fL > 0; step++) {
        if (colNonWhite[fL - 1] >= 0.35) fL--;
        else break;
      }
      for (let step = 0; step < maxExpandX && fR < bL - 2; step++) {
        if (colNonWhite[fR + 1] >= 0.35) fR++;
        else break;
      }
      for (let step = 0; step < maxExpandX && bL > fR + 2; step++) {
        if (colNonWhite[bL - 1] >= 0.35) bL--;
        else break;
      }
      for (let step = 0; step < maxExpandX && bR < width - 1; step++) {
        if (colNonWhite[bR + 1] >= 0.35) bR++;
        else break;
      }

      const fW = fR - fL + 1;
      const bW = bR - bL + 1;
      const fAspect = fW / bandH;
      const bAspect = bW / bandH;
      const widthRatio = Math.min(fW, bW) / Math.max(1, Math.max(fW, bW));
      const heightFrac = bandH / height;

      const looksValid =
        fR < bL &&
        fAspect >= 1.38 &&
        fAspect <= 1.78 &&
        bAspect >= 1.38 &&
        bAspect <= 1.78 &&
        widthRatio >= 0.88 &&
        heightFrac >= 0.10 &&
        heightFrac <= 0.35;

      if (looksValid) {
        return {
          frontRect: {
            x: fL / width,
            y: yTop / height,
            w: fW / width,
            h: bandH / height,
          },
          backRect: {
            x: bL / width,
            y: yTop / height,
            w: bW / width,
            h: bandH / height,
          },
          confidence: 'high',
        };
      }
    }
  }

  // Fallback lower-half split — flagged as 'low' confidence so UI opens/highlights Manual Crop Adjustment
  return {
    frontRect: { x: 0.115, y: 0.772, w: 0.393, h: 0.175 },
    backRect: { x: 0.518, y: 0.772, w: 0.393, h: 0.175 },
    confidence: 'low',
  };
}

function cropNormalizedRect(
  srcCanvas: HTMLCanvasElement,
  rect: NormalizedRect
): string {
  const sx = Math.max(0, Math.min(srcCanvas.width - 1, Math.round(rect.x * srcCanvas.width)));
  const sy = Math.max(0, Math.min(srcCanvas.height - 1, Math.round(rect.y * srcCanvas.height)));
  const sw = Math.max(1, Math.min(srcCanvas.width - sx, Math.round(rect.w * srcCanvas.width)));
  const sh = Math.max(1, Math.min(srcCanvas.height - sy, Math.round(rect.h * srcCanvas.height)));

  const c = document.createElement('canvas');
  c.width = sw;
  c.height = sh;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('Could not initialize crop canvas for PAN card.');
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

function buildPagePreviewDataUrl(fullCanvas: HTMLCanvasElement, maxSide = 1400): string {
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
  const url = pc.toDataURL('image/jpeg', 0.90);
  pc.width = 0;
  pc.height = 0;
  return url;
}

function cropBandRect(
  bandCanvas: HTMLCanvasElement,
  rect: NormalizedRect,
  bandY0: number,
  bandY1: number
): string {
  const bandHNorm = Math.max(0.001, bandY1 - bandY0);
  const sx = Math.max(0, Math.min(bandCanvas.width - 1, Math.round(rect.x * bandCanvas.width)));
  const sy = Math.max(0, Math.min(bandCanvas.height - 1, Math.round(((rect.y - bandY0) / bandHNorm) * bandCanvas.height)));
  const sw = Math.max(1, Math.min(bandCanvas.width - sx, Math.round(rect.w * bandCanvas.width)));
  const sh = Math.max(1, Math.min(bandCanvas.height - sy, Math.round((rect.h / bandHNorm) * bandCanvas.height)));

  const c = document.createElement('canvas');
  c.width = sw;
  c.height = sh;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('Could not initialize high-DPI PAN crop canvas.');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, sw, sh);
  ctx.drawImage(bandCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
  const url = c.toDataURL('image/png');
  c.width = 0;
  c.height = 0;
  return url;
}

async function renderAndDetectPanDoc(
  doc: pdfjsLib.PDFDocumentProxy,
  sourcePagePreviewOverride?: string
): Promise<PanExtractedResult> {
  if (doc.numPages < 1) {
    throw new Error('PAN PDF contains no pages.');
  }
  const page = await doc.getPage(1);
  const vp1 = page.getViewport({ scale: 1 });
  const pageWidthMm = vp1.width * PT_TO_MM;
  const pageHeightMm = vp1.height * PT_TO_MM;

  // Step 1: Fast detection & high-quality manual-crop preview render (~324 DPI)
  const viewport = page.getViewport({ scale: 4.5 });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    page.cleanup();
    throw new Error('Could not initialize canvas for PAN PDF extraction.');
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  try {
    await page.render({ canvas, canvasContext: ctx, viewport }).promise;

    // Run adaptive detection on a fast downsampled copy (~1000px wide) so UI stays instant
    const detScale = Math.min(1, 1000 / Math.max(1, canvas.width));
    const dw = Math.max(100, Math.round(canvas.width * detScale));
    const dh = Math.max(100, Math.round(canvas.height * detScale));
    const detCanvas = document.createElement('canvas');
    detCanvas.width = dw;
    detCanvas.height = dh;
    const dCtx = detCanvas.getContext('2d');
    if (!dCtx) throw new Error('Could not initialize detection canvas.');
    dCtx.fillStyle = '#ffffff';
    dCtx.fillRect(0, 0, dw, dh);
    dCtx.drawImage(canvas, 0, 0, dw, dh);
    const imgData = dCtx.getImageData(0, 0, dw, dh);
    const detected = detectPanCardRegionsFromPixels(imgData.data, dw, dh, 4);
    detCanvas.width = 0;
    detCanvas.height = 0;

    // Step 2: Re-render ONLY the detected card band at 600 DPI (scale = 600/72) so QR code,
    // signature, photograph, and microtext preserve razor-sharp vector clarity without bloating RAM.
    let frontDataUrl: string;
    let backDataUrl: string;
    try {
      const targetScale = 600 / 72;
      const hiVp = page.getViewport({ scale: targetScale });
      const bandY0 = Math.max(0, Math.min(detected.frontRect.y, detected.backRect.y) - 0.015);
      const bandY1 = Math.min(
        1,
        Math.max(detected.frontRect.y + detected.frontRect.h, detected.backRect.y + detected.backRect.h) + 0.015
      );
      const bandOffsetY = bandY0 * hiVp.height;
      const bandW = Math.max(1, Math.round(hiVp.width));
      const bandH = Math.max(1, Math.round((bandY1 - bandY0) * hiVp.height));

      const bandCanvas = document.createElement('canvas');
      bandCanvas.width = bandW;
      bandCanvas.height = bandH;
      const bCtx = bandCanvas.getContext('2d');
      if (!bCtx) throw new Error('Band canvas init failed.');
      bCtx.fillStyle = '#ffffff';
      bCtx.fillRect(0, 0, bandW, bandH);
      await page.render({
        canvas: bandCanvas,
        canvasContext: bCtx,
        viewport: hiVp,
        transform: [1, 0, 0, 1, 0, -bandOffsetY],
      }).promise;

      frontDataUrl = cropBandRect(bandCanvas, detected.frontRect, bandY0, bandY1);
      backDataUrl = cropBandRect(bandCanvas, detected.backRect, bandY0, bandY1);
      bandCanvas.width = 0;
      bandCanvas.height = 0;
    } catch {
      frontDataUrl = cropNormalizedRect(canvas, detected.frontRect);
      backDataUrl = cropNormalizedRect(canvas, detected.backRect);
    }

    const pagePreviewDataUrl = sourcePagePreviewOverride ?? buildPagePreviewDataUrl(canvas, 1800);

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
    canvas.width = 0;
    canvas.height = 0;
  }
}

export type PanPdfProbeResult =
  | { protected: true }
  | { protected: false; extracted: PanExtractedResult };

/**
 * Probes a PAN PDF strictly locally in memory using a fresh transferable buffer copy.
 */
export async function probeOrExtractPanPdf(filePath: string): Promise<PanPdfProbeResult> {
  const rawBytes = await window.epoint.readPdfBytes(filePath);
  const workerCopy = cloneStandaloneBytes(rawBytes);
  const loadingTask = pdfjsLib.getDocument({
    data: workerCopy,
    useSystemFonts: true,
    disableFontFace: false,
  });

  try {
    const doc = await loadingTask.promise;
    const extracted = await renderAndDetectPanDoc(doc);
    return { protected: false, extracted };
  } catch (err) {
    if (isPasswordError(err)) {
      return { protected: true };
    }
    throw err instanceof Error ? err : new Error('Unable to read PAN PDF.');
  } finally {
    safeZeroBytes(rawBytes);
    await loadingTask.destroy().catch(() => {});
  }
}

export class PanUnlockError extends Error {
  code: 'INVALID_INPUT' | 'INCORRECT_PASSWORD' | 'PDF_ERROR';

  constructor(code: 'INVALID_INPUT' | 'INCORRECT_PASSWORD' | 'PDF_ERROR', message: string) {
    super(message);
    this.name = 'PanUnlockError';
    this.code = code;
  }
}

/**
 * Unlocks a password-protected NSDL e-PAN PDF 100% locally in memory and extracts Front & Back.
 * Never persists, logs, or transmits the password or decrypted PDF bytes.
 */
export async function unlockAndExtractPanPdf(
  filePath: string,
  rawPassword: string
): Promise<PanExtractedResult> {
  const check = checkPanPasswordInput(rawPassword);
  if (!check.ok) {
    throw new PanUnlockError('INVALID_INPUT', check.message);
  }

  const rawBytes = await window.epoint.readPdfBytes(filePath);
  const workerCopy = cloneStandaloneBytes(rawBytes);
  const loadingTask = pdfjsLib.getDocument({
    data: workerCopy,
    password: check.value,
    useSystemFonts: true,
    disableFontFace: false,
  });

  try {
    const doc = await loadingTask.promise;
    return await renderAndDetectPanDoc(doc);
  } catch (err) {
    if (isPasswordError(err)) {
      throw new PanUnlockError(
        'INCORRECT_PASSWORD',
        'Incorrect password for this PAN PDF. For NSDL e-PAN, use Date of Birth as DDMMYYYY and retry.'
      );
    }
    throw new PanUnlockError(
      'PDF_ERROR',
      err instanceof Error ? err.message : 'Unable to unlock or read this PAN PDF.'
    );
  } finally {
    safeZeroBytes(rawBytes);
    await loadingTask.destroy().catch(() => {});
  }
}

/**
 * Re-crops Front & Back from the in-memory page preview when the user adjusts crop manually.
 * Does NOT require re-entering the PDF password.
 */
export async function recropFromPagePreview(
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
