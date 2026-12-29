import fs from 'fs';
import path from 'path';
import sharp, { type Sharp } from 'sharp';
import type { EnhanceMode, NormalizedRect } from '../types';
import { validateImageFile } from './fileService';

export function isActiveCropRect(rect: NormalizedRect | null | undefined): rect is NormalizedRect {
  if (!rect) return false;
  if (
    !Number.isFinite(rect.x) ||
    !Number.isFinite(rect.y) ||
    !Number.isFinite(rect.w) ||
    !Number.isFinite(rect.h)
  ) {
    return false;
  }
  if (rect.w <= 0.005 || rect.h <= 0.005) return false;
  const full = rect.x <= 0.002 && rect.y <= 0.002 && rect.w >= 0.996 && rect.h >= 0.996;
  return !full;
}

export function resolveCropRegionPx(
  imgW: number,
  imgH: number,
  rect: NormalizedRect
): { left: number; top: number; width: number; height: number } {
  let left = Math.round(Math.max(0, Math.min(1, rect.x)) * imgW);
  let top = Math.round(Math.max(0, Math.min(1, rect.y)) * imgH);
  let width = Math.round(Math.max(0.01, Math.min(1, rect.w)) * imgW);
  let height = Math.round(Math.max(0.01, Math.min(1, rect.h)) * imgH);
  if (left >= imgW) left = Math.max(0, imgW - 1);
  if (top >= imgH) top = Math.max(0, imgH - 1);
  if (left + width > imgW) width = imgW - left;
  if (top + height > imgH) height = imgH - top;
  return {
    left,
    top,
    width: Math.max(1, width),
    height: Math.max(1, height),
  };
}

export const DEFAULT_BLACK_TO_WHITE_THRESHOLD = 70;

export const VALID_ENHANCE_MODES: readonly EnhanceMode[] = [
  'original',
  'auto_enhance',
  'magic_color',
  'grayscale',
  'bw',
  'black_to_white',
] as const;

export function isEnhanceMode(v: unknown): v is EnhanceMode {
  return typeof v === 'string' && (VALID_ENHANCE_MODES as readonly string[]).includes(v);
}

interface RawRgb {
  rgb: Uint8Array;
  alpha: Uint8Array | null;
  width: number;
  height: number;
}

/**
 * Loads an image from its ORIGINAL path (EXIF auto-oriented) as flat 3-channel RGB bytes
 * plus an optional preserved alpha channel for transparent PNGs.
 */
async function loadOriginalRaw(
  filePath: string,
  maxSide?: number,
  cropRect?: NormalizedRect | null
): Promise<{
  raw: RawRgb;
  format: 'jpeg' | 'png';
  hasAlpha: boolean;
  isCmykOrOther: boolean;
}> {
  const validation = validateImageFile(filePath);
  if (!validation.ok) {
    throw new Error(validation.error);
  }

  const resolved = path.resolve(filePath);
  const meta = await sharp(resolved, { failOn: 'none' }).metadata();
  const isCmykOrOther = meta.space !== 'srgb' && meta.space !== 'b-w' && meta.space !== undefined;
  const keepAlpha = validation.detectedFormat === 'png' && Boolean(meta.hasAlpha);

  let pipeline: Sharp = sharp(resolved, { failOn: 'none' }).rotate();

  // Apply crop in full native EXIF-oriented pixel space BEFORE any preview resizing
  if (isActiveCropRect(cropRect)) {
    const rawW = meta.width ?? 0;
    const rawH = meta.height ?? 0;
    const orient = meta.orientation ?? 1;
    const effW = orient >= 5 && orient <= 8 ? rawH : rawW;
    const effH = orient >= 5 && orient <= 8 ? rawW : rawH;
    if (effW > 0 && effH > 0) {
      const region = resolveCropRegionPx(effW, effH, cropRect);
      pipeline = pipeline.extract(region);
    }
  }

  if (maxSide && maxSide > 0) {
    pipeline = pipeline.resize({
      width: maxSide,
      height: maxSide,
      fit: 'inside',
      withoutEnlargement: true,
    });
  }

  if (isCmykOrOther && !keepAlpha) {
    pipeline = pipeline.toColorspace('srgb');
  }

  if (keepAlpha) {
    pipeline = pipeline.ensureAlpha();
  } else {
    pipeline = pipeline.removeAlpha();
  }

  const { data, info } = await pipeline.raw().toBuffer({ resolveWithObject: true });
  const pixelCount = info.width * info.height;
  const ch = info.channels;

  const rgb = new Uint8Array(pixelCount * 3);
  let alpha: Uint8Array | null = null;

  if (keepAlpha && ch >= 4) {
    alpha = new Uint8Array(pixelCount);
    for (let i = 0; i < pixelCount; i++) {
      rgb[i * 3] = data[i * ch];
      rgb[i * 3 + 1] = data[i * ch + 1];
      rgb[i * 3 + 2] = data[i * ch + 2];
      alpha[i] = data[i * ch + 3];
    }
  } else if (ch === 1) {
    for (let i = 0; i < pixelCount; i++) {
      const v = data[i];
      rgb[i * 3] = v;
      rgb[i * 3 + 1] = v;
      rgb[i * 3 + 2] = v;
    }
  } else if (ch === 2) {
    // grayscale + alpha fallback
    if (validation.detectedFormat === 'png') {
      alpha = new Uint8Array(pixelCount);
      for (let i = 0; i < pixelCount; i++) {
        const v = data[i * 2];
        rgb[i * 3] = v;
        rgb[i * 3 + 1] = v;
        rgb[i * 3 + 2] = v;
        alpha[i] = data[i * 2 + 1];
      }
    } else {
      for (let i = 0; i < pixelCount; i++) {
        const v = data[i * 2];
        rgb[i * 3] = v;
        rgb[i * 3 + 1] = v;
        rgb[i * 3 + 2] = v;
      }
    }
  } else {
    for (let i = 0; i < pixelCount; i++) {
      rgb[i * 3] = data[i * ch];
      rgb[i * 3 + 1] = data[i * ch + 1];
      rgb[i * 3 + 2] = data[i * ch + 2];
    }
  }

  return {
    raw: { rgb, alpha, width: info.width, height: info.height },
    format: validation.detectedFormat,
    hasAlpha: alpha !== null,
    isCmykOrOther,
  };
}

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

/** Downsample RGB image using fast area averaging to compute smooth illumination field */
function downsampleRgb(raw: RawRgb, maxDim: number): { buf: Float32Array; w: number; h: number } {
  const { width, height, rgb, alpha } = raw;
  const scale = Math.min(1, maxDim / Math.max(width, height));
  const dw = Math.max(16, Math.round(width * scale));
  const dh = Math.max(16, Math.round(height * scale));
  const out = new Float32Array(dw * dh * 3);
  const counts = new Float32Array(dw * dh);

  for (let y = 0; y < height; y++) {
    const dy = Math.min(dh - 1, Math.floor((y * dh) / height));
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (alpha && alpha[idx] < 128) continue; // ignore transparent pixels when estimating paper color
      const dx = Math.min(dw - 1, Math.floor((x * dw) / width));
      const dIdx = dy * dw + dx;
      out[dIdx * 3] += rgb[idx * 3];
      out[dIdx * 3 + 1] += rgb[idx * 3 + 1];
      out[dIdx * 3 + 2] += rgb[idx * 3 + 2];
      counts[dIdx] += 1;
    }
  }

  for (let i = 0; i < dw * dh; i++) {
    if (counts[i] > 0) {
      out[i * 3] /= counts[i];
      out[i * 3 + 1] /= counts[i];
      out[i * 3 + 2] /= counts[i];
    } else {
      out[i * 3] = 255;
      out[i * 3 + 1] = 255;
      out[i * 3 + 2] = 255;
    }
  }

  return { buf: out, w: dw, h: dh };
}

/** Separable morphological dilation (max filter) — erases dark text/ink leaving true paper background */
function dilateSeparable(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const temp = new Float32Array(w * h * 3);
  const dst = new Float32Array(w * h * 3);

  // Horizontal pass
  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      let mr = 0;
      let mg = 0;
      let mb = 0;
      for (let kx = x0; kx <= x1; kx++) {
        const i = (rowOff + kx) * 3;
        if (src[i] > mr) mr = src[i];
        if (src[i + 1] > mg) mg = src[i + 1];
        if (src[i + 2] > mb) mb = src[i + 2];
      }
      const o = (rowOff + x) * 3;
      temp[o] = mr;
      temp[o + 1] = mg;
      temp[o + 2] = mb;
    }
  }

  // Vertical pass
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h - 1, y + radius);
    for (let x = 0; x < w; x++) {
      let mr = 0;
      let mg = 0;
      let mb = 0;
      for (let ky = y0; ky <= y1; ky++) {
        const i = (ky * w + x) * 3;
        if (temp[i] > mr) mr = temp[i];
        if (temp[i + 1] > mg) mg = temp[i + 1];
        if (temp[i + 2] > mb) mb = temp[i + 2];
      }
      const o = (y * w + x) * 3;
      dst[o] = mr;
      dst[o + 1] = mg;
      dst[o + 2] = mb;
    }
  }

  return dst;
}

/** Separable box blur (run twice to approximate a smooth Gaussian illumination surface) */
function boxBlurSeparable(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const temp = new Float32Array(w * h * 3);
  const dst = new Float32Array(w * h * 3);

  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      const cnt = x1 - x0 + 1;
      let sr = 0;
      let sg = 0;
      let sb = 0;
      for (let kx = x0; kx <= x1; kx++) {
        const i = (rowOff + kx) * 3;
        sr += src[i];
        sg += src[i + 1];
        sb += src[i + 2];
      }
      const o = (rowOff + x) * 3;
      temp[o] = sr / cnt;
      temp[o + 1] = sg / cnt;
      temp[o + 2] = sb / cnt;
    }
  }

  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h - 1, y + radius);
    const cnt = y1 - y0 + 1;
    for (let x = 0; x < w; x++) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      for (let ky = y0; ky <= y1; ky++) {
        const i = (ky * w + x) * 3;
        sr += temp[i];
        sg += temp[i + 1];
        sb += temp[i + 2];
      }
      const o = (y * w + x) * 3;
      dst[o] = sr / cnt;
      dst[o + 1] = sg / cnt;
      dst[o + 2] = sb / cnt;
    }
  }

  return dst;
}

/**
 * Computes a smooth RGB paper illumination estimate on a low-res grid.
 * Protects large dark photographs inside documents from over-brightening by clamping
 * very dark local background pockets softly toward the global paper reference level.
 */
function estimateIlluminationField(raw: RawRgb): {
  field: Float32Array;
  fw: number;
  fh: number;
  refR: number;
  refG: number;
  refB: number;
  refLum: number;
} {
  const down = downsampleRgb(raw, 220);
  const dilRadius = Math.max(4, Math.min(10, Math.round(Math.min(down.w, down.h) / 28)));
  const dilated = dilateSeparable(down.buf, down.w, down.h, dilRadius);
  const blurRadius = Math.max(5, Math.min(12, Math.round(Math.min(down.w, down.h) / 22)));
  let smooth = boxBlurSeparable(dilated, down.w, down.h, blurRadius);
  smooth = boxBlurSeparable(smooth, down.w, down.h, blurRadius);

  // Compute 85th percentile reference paper color from smoothed background
  const n = down.w * down.h;
  const lums = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    lums[i] = 0.299 * smooth[i * 3] + 0.587 * smooth[i * 3 + 1] + 0.114 * smooth[i * 3 + 2];
  }
  const sortedLums = Float32Array.from(lums).sort();
  const refLum = Math.max(35, sortedLums[Math.min(n - 1, Math.floor(n * 0.85))]);

  // Average RGB of pixels near reference paper brightness (for natural white balance)
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let cnt = 0;
  for (let i = 0; i < n; i++) {
    if (lums[i] >= refLum * 0.9) {
      sumR += smooth[i * 3];
      sumG += smooth[i * 3 + 1];
      sumB += smooth[i * 3 + 2];
      cnt++;
    }
  }
  const refR = cnt > 0 ? sumR / cnt : refLum;
  const refG = cnt > 0 ? sumG / cnt : refLum;
  const refB = cnt > 0 ? sumB / cnt : refLum;

  // Guard only genuinely near-black regions (e.g. dark jacket/hair inside embedded photos)
  // while allowing deep real-world document shadows (down to ~30% of lit paper) to lift to pure white.
  const guardLow = refLum * 0.14;
  const guardHigh = refLum * 0.30;
  for (let i = 0; i < n; i++) {
    const l = lums[i];
    if (l < guardHigh) {
      const t = Math.max(0, Math.min(1, (guardHigh - l) / Math.max(1, guardHigh - guardLow)));
      const blend = t * 0.55;
      smooth[i * 3] = smooth[i * 3] * (1 - blend) + refR * blend;
      smooth[i * 3 + 1] = smooth[i * 3 + 1] * (1 - blend) + refG * blend;
      smooth[i * 3 + 2] = smooth[i * 3 + 2] * (1 - blend) + refB * blend;
    }
  }

  return { field: smooth, fw: down.w, fh: down.h, refR, refG, refB, refLum };
}

function sampleFieldBilinear(
  field: Float32Array,
  fw: number,
  fh: number,
  sx: number,
  sy: number,
  outOffset: [number, number, number]
): void {
  const x0 = Math.floor(sx);
  const y0 = Math.floor(sy);
  const x1 = Math.min(fw - 1, x0 + 1);
  const y1 = Math.min(fh - 1, y0 + 1);
  const fx = sx - x0;
  const fy = sy - y0;

  const i00 = (y0 * fw + x0) * 3;
  const i10 = (y0 * fw + x1) * 3;
  const i01 = (y1 * fw + x0) * 3;
  const i11 = (y1 * fw + x1) * 3;

  const w00 = (1 - fx) * (1 - fy);
  const w10 = fx * (1 - fy);
  const w01 = (1 - fx) * fy;
  const w11 = fx * fy;

  outOffset[0] = field[i00] * w00 + field[i10] * w10 + field[i01] * w01 + field[i11] * w11;
  outOffset[1] = field[i00 + 1] * w00 + field[i10 + 1] * w10 + field[i01 + 1] * w01 + field[i11 + 1] * w11;
  outOffset[2] = field[i00 + 2] * w00 + field[i10 + 2] * w10 + field[i01 + 2] * w01 + field[i11 + 2] * w11;
}

function percentileFromHist(hist: Uint32Array, total: number, pct: number): number {
  const target = total * pct;
  let acc = 0;
  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (acc >= target) return i;
  }
  return 255;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-5, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Mode: AUTO ENHANCE (CamScanner-style clean scanned document)
 * - Removes shadows & uneven lighting via morphological background field division
 * - Neutralizes grey/dim paper to crisp white while preserving stamps, signatures & photos
 * - Deepens ink/text contrast without blowing out fine strokes
 */
function processAutoEnhance(raw: RawRgb): Uint8Array {
  const { width, height, rgb, alpha } = raw;
  const { field, fw, fh } = estimateIlluminationField(raw);
  const out = new Uint8Array(width * height * 3);
  const bg: [number, number, number] = [255, 255, 255];

  const scaleX = width > 1 ? (fw - 1) / (width - 1) : 0;
  const scaleY = height > 1 ? (fh - 1) / (height - 1) : 0;

  for (let y = 0; y < height; y++) {
    const sy = y * scaleY;
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const p = idx * 3;
      if (alpha && alpha[idx] === 0) {
        out[p] = rgb[p];
        out[p + 1] = rgb[p + 1];
        out[p + 2] = rgb[p + 2];
        continue;
      }

      sampleFieldBilinear(field, fw, fh, x * scaleX, sy, bg);

      // Compute background luminance alongside RGB so saturated photo/skin regions
      // get illumination leveling WITHOUT shifting their natural color hue (e.g. skin tones)!
      const bgLum = Math.max(20, 0.299 * bg[0] + 0.587 * bg[1] + 0.114 * bg[2]);
      const pMax = Math.max(rgb[p], rgb[p + 1], rgb[p + 2]);
      const pMin = Math.min(rgb[p], rgb[p + 1], rgb[p + 2]);
      const pSat = pMax > 1 ? (pMax - pMin) / pMax : 0;
      // Neutral paper uses full RGB white-balance; colorful photos/stamps blend toward luminance-only leveling
      const lumOnlyMix = smoothstep(0.14, 0.42, pSat) * 0.72;
      const divR = Math.max(20, bg[0]) * (1 - lumOnlyMix) + bgLum * lumOnlyMix;
      const divG = Math.max(20, bg[1]) * (1 - lumOnlyMix) + bgLum * lumOnlyMix;
      const divB = Math.max(20, bg[2]) * (1 - lumOnlyMix) + bgLum * lumOnlyMix;

      const nr = Math.min(255, (rgb[p] / divR) * 246);
      const ng = Math.min(255, (rgb[p + 1] / divG) * 246);
      const nb = Math.min(255, (rgb[p + 2] / divB) * 246);

      // Blend slightly with balanced-luminance version to protect skin tones & photos
      const lumOrig = 0.299 * nr + 0.587 * ng + 0.114 * nb;
      const maxC = Math.max(nr, ng, nb);
      const minC = Math.min(nr, ng, nb);
      const sat = maxC > 1 ? (maxC - minC) / maxC : 0;

      // Adaptive paper-white cleanup for neutral bright paper (protects colored stamps & ink!)
      let targetLum = lumOrig;
      if (targetLum < 20) {
        targetLum = targetLum * 0.55;
      } else if (targetLum < 195) {
        const norm = targetLum / 195;
        targetLum = Math.pow(norm, 1.24) * 202;
      } else {
        targetLum = 202 + (targetLum - 202) * 1.18;
      }

      // Soft snap low-saturation paper pixels toward crisp pure white (removes dark-photo grain on paper!)
      if (sat < 0.18 && lumOrig > 202) {
        const paperMix = smoothstep(202, 234, lumOrig) * (1 - sat / 0.18);
        targetLum = targetLum * (1 - paperMix) + 255 * paperMix;
      }

      // On strongly saturated regions (photos/skin), moderate exposure lift to keep natural midtones
      if (pSat > 0.22) {
        const photoGuard = smoothstep(0.22, 0.45, pSat) * 0.35;
        const gentle = Math.min(255, lumOrig * 0.90);
        targetLum = targetLum * (1 - photoGuard) + gentle * photoGuard;
      }

      const ratio = lumOrig > 0.5 ? targetLum / lumOrig : 0;
      let r = nr * ratio;
      let g = ng * ratio;
      let b = nb * ratio;

      // Very gentle desaturation only on near-neutral paper background to remove dirty grey tint
      if (sat < 0.12 && lumOrig > 212) {
        const desat = smoothstep(212, 238, lumOrig) * 0.8;
        const avg = (r + g + b) / 3;
        r = r * (1 - desat) + avg * desat;
        g = g * (1 - desat) + avg * desat;
        b = b * (1 - desat) + avg * desat;
      }

      out[p] = clampByte(r);
      out[p + 1] = clampByte(g);
      out[p + 2] = clampByte(b);
    }
  }

  return out;
}

/**
 * Mode: MAGIC COLOR (CamScanner Magic Color / Adobe Scan Vivid Document)
 * - Crisp pure-white paper background
 * - Bold dark readable text
 * - Protects & naturally clarifies colored stamps, blue/red ink signatures & photos
 * - Avoids garish oversaturation
 */
function processMagicColor(raw: RawRgb): Uint8Array {
  const { width, height, rgb, alpha } = raw;
  const { field, fw, fh } = estimateIlluminationField(raw);
  const out = new Uint8Array(width * height * 3);
  const bg: [number, number, number] = [255, 255, 255];

  const scaleX = width > 1 ? (fw - 1) / (width - 1) : 0;
  const scaleY = height > 1 ? (fh - 1) / (height - 1) : 0;

  for (let y = 0; y < height; y++) {
    const sy = y * scaleY;
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const p = idx * 3;
      if (alpha && alpha[idx] === 0) {
        out[p] = rgb[p];
        out[p + 1] = rgb[p + 1];
        out[p + 2] = rgb[p + 2];
        continue;
      }

      sampleFieldBilinear(field, fw, fh, x * scaleX, sy, bg);

      // Preserve natural hues on colored stamps/signatures/skin while fully white-balancing neutral paper
      const bgLum = Math.max(20, 0.299 * bg[0] + 0.587 * bg[1] + 0.114 * bg[2]);
      const pMax = Math.max(rgb[p], rgb[p + 1], rgb[p + 2]);
      const pMin = Math.min(rgb[p], rgb[p + 1], rgb[p + 2]);
      const pSat = pMax > 1 ? (pMax - pMin) / pMax : 0;
      const lumOnlyMix = smoothstep(0.14, 0.42, pSat) * 0.7;
      const divR = Math.max(20, bg[0]) * (1 - lumOnlyMix) + bgLum * lumOnlyMix;
      const divG = Math.max(20, bg[1]) * (1 - lumOnlyMix) + bgLum * lumOnlyMix;
      const divB = Math.max(20, bg[2]) * (1 - lumOnlyMix) + bgLum * lumOnlyMix;

      let r = Math.min(255, (rgb[p] / divR) * 252);
      let g = Math.min(255, (rgb[p + 1] / divG) * 252);
      let b = Math.min(255, (rgb[p + 2] / divB) * 252);

      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const chroma = maxC - minC;
      const sat = maxC > 1 ? chroma / maxC : 0;
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;

      if (chroma < 24) {
        // Neutral paper or black/grey ink: crisp white background & deep dark text
        let stretched = (lum - 24) * (255 / (224 - 24));
        stretched = Math.max(0, Math.min(255, stretched));
        if (stretched < 215) {
          stretched = Math.pow(stretched / 215, 1.28) * 215;
        }
        // Smooth blend on neutral white paper
        const whiteMix = smoothstep(198, 226, lum);
        const finalGray = stretched * (1 - whiteMix) + 255 * whiteMix;
        r = finalGray;
        g = finalGray;
        b = finalGray;
      } else {
        // Colored stamp, signature, or photograph: enhance clarity & vibrance naturally without blowing out skin tones
        const normL = Math.max(0, Math.min(1, lum / 255));
        const contrastedL =
          normL < 0.5
            ? 0.5 * Math.pow(normL * 2, 1.15)
            : 1 - 0.5 * Math.pow((1 - normL) * 2, 1.14);
        const targetL = contrastedL * 255 * (pSat > 0.28 ? 0.92 : 1.0);
        const lRatio = lum > 0.5 ? targetL / lum : 1;
        r *= lRatio;
        g *= lRatio;
        b *= lRatio;

        // Vibrance boost: stronger on slightly faded stamps/ink, gentler on already-saturated colors
        const avg = 0.299 * r + 0.587 * g + 0.114 * b;
        const satGain = 1 + 0.30 * (1 - Math.min(1, sat));
        r = avg + (r - avg) * satGain;
        g = avg + (g - avg) * satGain;
        b = avg + (b - avg) * satGain;
      }

      out[p] = clampByte(r);
      out[p + 1] = clampByte(g);
      out[p + 2] = clampByte(b);
    }
  }

  return out;
}

/**
 * Mode: GRAYSCALE (Enhanced Scanned Document Grayscale)
 * - Removes shadows & uneven background
 * - Quantile-based adaptive contrast stretching keeping fine text & thin lines crisp
 */
function processGrayscale(raw: RawRgb): Uint8Array {
  const { width, height, rgb, alpha } = raw;
  const { field, fw, fh } = estimateIlluminationField(raw);
  const n = width * height;
  const leveled = new Uint8Array(n);
  const hist = new Uint32Array(256);
  const bg: [number, number, number] = [255, 255, 255];

  const scaleX = width > 1 ? (fw - 1) / (width - 1) : 0;
  const scaleY = height > 1 ? (fh - 1) / (height - 1) : 0;

  let opaqueCount = 0;
  for (let y = 0; y < height; y++) {
    const sy = y * scaleY;
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const p = idx * 3;
      const lum = 0.299 * rgb[p] + 0.587 * rgb[p + 1] + 0.114 * rgb[p + 2];
      if (alpha && alpha[idx] === 0) {
        leveled[idx] = clampByte(lum);
        continue;
      }

      sampleFieldBilinear(field, fw, fh, x * scaleX, sy, bg);
      const bgLum = Math.max(20, 0.299 * bg[0] + 0.587 * bg[1] + 0.114 * bg[2]);
      const v = clampByte((lum / bgLum) * 248);
      leveled[idx] = v;
      hist[v]++;
      opaqueCount++;
    }
  }

  const total = Math.max(1, opaqueCount);
  const pLow = Math.min(95, Math.max(12, percentileFromHist(hist, total, 0.02)));
  const pHigh = Math.max(175, Math.min(238, percentileFromHist(hist, total, 0.78)));
  const span = Math.max(30, pHigh - pLow);

  const out = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) {
    let g = leveled[i];
    if (!alpha || alpha[i] > 0) {
      let norm = Math.max(0, Math.min(1, (g - pLow) / span));
      // Deepen dark strokes gently while preserving faint lines/signatures
      if (norm < 0.88) {
        norm = Math.pow(norm / 0.88, 1.22) * 0.88;
      }
      g = clampByte(norm * 255);
      if (g > 232) {
        const whiteMix = smoothstep(232, 246, g);
        g = clampByte(g * (1 - whiteMix) + 255 * whiteMix);
      }
    }
    out[i * 3] = g;
    out[i * 3 + 1] = g;
    out[i * 3 + 2] = g;
  }

  return out;
}

/** Fast 3x3 edge-preserving mild smoothing for denoising camera grain prior to Sauvola B&W */
function mildDenoiseGray(src: Uint8Array, w: number, h: number): Uint8Array {
  if (w < 3 || h < 3) return src;
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) {
        out[idx] = src[idx];
        continue;
      }
      // Weighted 3x3 Gaussian-ish kernel [1 2 1; 2 4 2; 1 2 1] / 16
      const sum =
        src[idx - w - 1] + 2 * src[idx - w] + src[idx - w + 1] +
        2 * src[idx - 1] + 4 * src[idx] + 2 * src[idx + 1] +
        src[idx + w - 1] + 2 * src[idx + w] + src[idx + w + 1];
      out[idx] = Math.round(sum / 16);
    }
  }
  return out;
}

/**
 * Mode: BLACK & WHITE (Sauvola Adaptive Local Thresholding via O(1) Integral Images)
 * - Removes shadows, folds, and grey paper noise cleanly
 * - Pure white background (255) + deep black readable text (0)
 * - Preserves small characters, thin strokes, and signatures
 * - Suppresses speckles on uniform blank paper
 */
function processBlackAndWhite(raw: RawRgb): Uint8Array {
  const { width, height, rgb, alpha } = raw;
  const n = width * height;

  // Step 1: Normalize uneven illumination first so shadows flatten evenly before adaptive thresholding
  const { field, fw, fh } = estimateIlluminationField(raw);
  const bg: [number, number, number] = [255, 255, 255];
  const scaleX = width > 1 ? (fw - 1) / (width - 1) : 0;
  const scaleY = height > 1 ? (fh - 1) / (height - 1) : 0;

  const grayRaw = new Uint8Array(n);
  for (let y = 0; y < height; y++) {
    const sy = y * scaleY;
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const p = idx * 3;
      const lum = 0.299 * rgb[p] + 0.587 * rgb[p + 1] + 0.114 * rgb[p + 2];
      sampleFieldBilinear(field, fw, fh, x * scaleX, sy, bg);
      const bgLum = Math.max(20, 0.299 * bg[0] + 0.587 * bg[1] + 0.114 * bg[2]);
      grayRaw[idx] = clampByte((lum / bgLum) * 246);
    }
  }

  // Step 2: Light denoise to prevent sensor grain becoming pepper dots on blank paper
  const gray = mildDenoiseGray(grayRaw, width, height);

  // Step 3: Build 2D Integral Images (sum & sumSq) for O(1) local window mean/stddev
  const iw = width + 1;
  const intSum = new Float64Array(iw * (height + 1));
  const intSq = new Float64Array(iw * (height + 1));

  for (let y = 1; y <= height; y++) {
    let rowSum = 0;
    let rowSq = 0;
    const srcOff = (y - 1) * width;
    const curOff = y * iw;
    const prevOff = (y - 1) * iw;
    for (let x = 1; x <= width; x++) {
      const v = gray[srcOff + (x - 1)];
      rowSum += v;
      rowSq += v * v;
      intSum[curOff + x] = intSum[prevOff + x] + rowSum;
      intSq[curOff + x] = intSq[prevOff + x] + rowSq;
    }
  }

  // Step 4: Sauvola adaptive thresholding with uniform-paper noise guard
  const radius = Math.max(10, Math.min(28, Math.round(Math.min(width, height) / 42)));
  const k = 0.18;
  const R = 128;

  const out = new Uint8Array(n * 3);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height - 1, y + radius);
    const ry0 = y0 * iw;
    const ry1 = (y1 + 1) * iw;

    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      if (alpha && alpha[idx] === 0) {
        out[idx * 3] = 255;
        out[idx * 3 + 1] = 255;
        out[idx * 3 + 2] = 255;
        continue;
      }

      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width - 1, x + radius);
      const area = (x1 - x0 + 1) * (y1 - y0 + 1);

      const s =
        intSum[ry1 + (x1 + 1)] -
        intSum[ry0 + (x1 + 1)] -
        intSum[ry1 + x0] +
        intSum[ry0 + x0];
      const sq =
        intSq[ry1 + (x1 + 1)] -
        intSq[ry0 + (x1 + 1)] -
        intSq[ry1 + x0] +
        intSq[ry0 + x0];

      const mean = s / area;
      const variance = Math.max(0, sq / area - mean * mean);
      const stdDev = Math.sqrt(variance);

      const val = gray[idx];
      let res = 255;

      // Blank paper guard: avoid amplifying tiny camera noise on flat white/grey paper
      if (stdDev < 7.5 && val > mean - 16) {
        res = 255;
      } else {
        const threshold = mean * (1 + k * (stdDev / R - 1));
        // Soft 6-level antialias transition preserves thin signature curves & tiny fonts cleanly
        if (val <= threshold - 3) {
          res = 0;
        } else if (val >= threshold + 3) {
          res = 255;
        } else {
          res = clampByte(((val - (threshold - 3)) / 6) * 255);
        }
      }

      // Preserve genuinely very dark strokes even inside dense headings
      if (val < 72 && val < mean - 10) {
        res = 0;
      }

      out[idx * 3] = res;
      out[idx * 3 + 1] = res;
      out[idx * 3 + 2] = res;
    }
  }

  return out;
}

/**
 * Mode: BLACK TO WHITE (Exact Binary Colour Inversion by Darkness Threshold)
 * - Black & near-black pixels (max(R, G, B) <= threshold) -> pure White (#FFFFFF)
 * - ALL other colours (red, blue, green, yellow, dark red, dark blue, white, etc.) -> pure Black (#000000)
 * Output contains strictly pure #000000 and #FFFFFF pixels with zero gray or alpha pixels.
 */
function processBlackToWhite(raw: RawRgb, threshold = DEFAULT_BLACK_TO_WHITE_THRESHOLD): Uint8Array {
  const { width, height, rgb, alpha } = raw;
  const t = Math.max(
    5,
    Math.min(230, Math.round(Number.isFinite(threshold) ? threshold : DEFAULT_BLACK_TO_WHITE_THRESHOLD))
  );
  const n = width * height;
  const out = new Uint8Array(n * 3);

  for (let i = 0; i < n; i++) {
    const p = i * 3;
    let r = rgb[p];
    let g = rgb[p + 1];
    let b = rgb[p + 2];

    // Flatten semi/fully transparent pixels over white before testing blackness
    if (alpha && alpha[i] < 255) {
      const a = alpha[i] / 255;
      r = Math.round(r * a + 255 * (1 - a));
      g = Math.round(g * a + 255 * (1 - a));
      b = Math.round(b * a + 255 * (1 - a));
    }

    // max(R, G, B) ensures dark saturated colours (e.g. dark red 110,0,0 or navy 0,0,120)
    // map to pure Black (#000000) rather than being mistaken for near-black text!
    const maxC = r > g ? (r > b ? r : b) : (g > b ? g : b);
    const v = maxC <= t ? 255 : 0;
    out[p] = v;
    out[p + 1] = v;
    out[p + 2] = v;
  }

  return out;
}

/** Recombines enhanced RGB + preserved original alpha channel back into a Sharp pipeline */
function buildSharpOutput(rgb: Uint8Array, alpha: Uint8Array | null, width: number, height: number): Sharp {
  if (alpha) {
    const rgba = Buffer.allocUnsafe(width * height * 4);
    const n = width * height;
    for (let i = 0; i < n; i++) {
      rgba[i * 4] = rgb[i * 3];
      rgba[i * 4 + 1] = rgb[i * 3 + 1];
      rgba[i * 4 + 2] = rgb[i * 3 + 2];
      rgba[i * 4 + 3] = alpha[i];
    }
    return sharp(rgba, { raw: { width, height, channels: 4 } });
  }
  return sharp(Buffer.from(rgb.buffer, rgb.byteOffset, rgb.byteLength), {
    raw: { width, height, channels: 3 },
  });
}

function runAlgorithm(raw: RawRgb, mode: EnhanceMode, blackToWhiteThreshold?: number): Uint8Array {
  switch (mode) {
    case 'auto_enhance':
      return processAutoEnhance(raw);
    case 'magic_color':
      return processMagicColor(raw);
    case 'grayscale':
      return processGrayscale(raw);
    case 'bw':
      return processBlackAndWhite(raw);
    case 'black_to_white':
      return processBlackToWhite(raw, blackToWhiteThreshold);
    case 'original':
    default:
      return raw.rgb;
  }
}

/**
 * Generates an enhanced image buffer directly from the ORIGINAL uploaded file.
 * Preserves dimensions, EXIF orientation, format (JPG/JPEG/PNG), and PNG alpha transparency.
 */
export async function enhanceImageToBuffer(
  filePath: string,
  mode: EnhanceMode,
  options?: {
    maxSide?: number;
    previewQuality?: number;
    forceLossless?: boolean;
    cropRect?: NormalizedRect | null;
    blackToWhiteThreshold?: number;
  }
): Promise<{
  buffer: Buffer;
  format: 'jpeg' | 'png';
  mime: 'image/jpeg' | 'image/png';
  width: number;
  height: number;
  hasAlpha: boolean;
}> {
  const { raw, format, hasAlpha } = await loadOriginalRaw(filePath, options?.maxSide, options?.cropRect);
  const processedRgb = runAlgorithm(raw, mode, options?.blackToWhiteThreshold);

  // black_to_white strictly outputs opaque pure #000000 / #FFFFFF (no alpha, no sharpening, lossless PNG)
  const outAlpha = mode === 'black_to_white' ? null : raw.alpha;
  let pipeline = buildSharpOutput(processedRgb, outAlpha, raw.width, raw.height);

  // Crisp subtle document sharpening for text clarity (skip on Original and binary B&W / Black-to-White)
  if (mode === 'auto_enhance' || mode === 'grayscale') {
    pipeline = pipeline.sharpen({ sigma: 0.7, m1: 0.5, m2: 1.3 });
  } else if (mode === 'magic_color') {
    pipeline = pipeline.sharpen({ sigma: 0.75, m1: 0.6, m2: 1.5 });
  }

  const outPng = Boolean(options?.forceLossless) || mode === 'black_to_white' || format === 'png';
  if (outPng) {
    const buffer = await pipeline.png({ compressionLevel: options?.forceLossless || mode === 'black_to_white' ? 4 : 6 }).toBuffer();
    return {
      buffer,
      format: 'png',
      mime: 'image/png',
      width: raw.width,
      height: raw.height,
      hasAlpha: mode === 'black_to_white' ? false : hasAlpha,
    };
  }

  const quality = options?.previewQuality ?? 95;
  const buffer = await pipeline
    .jpeg({ quality, chromaSubsampling: quality >= 92 ? '4:4:4' : '4:2:0' })
    .toBuffer();

  return {
    buffer,
    format: 'jpeg',
    mime: 'image/jpeg',
    width: raw.width,
    height: raw.height,
    hasAlpha: false,
  };
}

/**
 * Preview generator for live UI cards & Before/After comparison modal.
 * Always computes from the original file (never stacks enhancements).
 */
export async function previewEnhancedImage(
  filePath: string,
  mode: EnhanceMode,
  maxSide = 440,
  cropRect?: NormalizedRect | null,
  blackToWhiteThreshold?: number
): Promise<{ path: string; mode: EnhanceMode; thumbnailDataUrl: string; width: number; height: number }> {
  const clampedSide = Math.max(120, Math.min(1800, Math.round(maxSide)));
  const resolved = path.resolve(filePath);
  const out = await enhanceImageToBuffer(resolved, mode, {
    maxSide: clampedSide,
    previewQuality: clampedSide > 600 ? 92 : 85,
    forceLossless: mode === 'black_to_white',
    cropRect,
    blackToWhiteThreshold,
  });

  return {
    path: resolved,
    mode,
    thumbnailDataUrl: `data:${out.mime};base64,${out.buffer.toString('base64')}`,
    width: out.width,
    height: out.height,
  };
}

/**
 * Exports a cropped/enhanced image directly from the ORIGINAL file at maximum quality
 * (lossless PNG for PNG inputs and pure-binary Black to White, quality-99 4:4:4 JPEG for JPG inputs).
 */
export async function exportProcessedImage(
  filePath: string,
  mode: EnhanceMode,
  cropRect?: NormalizedRect | null,
  blackToWhiteThreshold?: number
): Promise<{ buffer: Buffer; format: 'jpeg' | 'png'; width: number; height: number }> {
  const validation = validateImageFile(filePath);
  if (!validation.ok) {
    throw new Error(validation.error);
  }
  const resolved = path.resolve(filePath);
  if (mode === 'original') {
    const meta = await sharp(resolved, { failOn: 'none' }).metadata();
    const orient = meta.orientation ?? 1;
    const effW = orient >= 5 && orient <= 8 ? (meta.height ?? 0) : (meta.width ?? 0);
    const effH = orient >= 5 && orient <= 8 ? (meta.width ?? 0) : (meta.height ?? 0);
    const hasCrop = isActiveCropRect(cropRect) && effW > 0 && effH > 0;
    if (!hasCrop) {
      const rawBuf = await fs.promises.readFile(resolved);
      return { buffer: rawBuf, format: validation.detectedFormat, width: effW, height: effH };
    }
    const region = resolveCropRegionPx(effW, effH, cropRect!);
    const pipe = sharp(resolved, { failOn: 'none' }).rotate().extract(region);
    if (validation.detectedFormat === 'png') {
      const out = await pipe.png({ compressionLevel: 4 }).toBuffer({ resolveWithObject: true });
      return { buffer: out.data, format: 'png', width: out.info.width, height: out.info.height };
    }
    const out = await pipe
      .jpeg({ quality: 99, chromaSubsampling: '4:4:4', optimiseCoding: true })
      .toBuffer({ resolveWithObject: true });
    return { buffer: out.data, format: 'jpeg', width: out.info.width, height: out.info.height };
  }

  const out = await enhanceImageToBuffer(resolved, mode, {
    previewQuality: 99,
    forceLossless: mode === 'black_to_white',
    cropRect,
    blackToWhiteThreshold,
  });
  return { buffer: out.buffer, format: out.format, width: out.width, height: out.height };
}

/**
 * Writes a temporary enhanced/cropped image file into the isolated job temp directory
 * (never touching the original file). Cleaned up by printQueueManager after spooling.
 */
export async function writeEnhancedTempImage(
  filePath: string,
  mode: EnhanceMode,
  tempDir: string,
  index: number,
  cropRect?: NormalizedRect | null,
  blackToWhiteThreshold?: number
): Promise<{ tempFilePath: string; format: 'jpeg' | 'png'; width: number; height: number; buffer: Buffer }> {
  // Always write lossless PNG intermediates for print output so zero JPEG recompression loss occurs
  const out = await enhanceImageToBuffer(filePath, mode, {
    forceLossless: true,
    cropRect,
    blackToWhiteThreshold,
  });
  const ext = out.format === 'png' ? '.png' : '.jpg';
  const tempFilePath = path.join(tempDir, `enhanced_${String(index + 1).padStart(3, '0')}_${mode}${ext}`);
  await fs.promises.writeFile(tempFilePath, out.buffer);
  return {
    tempFilePath,
    format: out.format,
    width: out.width,
    height: out.height,
    buffer: out.buffer,
  };
}
