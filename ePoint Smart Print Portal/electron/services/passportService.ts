import fs from 'fs';
import path from 'path';
import sharp, { type OverlayOptions } from 'sharp';
import { PDFDocument, rgb } from 'pdf-lib';
import type {
  PassportBgColor,
  PassportEditParams,
  PassportExportResult,
  PassportPanExportRequest,
  PassportPaperSize,
  PassportPhotoEntryInput,
  PassportPreviewImageResult,
  PassportSheetRequest,
  PassportSingleExportRequest,
  PassportSizeKey,
  PrintQualityMode,
} from '../types';
import { createTempJobDir, validateImageFile } from './fileService';
import {
  buildPassportLayout,
  PAN_SIZE_SPECS,
  PASSPORT_SIZE_SPECS,
  type PassportLayoutPlan,
} from './passportLayout';
import {
  checkLowSourceQualityWarning,
  computeEffectiveSourceDpi,
  resolveNativeSlotTargetPx,
  resolveSheetExportDpi,
} from './printQuality';

const MM_TO_PT = 72 / 25.4;
const MM_TO_INCH = 1 / 25.4;

export function mmToPx(mm: number, dpi: number): number {
  return Math.max(1, Math.round(mm * MM_TO_INCH * dpi));
}

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

function bgHexToRgb(bg: PassportBgColor): { r: number; g: number; b: number } | null {
  if (bg === 'white') return { r: 255, g: 255, b: 255 };
  if (bg === 'blue') return { r: 27, g: 102, b: 209 }; // studio passport blue (#1b66d1)
  return null;
}

/**
 * Loads an oriented preview data URL from the ORIGINAL file capped at maxSide px
 * so huge camera photos never freeze the renderer while full-res originals are used on export.
 */
export async function loadPassportPreviewImage(
  filePath: string,
  maxSide = 1600
): Promise<PassportPreviewImageResult> {
  const validation = validateImageFile(filePath);
  if (!validation.ok) {
    throw new Error(validation.error);
  }
  const resolved = path.resolve(filePath);
  const meta = await sharp(resolved, { failOn: 'none' }).metadata();
  const hasAlpha = validation.detectedFormat === 'png' && Boolean(meta.hasAlpha);

  const pipeline = sharp(resolved, { failOn: 'none' })
    .rotate()
    .resize({
      width: maxSide,
      height: maxSide,
      fit: 'inside',
      withoutEnlargement: true,
    });

  const result = hasAlpha
    ? await pipeline.png({ compressionLevel: 5 }).toBuffer({ resolveWithObject: true })
    : await pipeline.jpeg({ quality: 92 }).toBuffer({ resolveWithObject: true });

  const mime = hasAlpha ? 'image/png' : 'image/jpeg';
  return {
    path: resolved,
    width: result.info.width,
    height: result.info.height,
    hasAlpha,
    dataUrl: `data:${mime};base64,${result.data.toString('base64')}`,
  };
}

/**
 * Computes exact normalized crop rectangle within a transformed image of size (txW, txH).
 * Mirrors src/utils/passportCanvas.ts pixel-for-pixel.
 */
function resolveCropRegionPx(
  txW: number,
  txH: number,
  targetAspect: number,
  edit: PassportEditParams
): { left: number; top: number; width: number; height: number } {
  if (edit.hasCustomCrop && edit.cropW > 0.01 && edit.cropH > 0.01) {
    let left = Math.round(Math.max(0, Math.min(1, edit.cropX)) * txW);
    let top = Math.round(Math.max(0, Math.min(1, edit.cropY)) * txH);
    let width = Math.round(Math.max(0.01, Math.min(1, edit.cropW)) * txW);
    let height = Math.round(Math.max(0.01, Math.min(1, edit.cropH)) * txH);
    if (left + width > txW) width = txW - left;
    if (top + height > txH) height = txH - top;
    width = Math.max(1, width);
    height = Math.max(1, height);
    left = Math.max(0, Math.min(txW - width, left));
    top = Math.max(0, Math.min(txH - height, top));
    return { left, top, width, height };
  }

  // Default centered cover crop matching target aspect ratio, zoomed around center
  const srcAspect = txW / Math.max(1, txH);
  let baseW = txW;
  let baseH = txH;
  if (srcAspect > targetAspect) {
    baseW = txH * targetAspect;
  } else {
    baseH = txW / targetAspect;
  }

  const zoom = Math.max(0.5, Math.min(4, Number.isFinite(edit.zoom) ? edit.zoom : 1));
  const effZoom = Math.max(1, zoom); // cover crop never exceeds image bounds on auto crop
  const cropW = Math.max(1, Math.round(Math.min(txW, baseW / effZoom)));
  const cropH = Math.max(1, Math.round(Math.min(txH, baseH / effZoom)));
  const left = Math.max(0, Math.round((txW - cropW) / 2));
  const top = Math.max(0, Math.round((txH - cropH) / 2));
  return {
    left: Math.min(txW - cropW, left),
    top: Math.min(txH - cropH, top),
    width: cropW,
    height: cropH,
  };
}

/**
 * Applies brightness, contrast, and optional background fill directly to raw RGBA pixels
 * using the EXACT same formula as the original Passport Photo Editor HTML.
 */
function applyPixelAdjustments(
  rgba: Uint8Array,
  width: number,
  height: number,
  edit: PassportEditParams
): Uint8Array {
  const bright = Math.max(-100, Math.min(100, Number.isFinite(edit.brightness) ? edit.brightness : 0));
  const cont = Math.max(-100, Math.min(100, Number.isFinite(edit.contrast) ? edit.contrast : 0));
  const bgRgb = bgHexToRgb(edit.bgColor);
  // JPEG output must always composite transparency over white unless blue/white background explicitly chosen
  const fallbackBg = bgRgb ?? { r: 255, g: 255, b: 255 };

  const contrastFactor = cont !== 0 ? (259 * (cont + 255)) / (255 * (259 - cont)) : 1;
  const totalPixels = width * height;
  const rgbOut = new Uint8Array(totalPixels * 3);

  for (let i = 0; i < totalPixels; i++) {
    const s = i * 4;
    const a = rgba[s + 3] / 255;

    let r = rgba[s];
    let g = rgba[s + 1];
    let b = rgba[s + 2];

    if (bright !== 0) {
      r = Math.min(255, Math.max(0, r + bright));
      g = Math.min(255, Math.max(0, g + bright));
      b = Math.min(255, Math.max(0, b + bright));
    }

    if (cont !== 0) {
      r = Math.min(255, Math.max(0, contrastFactor * (r - 128) + 128));
      g = Math.min(255, Math.max(0, contrastFactor * (g - 128) + 128));
      b = Math.min(255, Math.max(0, contrastFactor * (b - 128) + 128));
    }

    // destination-over composite onto selected background (white/blue) or clean white for JPEG
    const o = i * 3;
    rgbOut[o] = clampByte(r * a + fallbackBg.r * (1 - a));
    rgbOut[o + 1] = clampByte(g * a + fallbackBg.g * (1 - a));
    rgbOut[o + 2] = clampByte(b * a + fallbackBg.b * (1 - a));
  }

  return rgbOut;
}

/**
 * Renders a single photo non-destructively from its ORIGINAL file on disk into an RGB raw buffer.
 * - When outW/outH are provided: resizes cleanly with Lanczos3 to exact target pixels.
 * - When qualityMode is provided without fixed outW/outH: preserves genuine cropped native pixels
 *   (NO forced downscaling to 300 DPI and NO artificial upscaling!).
 */
export async function renderPassportPhotoRgb(
  filePath: string,
  edit: PassportEditParams,
  outW: number | null,
  outH: number | null,
  rotate90ForSlot = false,
  targetSpec?: {
    widthMm: number;
    heightMm: number;
    qualityMode?: PrintQualityMode;
    explicitDpi?: number;
  }
): Promise<{ rgb: Uint8Array; width: number; height: number; sourceCropW: number; sourceCropH: number; effectiveDpi: number }> {
  const validation = validateImageFile(filePath);
  if (!validation.ok) {
    throw new Error(`Invalid image "${path.basename(filePath)}": ${validation.error}`);
  }

  const resolved = path.resolve(filePath);
  const bgRgb = bgHexToRgb(edit.bgColor) ?? { r: 255, g: 255, b: 255 };
  const normRot = ((Math.round(edit.rotation) % 360) + 360) % 360;

  // Step 1: EXIF auto-orient + user rotation + horizontal/vertical flip
  let basePipe = sharp(resolved, { failOn: 'none' }).rotate();
  if (normRot !== 0) {
    basePipe = basePipe.rotate(normRot, { background: { ...bgRgb, alpha: 1 } });
  }
  if (edit.flipH) {
    basePipe = basePipe.flop();
  }
  if (edit.flipV) {
    basePipe = basePipe.flip();
  }

  const transformed = await basePipe.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const txW = transformed.info.width;
  const txH = transformed.info.height;
  const txChannels = transformed.info.channels;

  // Step 2: Crop exact normalized region (or centered aspect-ratio cover crop)
  const targetAspect = targetSpec
    ? targetSpec.widthMm / Math.max(0.01, targetSpec.heightMm)
    : (outW ?? 1) / Math.max(1, outH ?? 1);
  const region = resolveCropRegionPx(txW, txH, targetAspect, edit);

  // Step 3: Resolve output dimensions (preserve native crop pixels under Maximum Quality!)
  let finalW = region.width;
  let finalH = region.height;
  let needsResize = false;

  if (outW !== null && outH !== null) {
    finalW = outW;
    finalH = outH;
    needsResize = finalW !== region.width || finalH !== region.height;
  } else if (targetSpec) {
    const slotTarget = resolveNativeSlotTargetPx(
      region.width,
      region.height,
      targetSpec.widthMm,
      targetSpec.heightMm,
      targetSpec.qualityMode,
      targetSpec.explicitDpi
    );
    finalW = slotTarget.widthPx;
    finalH = slotTarget.heightPx;
    needsResize = finalW !== region.width || finalH !== region.height;
  }

  let cropPipe = sharp(transformed.data, {
    raw: { width: txW, height: txH, channels: txChannels },
  }).extract(region);

  if (needsResize) {
    cropPipe = cropPipe.resize(finalW, finalH, {
      fit: 'fill',
      kernel: sharp.kernel.lanczos3,
    });
  }

  const { data: rgba, info } = await cropPipe.ensureAlpha().raw().toBuffer({ resolveWithObject: true });

  // Step 4: Brightness, contrast & background compositing (exact match to original editor)
  const rgbAdjusted = applyPixelAdjustments(
    new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength),
    info.width,
    info.height,
    edit
  );

  const effectiveDpi = targetSpec
    ? computeEffectiveSourceDpi(info.width, info.height, targetSpec.widthMm, targetSpec.heightMm)
    : 0;

  if (!rotate90ForSlot) {
    return {
      rgb: rgbAdjusted,
      width: info.width,
      height: info.height,
      sourceCropW: region.width,
      sourceCropH: region.height,
      effectiveDpi,
    };
  }

  // Step 5: Optional 90° clockwise rotation for sheet slot (e.g. 3.5×4.5 cm placed as 4.5×3.5 cm on A4/4R)
  const rotOut = await sharp(Buffer.from(rgbAdjusted.buffer, rgbAdjusted.byteOffset, rgbAdjusted.byteLength), {
    raw: { width: info.width, height: info.height, channels: 3 },
  })
    .rotate(90)
    .raw()
    .toBuffer({ resolveWithObject: true });

  return {
    rgb: new Uint8Array(rotOut.data.buffer, rotOut.data.byteOffset, rotOut.data.byteLength),
    width: rotOut.info.width,
    height: rotOut.info.height,
    sourceCropW: region.width,
    sourceCropH: region.height,
    effectiveDpi,
  };
}

/**
 * Exports ONE selected photo with all edits applied as a maximum-quality JPEG (no forced 300 DPI cap).
 */
export async function renderSinglePassportJpg(
  req: PassportSingleExportRequest
): Promise<{ buffer: Buffer; widthPx: number; heightPx: number; dpi: number; warnings: string[] }> {
  const spec = PASSPORT_SIZE_SPECS[req.sizeKey];
  const warnings: string[] = [];

  const rendered = await renderPassportPhotoRgb(req.filePath, req.edit, null, null, false, {
    widthMm: spec.widthMm,
    heightMm: spec.heightMm,
    qualityMode: req.printQuality ?? 'maximum',
    explicitDpi: req.dpi,
  });

  const lowWarn = checkLowSourceQualityWarning(
    req.fileName,
    rendered.sourceCropW,
    rendered.sourceCropH,
    spec.widthMm,
    spec.heightMm
  );
  if (lowWarn) warnings.push(lowWarn);

  const dpi = Math.max(72, rendered.effectiveDpi || 300);
  const buffer = await sharp(
    Buffer.from(rendered.rgb.buffer, rendered.rgb.byteOffset, rendered.rgb.byteLength),
    { raw: { width: rendered.width, height: rendered.height, channels: 3 } }
  )
    .withMetadata({ density: dpi })
    .jpeg({ quality: 99, chromaSubsampling: '4:4:4', optimiseCoding: true })
    .toBuffer();

  return { buffer, widthPx: rendered.width, heightPx: rendered.height, dpi, warnings };
}

/**
 * Exports PAN Card Photo (2.5 × 3.5 cm, <= 18 KB) or Signature (4.5 × 2 cm, <= 9 KB).
 * Searches for the highest legible JPEG quality & resolution strictly within maxBytes.
 * Never silently emits an oversized file.
 */
export async function renderPanCardJpg(
  req: PassportPanExportRequest
): Promise<{
  ok: true;
  buffer: Buffer;
  widthPx: number;
  heightPx: number;
  dpi: number;
  quality: number;
  byteSize: number;
} | {
  ok: false;
  warning: string;
  minAchievedBytes: number;
}> {
  const spec = PAN_SIZE_SPECS[req.panType];
  const maxBytes =
    req.maxBytes !== undefined && Number.isFinite(req.maxBytes) && req.maxBytes > 1024
      ? Math.min(spec.maxBytes, Math.floor(req.maxBytes))
      : spec.maxBytes;

  // Prefer highest crisp resolution that fits strictly under maxBytes with readable quality
  const dpiLadder = [350, 300, 250, 200, 175, 150, 120];
  const minReadableQuality = 35;
  const maxQuality = 94;
  let smallestSeen = Number.POSITIVE_INFINITY;

  for (const dpi of dpiLadder) {
    const outW = mmToPx(spec.widthMm, dpi);
    const outH = mmToPx(spec.heightMm, dpi);
    const rendered = await renderPassportPhotoRgb(req.filePath, req.edit, outW, outH, false);
    const rawBuf = Buffer.from(rendered.rgb.buffer, rendered.rgb.byteOffset, rendered.rgb.byteLength);

    const encodeAtQuality = async (q: number): Promise<Buffer> =>
      sharp(rawBuf, { raw: { width: rendered.width, height: rendered.height, channels: 3 } })
        .withMetadata({ density: dpi })
        .jpeg({
          quality: q,
          chromaSubsampling: q >= 85 ? '4:4:4' : '4:2:0',
          optimiseCoding: true,
        })
        .toBuffer();

    // Quick feasibility check at minimum acceptable quality for this DPI
    const minBuf = await encodeAtQuality(minReadableQuality);
    if (minBuf.length < smallestSeen) smallestSeen = minBuf.length;
    if (minBuf.length > maxBytes) {
      continue;
    }

    // Check top quality first (fast path for simple signatures!)
    const topBuf = await encodeAtQuality(maxQuality);
    if (topBuf.length <= maxBytes) {
      return {
        ok: true,
        buffer: topBuf,
        widthPx: rendered.width,
        heightPx: rendered.height,
        dpi,
        quality: maxQuality,
        byteSize: topBuf.length,
      };
    }

    // Binary search highest quality fitting strictly inside maxBytes
    let lo = minReadableQuality;
    let hi = maxQuality - 1;
    let bestBuf = minBuf;
    let bestQ = minReadableQuality;

    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      const candidate = await encodeAtQuality(mid);
      if (candidate.length <= maxBytes) {
        bestBuf = candidate;
        bestQ = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }

    return {
      ok: true,
      buffer: bestBuf,
      widthPx: rendered.width,
      heightPx: rendered.height,
      dpi,
      quality: bestQ,
      byteSize: bestBuf.length,
    };
  }

  return {
    ok: false,
    minAchievedBytes: smallestSeen === Number.POSITIVE_INFINITY ? 0 : smallestSeen,
    warning: `Could not compress ${spec.label} under ${(maxBytes / 1000).toFixed(1)} KB at acceptable readability (smallest achieved: ${(smallestSeen / 1000).toFixed(1)} KB). Try cropping closer, using a plain white background, or adjusting brightness/contrast.`,
  };
}

/**
 * Generates an exact-physical-dimension multi-page PDF sheet for Passport Photos.
 * Embeds LOSSLESS PNG images preserving full native cropped source pixels (zero JPEG recompression,
 * zero forced 300/600 DPI ceiling under Maximum Quality).
 */
export async function buildPassportSheetPdfBytes(
  req: PassportSheetRequest
): Promise<{ pdfBytes: Uint8Array; layout: PassportLayoutPlan; dpi: number; warnings: string[] }> {
  const layout = buildPassportLayout(req.sizeKey, req.paperSize, req.photos, req.marginMm, req.gapMm);
  if (layout.totalPhotos === 0 || layout.pageCount === 0) {
    throw new Error('No photos to generate. Upload at least one photo and check quantities.');
  }

  const qualityMode = req.printQuality ?? 'maximum';
  const drawBorder = req.drawBorder !== false;
  const spec = PASSPORT_SIZE_SPECS[req.sizeKey];
  const warnings: string[] = [];

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(`ePoint Passport Photo Sheet (${spec.label} · ${layout.paperSize})`);
  pdfDoc.setCreator('ePoint Smart Print Portal');
  pdfDoc.setProducer('ePoint Smart Print Portal (pdf-lib + sharp lossless)');

  // Render & embed each UNIQUE photo only ONCE as lossless PNG so 42-copy sheets stay fast, crisp & compact
  const embeddedMap = new Map<string, Awaited<ReturnType<typeof pdfDoc.embedPng>>>();
  let maxEffectiveDpi = 0;

  for (const p of req.photos) {
    if (Math.max(0, Math.floor(p.quantity)) <= 0) continue;
    const rendered = await renderPassportPhotoRgb(
      p.filePath,
      p.edit,
      null,
      null,
      layout.rotated,
      {
        widthMm: spec.widthMm,
        heightMm: spec.heightMm,
        qualityMode,
        explicitDpi: req.dpi,
      }
    );
    if (rendered.effectiveDpi > maxEffectiveDpi) maxEffectiveDpi = rendered.effectiveDpi;
    const lowWarn = checkLowSourceQualityWarning(
      p.fileName,
      rendered.sourceCropW,
      rendered.sourceCropH,
      spec.widthMm,
      spec.heightMm
    );
    if (lowWarn) warnings.push(lowWarn);

    const pngBuf = await sharp(
      Buffer.from(rendered.rgb.buffer, rendered.rgb.byteOffset, rendered.rgb.byteLength),
      { raw: { width: rendered.width, height: rendered.height, channels: 3 } }
    )
      .png({ compressionLevel: 4 })
      .toBuffer();

    const embedded = await pdfDoc.embedPng(pngBuf);
    embeddedMap.set(p.id, embedded);
  }

  const pageWpt = layout.paperWidthMm * MM_TO_PT;
  const pageHpt = layout.paperHeightMm * MM_TO_PT;

  for (const planPage of layout.pages) {
    const page = pdfDoc.addPage([pageWpt, pageHpt]);
    // Pure white page background
    page.drawRectangle({
      x: 0,
      y: 0,
      width: pageWpt,
      height: pageHpt,
      color: rgb(1, 1, 1),
    });

    for (const slot of planPage.slots) {
      const embedded = embeddedMap.get(slot.photoId);
      if (!embedded) continue;
      const xPt = slot.xMm * MM_TO_PT;
      const wPt = slot.widthMm * MM_TO_PT;
      const hPt = slot.heightMm * MM_TO_PT;
      // PDF origin is bottom-left; layout origin is top-left
      const yPt = pageHpt - (slot.yMm + slot.heightMm) * MM_TO_PT;

      page.drawImage(embedded, {
        x: xPt,
        y: yPt,
        width: wPt,
        height: hPt,
      });

      if (drawBorder) {
        page.drawRectangle({
          x: xPt,
          y: yPt,
          width: wPt,
          height: hPt,
          borderColor: rgb(0.15, 0.15, 0.15),
          borderWidth: 0.55,
        });
      }
    }
  }

  const pdfBytes = await pdfDoc.save({ useObjectStreams: false });
  return { pdfBytes, layout, dpi: maxEffectiveDpi || 300, warnings };
}

/**
 * Writes a temporary print-ready PDF strictly for Direct Print via ePoint's native Windows print helper.
 */
export async function buildPassportTempPdf(
  req: PassportSheetRequest
): Promise<{ tempDir: string; pdfPath: string; layout: PassportLayoutPlan; dpi: number; warnings: string[] }> {
  const { pdfBytes, layout, dpi, warnings } = await buildPassportSheetPdfBytes(req);
  const tempDir = createTempJobDir();
  const pdfPath = path.join(tempDir, 'passport-sheet.pdf');
  await fs.promises.writeFile(pdfPath, pdfBytes);
  return { tempDir, pdfPath, layout, dpi, warnings };
}

/**
 * Generates high-resolution JPG Sheet image buffer(s) — one JPG per page in the layout plan.
 * Honors global Print Quality (no forced 300 DPI ceiling; Maximum Quality scales to source detail safely).
 */
export async function buildPassportSheetJpgs(
  req: PassportSheetRequest
): Promise<{ buffers: Buffer[]; layout: PassportLayoutPlan; widthPx: number; heightPx: number; dpi: number; warnings: string[] }> {
  const layout = buildPassportLayout(req.sizeKey, req.paperSize, req.photos, req.marginMm, req.gapMm);
  if (layout.totalPhotos === 0 || layout.pageCount === 0) {
    throw new Error('No photos to generate. Upload at least one photo and check quantities.');
  }

  const qualityMode = req.printQuality ?? 'maximum';
  const drawBorder = req.drawBorder !== false;
  const spec = PASSPORT_SIZE_SPECS[req.sizeKey];
  const warnings: string[] = [];

  // Probe genuine source effective DPI first so sheet resolution matches source detail without forced downscale
  let maxSourceDpi = 0;
  for (const p of req.photos) {
    if (Math.max(0, Math.floor(p.quantity)) <= 0) continue;
    const probe = await renderPassportPhotoRgb(p.filePath, p.edit, null, null, false, {
      widthMm: spec.widthMm,
      heightMm: spec.heightMm,
      qualityMode,
      explicitDpi: req.dpi,
    });
    if (probe.effectiveDpi > maxSourceDpi) maxSourceDpi = probe.effectiveDpi;
    const lowWarn = checkLowSourceQualityWarning(
      p.fileName,
      probe.sourceCropW,
      probe.sourceCropH,
      spec.widthMm,
      spec.heightMm
    );
    if (lowWarn) warnings.push(lowWarn);
  }

  const sheetRes = resolveSheetExportDpi(
    qualityMode,
    req.dpi,
    layout.paperWidthMm,
    layout.paperHeightMm,
    maxSourceDpi
  );
  const dpi = sheetRes.dpi;
  if (sheetRes.warning) warnings.push(sheetRes.warning);

  const baseWpx = mmToPx(spec.widthMm, dpi);
  const baseHpx = mmToPx(spec.heightMm, dpi);

  const pageWpx = mmToPx(layout.paperWidthMm, dpi);
  const pageHpx = mmToPx(layout.paperHeightMm, dpi);

  // Pre-render each unique photo once as raw PNG buffer sized for exact slot pixels
  const renderedSlotPngs = new Map<string, Buffer>();
  for (const p of req.photos) {
    if (Math.max(0, Math.floor(p.quantity)) <= 0) continue;
    const rendered = await renderPassportPhotoRgb(
      p.filePath,
      p.edit,
      baseWpx,
      baseHpx,
      layout.rotated
    );
    const pngBuf = await sharp(
      Buffer.from(rendered.rgb.buffer, rendered.rgb.byteOffset, rendered.rgb.byteLength),
      { raw: { width: rendered.width, height: rendered.height, channels: 3 } }
    )
      .png({ compressionLevel: 3 })
      .toBuffer();
    renderedSlotPngs.set(p.id, pngBuf);
  }

  const buffers: Buffer[] = [];
  const strokePx = Math.max(1, Math.round((0.18 * dpi) / 25.4));

  for (const planPage of layout.pages) {
    const composites: OverlayOptions[] = [];
    const borderRects: string[] = [];

    for (const slot of planPage.slots) {
      const imgBuf = renderedSlotPngs.get(slot.photoId);
      if (!imgBuf) continue;
      const left = Math.round(slot.xMm * MM_TO_INCH * dpi);
      const top = Math.round(slot.yMm * MM_TO_INCH * dpi);
      const w = mmToPx(slot.widthMm, dpi);
      const h = mmToPx(slot.heightMm, dpi);

      composites.push({
        input: imgBuf,
        left: Math.max(0, Math.min(pageWpx - w, left)),
        top: Math.max(0, Math.min(pageHpx - h, top)),
      });

      if (drawBorder) {
        borderRects.push(
          `<rect x="${left + strokePx / 2}" y="${top + strokePx / 2}" width="${w - strokePx}" height="${h - strokePx}" fill="none" stroke="#262626" stroke-width="${strokePx}"/>`
        );
      }
    }

    if (drawBorder && borderRects.length > 0) {
      const svgOverlay = Buffer.from(
        `<svg width="${pageWpx}" height="${pageHpx}" xmlns="http://www.w3.org/2000/svg">${borderRects.join('')}</svg>`
      );
      composites.push({ input: svgOverlay, left: 0, top: 0 });
    }

    const sheetBuf = await sharp({
      create: {
        width: pageWpx,
        height: pageHpx,
        channels: 3,
        background: { r: 255, g: 255, b: 255 },
      },
    })
      .composite(composites)
      .withMetadata({ density: dpi })
      .jpeg({ quality: 99, chromaSubsampling: '4:4:4', optimiseCoding: true })
      .toBuffer();

    buffers.push(sheetBuf);
  }

  return { buffers, layout, widthPx: pageWpx, heightPx: pageHpx, dpi, warnings };
}

export function formatPassportJobName(
  sizeKey: PassportSizeKey,
  paperSize: PassportPaperSize,
  totalPhotos: number
): string {
  const label = PASSPORT_SIZE_SPECS[sizeKey].shortLabel;
  return `Passport Photos · ${label} · ${paperSize} (${totalPhotos} ${totalPhotos === 1 ? 'copy' : 'copies'})`;
}

export function makeExportFailure(warning: string): PassportExportResult {
  return {
    saved: false,
    paths: [],
    byteSizes: [],
    pages: 0,
    totalPhotos: 0,
    warning,
  };
}
