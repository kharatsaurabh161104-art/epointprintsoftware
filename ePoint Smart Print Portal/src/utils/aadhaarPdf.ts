import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { AADHAAR_PDF_REF } from './aadhaarLayout';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

// Exact required Aadhaar PDF password format: 4 uppercase English letters + 4 digits (e.g. SAUR2004)
export const AADHAAR_PASSWORD_REGEX = /^[A-Z]{4}[0-9]{4}$/;

export function normalizeAadhaarPassword(raw: string): string {
  return raw.toUpperCase();
}

export function validateAadhaarPassword(
  raw: string
): { ok: true; value: string } | { ok: false; message: string } {
  const upper = normalizeAadhaarPassword(raw);
  if (upper.length === 0) {
    return {
      ok: false,
      message: 'Please enter the 8-character PDF password (format: AAAA0000, e.g., SAUR2004).',
    };
  }
  if (/\s/.test(upper)) {
    return {
      ok: false,
      message: 'Password must not contain spaces. Use 4 uppercase letters followed by 4 digits (e.g., SAUR2004).',
    };
  }
  if (/[^A-Z0-9]/.test(upper)) {
    return {
      ok: false,
      message: 'Password must not contain special characters. Only letters (A–Z) and digits (0–9) are allowed.',
    };
  }
  if (upper.length !== 8) {
    return {
      ok: false,
      message: `Password must be exactly 8 characters (currently ${upper.length}). Format: AAAA0000 (e.g., SAUR2004).`,
    };
  }
  if (!AADHAAR_PASSWORD_REGEX.test(upper)) {
    return {
      ok: false,
      message: 'Invalid password format. First 4 characters must be letters (A–Z) and last 4 must be digits (0–9), e.g., SAUR2004.',
    };
  }
  return { ok: true, value: upper };
}

/**
 * Crops Front & Back cards from a rendered e-Aadhaar page canvas using the exact
 * coordinates from assets/aadhar.html while preserving native aspect ratio (zero stretching).
 */
function cropAadhaarSidesFromPageCanvas(pageCanvas: HTMLCanvasElement): {
  frontDataUrl: string;
  backDataUrl: string;
} {
  const imgW = pageCanvas.width;
  const imgH = pageCanvas.height;
  const pxPerMmX = imgW / AADHAAR_PDF_REF.pageWidthMm;
  const pxPerMmY = imgH / AADHAAR_PDF_REF.pageHeightMm;

  const cropTopPx = AADHAAR_PDF_REF.cropTopMm * pxPerMmY;
  const cropBottomPx = AADHAAR_PDF_REF.cropBottomMm * pxPerMmY;
  const cropH = Math.max(1, Math.round(imgH - cropTopPx - cropBottomPx));

  const frontLeftPx = Math.round(AADHAAR_PDF_REF.frontLeftMm * pxPerMmX);
  const frontRightPx = Math.round(AADHAAR_PDF_REF.frontRightMm * pxPerMmX);
  const frontW = Math.max(1, imgW - frontLeftPx - frontRightPx);

  const backLeftPx = Math.round(AADHAAR_PDF_REF.backLeftMm * pxPerMmX);
  const backRightPx = Math.round(AADHAAR_PDF_REF.backRightMm * pxPerMmX);
  const backW = Math.max(1, imgW - backLeftPx - backRightPx);

  const frontCanvas = document.createElement('canvas');
  frontCanvas.width = frontW;
  frontCanvas.height = cropH;
  const fCtx = frontCanvas.getContext('2d');
  if (!fCtx) throw new Error('Could not initialize canvas for Front card extraction.');
  fCtx.imageSmoothingEnabled = true;
  fCtx.imageSmoothingQuality = 'high';
  fCtx.fillStyle = '#ffffff';
  fCtx.fillRect(0, 0, frontW, cropH);
  fCtx.drawImage(pageCanvas, frontLeftPx, Math.round(cropTopPx), frontW, cropH, 0, 0, frontW, cropH);
  const frontDataUrl = frontCanvas.toDataURL('image/png');
  frontCanvas.width = 0;
  frontCanvas.height = 0;

  const backCanvas = document.createElement('canvas');
  backCanvas.width = backW;
  backCanvas.height = cropH;
  const bCtx = backCanvas.getContext('2d');
  if (!bCtx) throw new Error('Could not initialize canvas for Back card extraction.');
  bCtx.imageSmoothingEnabled = true;
  bCtx.imageSmoothingQuality = 'high';
  bCtx.fillStyle = '#ffffff';
  bCtx.fillRect(0, 0, backW, cropH);
  bCtx.drawImage(pageCanvas, backLeftPx, Math.round(cropTopPx), backW, cropH, 0, 0, backW, cropH);
  const backDataUrl = backCanvas.toDataURL('image/png');
  backCanvas.width = 0;
  backCanvas.height = 0;

  return { frontDataUrl, backDataUrl };
}

async function renderAndExtractFromDoc(doc: pdfjsLib.PDFDocumentProxy): Promise<{
  frontDataUrl: string;
  backDataUrl: string;
}> {
  if (doc.numPages < 1) {
    throw new Error('PDF contains no pages.');
  }
  const page = await doc.getPage(1);
  // Render only the lower e-Aadhaar card band at 600 DPI (scale = 600/72 ≈ 8.333) for razor-sharp
  // QR code, photo, and microtext while keeping peak canvas RAM ~28 MB instead of 140 MB+.
  // Automatically falls back to full-page scale 5.0 (~360 DPI) if the browser hits memory limits.
  const fullVp1 = page.getViewport({ scale: 1 });
  const targetScale = 600 / 72; // 600 DPI (upgraded from 360 DPI, no 300 DPI cap!)
  const bandMarginMm = 2.0;
  const bandTopMm = Math.max(0, AADHAAR_PDF_REF.cropTopMm - bandMarginMm);
  const bandBottomMm = Math.min(AADHAAR_PDF_REF.pageHeightMm, AADHAAR_PDF_REF.pageHeightMm - AADHAAR_PDF_REF.cropBottomMm + bandMarginMm);
  const bandHeightMm = Math.max(10, bandBottomMm - bandTopMm);

  const pxPerMmX = (fullVp1.width * targetScale) / AADHAAR_PDF_REF.pageWidthMm;
  const pxPerMmY = (fullVp1.height * targetScale) / AADHAAR_PDF_REF.pageHeightMm;
  const bandOffsetY = bandTopMm * pxPerMmY;
  const bandW = Math.max(1, Math.round(fullVp1.width * targetScale));
  const bandH = Math.max(1, Math.round(bandHeightMm * pxPerMmY));

  try {
    const bandCanvas = document.createElement('canvas');
    bandCanvas.width = bandW;
    bandCanvas.height = bandH;
    const bCtx = bandCanvas.getContext('2d');
    if (!bCtx) throw new Error('Could not initialize 600 DPI band canvas.');
    bCtx.fillStyle = '#ffffff';
    bCtx.fillRect(0, 0, bandW, bandH);

    const hiVp = page.getViewport({ scale: targetScale });
    await page.render({
      canvas: bandCanvas,
      canvasContext: bCtx,
      viewport: hiVp,
      transform: [1, 0, 0, 1, 0, -bandOffsetY],
    }).promise;

    const cropTopInBand = (AADHAAR_PDF_REF.cropTopMm - bandTopMm) * pxPerMmY;
    const cropBottomFromTop = (AADHAAR_PDF_REF.pageHeightMm - AADHAAR_PDF_REF.cropBottomMm - bandTopMm) * pxPerMmY;
    const cropH = Math.max(1, Math.min(bandH - Math.round(cropTopInBand), Math.round(cropBottomFromTop - cropTopInBand)));
    const frontLeftPx = Math.round(AADHAAR_PDF_REF.frontLeftMm * pxPerMmX);
    const frontW = Math.max(1, bandW - frontLeftPx - Math.round(AADHAAR_PDF_REF.frontRightMm * pxPerMmX));
    const backLeftPx = Math.round(AADHAAR_PDF_REF.backLeftMm * pxPerMmX);
    const backW = Math.max(1, bandW - backLeftPx - Math.round(AADHAAR_PDF_REF.backRightMm * pxPerMmX));

    const sliceToDataUrl = (sx: number, sy: number, sw: number, sh: number): string => {
      const c = document.createElement('canvas');
      c.width = sw;
      c.height = sh;
      const cCtx = c.getContext('2d');
      if (!cCtx) throw new Error('Could not initialize card slice canvas.');
      cCtx.imageSmoothingEnabled = true;
      cCtx.imageSmoothingQuality = 'high';
      cCtx.fillStyle = '#ffffff';
      cCtx.fillRect(0, 0, sw, sh);
      cCtx.drawImage(bandCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
      const url = c.toDataURL('image/png');
      c.width = 0;
      c.height = 0;
      return url;
    };

    const frontDataUrl = sliceToDataUrl(frontLeftPx, Math.round(cropTopInBand), frontW, cropH);
    const backDataUrl = sliceToDataUrl(backLeftPx, Math.round(cropTopInBand), backW, cropH);
    bandCanvas.width = 0;
    bandCanvas.height = 0;
    page.cleanup();
    return { frontDataUrl, backDataUrl };
  } catch {
    // Safe fallback to full-page scale 5.0 (~360 DPI) if band transform/RAM fails on unusual PDFs
    const viewport = page.getViewport({ scale: 5.0 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      page.cleanup();
      throw new Error('Could not initialize rendering canvas for Aadhaar PDF.');
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    try {
      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      return cropAadhaarSidesFromPageCanvas(canvas);
    } finally {
      page.cleanup();
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}

export type AadhaarPdfProbeResult =
  | { protected: true }
  | { protected: false; frontDataUrl: string; backDataUrl: string };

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

/**
 * Normalizes any IPC-returned Uint8Array into a fresh standalone Uint8Array copy
 * so PDF.js worker transfers never detach or mutate shared buffers.
 */
function cloneStandaloneBytes(src: Uint8Array): Uint8Array {
  const copy = new Uint8Array(src.byteLength);
  copy.set(src);
  return copy;
}

function isPasswordError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: number; message?: string };
  if (e.name === 'PasswordException') return true;
  if (
    e.code === pdfjsLib.PasswordResponses.NEED_PASSWORD ||
    e.code === pdfjsLib.PasswordResponses.INCORRECT_PASSWORD
  ) {
    return true;
  }
  return false;
}

/**
 * Probes an Aadhaar PDF strictly locally in memory (never writes decrypted files to disk).
 * If unprotected, immediately extracts Front & Back cards.
 * If password-protected, cleanly returns { protected: true } so the UI shows THIS file's password input.
 */
export async function probeOrExtractAadhaarPdf(filePath: string): Promise<AadhaarPdfProbeResult> {
  const rawBytes = await window.epoint.readPdfBytes(filePath);
  // Keep rawBytes on main thread; give PDF.js worker its own independent transferable copy.
  const workerCopy = cloneStandaloneBytes(rawBytes);
  const loadingTask = pdfjsLib.getDocument({
    data: workerCopy,
    useSystemFonts: true,
    disableFontFace: false,
  });

  try {
    const doc = await loadingTask.promise;
    const sides = await renderAndExtractFromDoc(doc);
    return { protected: false, ...sides };
  } catch (err) {
    if (isPasswordError(err)) {
      return { protected: true };
    }
    throw err instanceof Error ? err : new Error('Unable to open Aadhaar PDF.');
  } finally {
    // NEVER call workerCopy.fill(0) — PDF.js transfers and detaches workerCopy's ArrayBuffer!
    safeZeroBytes(rawBytes);
    await loadingTask.destroy().catch(() => {
      // ignore cleanup error
    });
  }
}

export class AadhaarUnlockError extends Error {
  code: 'INVALID_FORMAT' | 'INCORRECT_PASSWORD' | 'PDF_ERROR';

  constructor(code: 'INVALID_FORMAT' | 'INCORRECT_PASSWORD' | 'PDF_ERROR', message: string) {
    super(message);
    this.name = 'AadhaarUnlockError';
    this.code = code;
  }
}

/**
 * Unlocks a password-protected Aadhaar PDF 100% locally in memory using its own password.
 * Never logs, transmits, or persists the password or decrypted PDF bytes.
 * Always allocates a fresh transferable Uint8Array so retries and concurrent unlocks never hit detached buffers.
 */
export async function unlockAndExtractAadhaarPdf(
  filePath: string,
  rawPassword: string
): Promise<{ frontDataUrl: string; backDataUrl: string }> {
  const validation = validateAadhaarPassword(rawPassword);
  if (!validation.ok) {
    throw new AadhaarUnlockError('INVALID_FORMAT', validation.message);
  }

  const rawBytes = await window.epoint.readPdfBytes(filePath);
  const workerCopy = cloneStandaloneBytes(rawBytes);
  const loadingTask = pdfjsLib.getDocument({
    data: workerCopy,
    password: validation.value,
    useSystemFonts: true,
    disableFontFace: false,
  });

  try {
    const doc = await loadingTask.promise;
    return await renderAndExtractFromDoc(doc);
  } catch (err) {
    if (isPasswordError(err)) {
      throw new AadhaarUnlockError(
        'INCORRECT_PASSWORD',
        'Incorrect password for this Aadhaar PDF. Please verify and try again.'
      );
    }
    const msg = err instanceof Error ? err.message : '';
    throw new AadhaarUnlockError(
      'PDF_ERROR',
      msg || 'Unable to unlock or read this Aadhaar PDF.'
    );
  } finally {
    // Only zero the untransferred main-thread copy; workerCopy belongs to PDF.js worker and is released by destroy().
    safeZeroBytes(rawBytes);
    await loadingTask.destroy().catch(() => {
      // ignore cleanup error
    });
  }
}

/**
 * Loads an uploaded image file safely via Electron main Sharp pipeline (EXIF auto-oriented, original untouched).
 */
export async function loadCardImageDataUrl(filePath: string): Promise<string> {
  const res = await window.epoint.loadPassportPreviewImage(filePath, 2200);
  return res.dataUrl;
}
