import type { PrintQualityMode } from '../types';

const MM_TO_INCH = 1 / 25.4;

/**
 * Safety ceiling only to prevent invalid/OOM allocations — NEVER a 300 DPI or 600 DPI cap.
 * Physical printing resolution is always governed by the actual printer driver's reported capabilities.
 */
export const MAX_EXPLICIT_DPI = 4800;
export const MIN_EXPLICIT_DPI = 72;

/**
 * Minimum effective source DPI below which we honestly warn the user about low source detail
 * for the requested physical print size (without inventing or claiming recovered detail).
 */
export const LOW_SOURCE_DPI_THRESHOLD = 150;

export function formatPrintQualityLabel(mode: PrintQualityMode | undefined): string {
  switch (mode) {
    case 'standard':
      return 'Standard Quality';
    case 'high':
      return 'High Quality';
    case 'maximum':
    default:
      return 'Maximum Quality';
  }
}

export function normalizePrintQuality(mode: unknown): PrintQualityMode {
  if (mode === 'standard' || mode === 'high' || mode === 'maximum') {
    return mode;
  }
  return 'maximum';
}

/**
 * Computes the genuine effective DPI of a cropped source image placed at target physical mm.
 * Returns the lower axis so warnings remain honest if one dimension is softer than the other.
 */
export function computeEffectiveSourceDpi(
  srcWidthPx: number,
  srcHeightPx: number,
  targetWidthMm: number,
  targetHeightMm: number
): number {
  if (srcWidthPx <= 0 || srcHeightPx <= 0 || targetWidthMm <= 0 || targetHeightMm <= 0) {
    return 0;
  }
  const dpiX = srcWidthPx / (targetWidthMm * MM_TO_INCH);
  const dpiY = srcHeightPx / (targetHeightMm * MM_TO_INCH);
  return Math.round(Math.min(dpiX, dpiY));
}

/**
 * Returns an honest low-resolution warning when the original source image lacks enough genuine
 * pixels for crisp output at the selected physical dimensions. Returns null when sufficient.
 */
export function checkLowSourceQualityWarning(
  label: string,
  srcWidthPx: number,
  srcHeightPx: number,
  targetWidthMm: number,
  targetHeightMm: number,
  thresholdDpi = LOW_SOURCE_DPI_THRESHOLD
): string | null {
  const effectiveDpi = computeEffectiveSourceDpi(srcWidthPx, srcHeightPx, targetWidthMm, targetHeightMm);
  if (effectiveDpi > 0 && effectiveDpi < thresholdDpi) {
    return `${label}: source resolution is ${srcWidthPx}×${srcHeightPx} px (~${effectiveDpi} DPI at ${targetWidthMm}×${targetHeightMm} mm). Original detail is preserved without artificial upscaling, but output may appear soft.`;
  }
  return null;
}

/**
 * Resolves the target export/sheet DPI for rasterized sheets (e.g., JPG Sheet downloads)
 * honoring the global Print Quality setting without enforcing a 300 DPI ceiling.
 * Always capped safely against excessive full-page pixel counts.
 */
export function resolveSheetExportDpi(
  qualityMode: PrintQualityMode | undefined,
  explicitDpi: number | undefined,
  paperWidthMm: number,
  paperHeightMm: number,
  maxSourceEffectiveDpi = 0,
  maxMegapixels = 140
): { dpi: number; warning?: string } {
  const mode = normalizePrintQuality(qualityMode);
  const paperWIn = Math.max(0.1, paperWidthMm * MM_TO_INCH);
  const paperHIn = Math.max(0.1, paperHeightMm * MM_TO_INCH);

  let desired: number;
  if (explicitDpi !== undefined && Number.isFinite(explicitDpi) && explicitDpi > 0) {
    desired = Math.max(MIN_EXPLICIT_DPI, Math.min(MAX_EXPLICIT_DPI, Math.round(explicitDpi)));
  } else if (mode === 'standard') {
    desired = 300;
  } else if (mode === 'high') {
    desired = 600;
  } else {
    // Maximum Quality: match highest genuine source DPI up to memory-safe sheet ceiling, minimum 600 DPI
    // so vector borders & crisp overlays never soften.
    desired = Math.max(600, maxSourceEffectiveDpi > 0 ? Math.min(2400, Math.round(maxSourceEffectiveDpi)) : 600);
  }

  const maxDpiForMemory = Math.floor(Math.sqrt((maxMegapixels * 1_000_000) / (paperWIn * paperHIn)));
  if (desired > maxDpiForMemory) {
    const safeDpi = Math.max(300, maxDpiForMemory);
    return {
      dpi: safeDpi,
      warning: `Raster sheet export capped from ${desired} DPI to ${safeDpi} DPI (${Math.round(paperWIn * safeDpi)}×${Math.round(paperHIn * safeDpi)} px) to keep memory safe. PDF export preserves full native image pixels losslessly.`,
    };
  }
  return { dpi: desired };
}

/**
 * Resolves slot pixel dimensions for embedding a single photo/card inside a print-ready PDF:
 * - maximum: preserves native cropped pixels (NO forced downscaling, NO artificial upscaling),
 *            only clamping against extreme safety limits (> maxSlotSidePx).
 * - high:    caps at 600 DPI equivalent (never enlarges smaller sources).
 * - standard: caps at 300 DPI equivalent (never enlarges smaller sources).
 */
export function resolveNativeSlotTargetPx(
  srcCropWpx: number,
  srcCropHpx: number,
  slotWidthMm: number,
  slotHeightMm: number,
  qualityMode: PrintQualityMode | undefined,
  explicitDpi?: number,
  maxSlotSidePx = 4800
): { widthPx: number; heightPx: number; effectiveDpi: number } {
  const mode = normalizePrintQuality(qualityMode);
  const wIn = Math.max(0.01, slotWidthMm * MM_TO_INCH);
  const hIn = Math.max(0.01, slotHeightMm * MM_TO_INCH);

  let capDpi: number | null = null;
  if (explicitDpi !== undefined && Number.isFinite(explicitDpi) && explicitDpi > 0) {
    capDpi = Math.max(MIN_EXPLICIT_DPI, Math.min(MAX_EXPLICIT_DPI, explicitDpi));
  } else if (mode === 'standard') {
    capDpi = 300;
  } else if (mode === 'high') {
    capDpi = 600;
  }

  let outW = Math.max(1, Math.round(srcCropWpx));
  let outH = Math.max(1, Math.round(srcCropHpx));

  if (capDpi !== null) {
    const capW = Math.max(1, Math.round(wIn * capDpi));
    const capH = Math.max(1, Math.round(hIn * capDpi));
    if (outW > capW || outH > capH) {
      const ratio = Math.min(capW / outW, capH / outH);
      outW = Math.max(1, Math.round(outW * ratio));
      outH = Math.max(1, Math.round(outH * ratio));
    }
  }

  // Absolute per-slot safety limit so corrupted 50,000px images can't exhaust RAM
  if (Math.max(outW, outH) > maxSlotSidePx) {
    const ratio = maxSlotSidePx / Math.max(outW, outH);
    outW = Math.max(1, Math.round(outW * ratio));
    outH = Math.max(1, Math.round(outH * ratio));
  }

  const effectiveDpi = computeEffectiveSourceDpi(outW, outH, slotWidthMm, slotHeightMm);
  return { widthPx: outW, heightPx: outH, effectiveDpi };
}
