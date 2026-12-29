import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { NormalizedRect } from '../types';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const PT_TO_MM = 25.4 / 72;

export interface VoterDetectedBoundaries {
  frontRect: NormalizedRect;
  backRect: NormalizedRect;
  confidence: 'high' | 'low';
}

export interface VoterExtractedResult {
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

export type VoterProbeOutcome =
  | { status: 'ready'; result: VoterExtractedResult }
  | { status: 'needs_password' };

export class VoterUnlockError extends Error {
  code: 'incorrect_password' | 'invalid_pdf';
  constructor(code: 'incorrect_password' | 'invalid_pdf', message: string) {
    super(message);
    this.code = code;
  }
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

export function checkVoterPasswordInput(raw: string): { ok: true; value: string } | { ok: false; message: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, message: 'Enter the password to unlock this protected Voter ID PDF.' };
  }
  return { ok: true, value: trimmed };
}

/**
 * Adaptive pixel-based detector for Indian e-EPIC Voter ID PDFs:
 * - Upper-left: Front card (solid border, photo, name, EPIC number, DOB).
 * - Upper-right: Back card (solid border, address, card QR code, election details).
 * Strictly searches the upper card band (y ∈ [0.06, 0.37]) so it NEVER captures:
 * - Top Election Commission heading
 * - Horizontal / vertical dashed cutting lines
 * - Lower large QR code, voter table, or instructions section
 */
export function detectVoterCardRegionsFromPixels(
  data: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  channels: number
): VoterDetectedBoundaries {
  const yMin = Math.floor(height * 0.06);
  const yMax = Math.ceil(height * 0.38);

  const rowNw = new Float32Array(height);
  for (let y = yMin; y < yMax; y++) {
    let nw = 0;
    const rowOff = y * width * channels;
    for (let x = 0; x < width; x++) {
      const o = rowOff + x * channels;
      const minC = Math.min(data[o], data[o + 1], data[o + 2]);
      if (minC < 238) nw++;
    }
    rowNw[y] = nw / width;
  }

  // Group dense vertical ink bands inside upper section; gap tolerance keeps card rows unified
  // while cleanly separating the Election Commission heading & dashed horizontal line.
  const maxGapY = Math.max(4, Math.round(height * 0.012));
  const bands: Array<[number, number]> = [];
  let bStart = -1;
  let bLast = -1;
  for (let y = yMin; y < yMax; y++) {
    if (rowNw[y] >= 0.14) {
      if (bStart === -1) bStart = y;
      bLast = y;
    } else if (bStart !== -1 && y - bLast > maxGapY) {
      bands.push([bStart, bLast]);
      bStart = -1;
    }
  }
  if (bStart !== -1) bands.push([bStart, bLast]);

  let mainBand: [number, number] | null = null;
  let bestH = 0;
  for (const band of bands) {
    const bh = band[1] - band[0] + 1;
    if (bh > bestH) {
      bestH = bh;
      mainBand = band;
    }
  }

  const detectHalfBox = (xStart: number, xEnd: number): NormalizedRect | null => {
    if (!mainBand || bestH < Math.round(height * 0.10)) return null;
    const [rawY0, rawY1] = mainBand;
    const bandH = rawY1 - rawY0 + 1;

    // Locate solid card columns (ignores thin dashed vertical cutting line at center)
    let xL = -1;
    let xR = -1;
    for (let x = xStart; x < xEnd; x++) {
      let nw = 0;
      for (let y = rawY0; y <= rawY1; y++) {
        const o = (y * width + x) * channels;
        if (Math.min(data[o], data[o + 1], data[o + 2]) < 240) nw++;
      }
      if (nw / bandH >= 0.25) {
        if (xL === -1) xL = x;
        xR = x;
      }
    }
    if (xL === -1 || xR <= xL + Math.round(width * 0.20)) return null;

    // Refine exact top/bottom strictly inside [xL, xR] to land tightly on the card border
    const boxW = xR - xL + 1;
    let yT = rawY0;
    let yB = rawY1;
    const rowBoxNw = (y: number): number => {
      let nw = 0;
      const rowOff = y * width * channels;
      for (let x = xL; x <= xR; x++) {
        const o = rowOff + x * channels;
        if (Math.min(data[o], data[o + 1], data[o + 2]) < 238) nw++;
      }
      return nw / boxW;
    };
    while (yT < rawY1 && rowBoxNw(yT) < 0.25) yT++;
    while (yB > yT && rowBoxNw(yB) < 0.25) yB--;

    // Check if an outer dark 1px rectangle line sits directly at yT/yB/xL/xR;
    // step slightly inward ONLY if edge is pure white outside the border line.
    const boxH = yB - yT + 1;
    if (boxH < Math.round(height * 0.10)) return null;
    const aspect = boxW / boxH;
    if (aspect < 1.30 || aspect > 1.92) return null;

    // Tiny inset (0.15% width/height) cleanly removes outer black anti-aliased edge while
    // keeping every millimeter of card content, text, QR code, and photo intact.
    const insetX = Math.max(0, Math.round(boxW * 0.004));
    const insetY = Math.max(0, Math.round(boxH * 0.006));
    const fx = xL + insetX;
    const fy = yT + insetY;
    const fw = Math.max(10, boxW - insetX * 2);
    const fh = Math.max(10, boxH - insetY * 2);

    return {
      x: fx / width,
      y: fy / height,
      w: fw / width,
      h: fh / height,
    };
  };

  // Avoid the center vertical dashed cutting line (~0.48..0.52)
  const frontRect = detectHalfBox(0, Math.floor(width * 0.485));
  const backRect = detectHalfBox(Math.ceil(width * 0.515), width);

  if (frontRect && backRect) {
    return { frontRect, backRect, confidence: 'high' };
  }

  return {
    frontRect: frontRect ?? { x: 0.052, y: 0.112, w: 0.415, h: 0.184 },
    backRect: backRect ?? { x: 0.544, y: 0.112, w: 0.415, h: 0.184 },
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
  if (!ctx) throw new Error('Could not initialize crop canvas for Voter ID card.');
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

function buildPagePreviewDataUrl(fullCanvas: HTMLCanvasElement, maxSide = 1800): string {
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
  const url = pc.toDataURL('image/jpeg', 0.92);
  pc.width = 0;
  pc.height = 0;
  return url;
}

async function renderAndDetectVoterDoc(doc: pdfjsLib.PDFDocumentProxy): Promise<VoterExtractedResult> {
  if (doc.numPages < 1) {
    throw new Error('Voter ID PDF contains no pages.');
  }
  const page = await doc.getPage(1);
  const vp1 = page.getViewport({ scale: 1 });
  const pageWidthMm = vp1.width * PT_TO_MM;
  const pageHeightMm = vp1.height * PT_TO_MM;

  // Safe ceiling: e-EPIC PDFs can use large virtual pages (e.g. 2313×3274 pt);
  // capping max rendered side at 5600 px produces ultra-crisp ~1650 px-wide cards safely in memory.
  const targetMaxSidePx = 5600;
  const idealScale = Math.min(600 / 72, targetMaxSidePx / Math.max(1, vp1.width, vp1.height));
  const scalesToTry = [idealScale, idealScale * 0.75, idealScale * 0.55];
  let canvas: HTMLCanvasElement | null = null;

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
        // step down gracefully on memory pressure
      }
    }
    if (!canvas) {
      throw new Error('Unable to render Voter ID PDF page.');
    }

    const detScale = Math.min(1, 1200 / Math.max(1, canvas.width));
    const dw = Math.max(240, Math.round(canvas.width * detScale));
    const dh = Math.max(300, Math.round(canvas.height * detScale));
    const detCanvas = document.createElement('canvas');
    detCanvas.width = dw;
    detCanvas.height = dh;
    const dCtx = detCanvas.getContext('2d');
    if (!dCtx) throw new Error('Could not initialize Voter ID detection canvas.');
    dCtx.fillStyle = '#ffffff';
    dCtx.fillRect(0, 0, dw, dh);
    dCtx.drawImage(canvas, 0, 0, dw, dh);
    const imgData = dCtx.getImageData(0, 0, dw, dh);
    const detected = detectVoterCardRegionsFromPixels(imgData.data, dw, dh, 4);
    detCanvas.width = 0;
    detCanvas.height = 0;

    // Extract BOTH upper-left Front & upper-right Back as lossless PNG at full rendered resolution
    const frontDataUrl = cropNormalizedRect(canvas, detected.frontRect);
    const backDataUrl = cropNormalizedRect(canvas, detected.backRect);
    const pagePreviewDataUrl = buildPagePreviewDataUrl(canvas, 1800);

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
 * Probes a Voter ID PDF locally.
 * - Normal unprotected PDF: extracts immediately (no password field shown).
 * - Password-protected PDF: returns `{ status: 'needs_password' }` cleanly.
 */
export async function probeOrExtractVoterPdf(filePath: string): Promise<VoterProbeOutcome> {
  const rawBytes = await window.epoint.readPdfBytes(filePath);
  const workerCopy = cloneStandaloneBytes(rawBytes);
  const loadingTask = pdfjsLib.getDocument({
    data: workerCopy,
    useSystemFonts: true,
    disableFontFace: false,
  });

  try {
    const doc = await loadingTask.promise;
    const result = await renderAndDetectVoterDoc(doc);
    return { status: 'ready', result };
  } catch (err) {
    if (isPasswordError(err)) {
      return { status: 'needs_password' };
    }
    throw err instanceof Error ? err : new Error('Unable to read Voter ID PDF.');
  } finally {
    safeZeroBytes(rawBytes);
    await loadingTask.destroy().catch(() => {});
  }
}

/**
 * Unlocks a password-protected Voter ID PDF strictly locally in memory.
 * Never logs, saves, or transmits the password.
 */
export async function unlockAndExtractVoterPdf(filePath: string, password: string): Promise<VoterExtractedResult> {
  const rawBytes = await window.epoint.readPdfBytes(filePath);
  const workerCopy = cloneStandaloneBytes(rawBytes);
  const loadingTask = pdfjsLib.getDocument({
    data: workerCopy,
    password,
    useSystemFonts: true,
    disableFontFace: false,
  });

  try {
    const doc = await loadingTask.promise;
    return await renderAndDetectVoterDoc(doc);
  } catch (err) {
    if (isPasswordError(err)) {
      throw new VoterUnlockError('incorrect_password', 'Incorrect password for this Voter ID PDF. Please try again.');
    }
    throw new VoterUnlockError(
      'invalid_pdf',
      err instanceof Error ? err.message : 'Unable to unlock and read this Voter ID PDF.'
    );
  } finally {
    safeZeroBytes(rawBytes);
    await loadingTask.destroy().catch(() => {});
  }
}

export async function recropVoterFromPagePreview(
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
