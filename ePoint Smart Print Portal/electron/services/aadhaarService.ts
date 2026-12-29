import path from 'path';
import sharp, { type OverlayOptions } from 'sharp';
import { PDFDocument, rgb } from 'pdf-lib';
import type { AadhaarSheetRequest, CardFitMode } from '../types';
import { createTempJobDir, writePrivateTempFile } from './fileService';
import { buildAadhaarLayout, type CardLayoutPlan } from './aadhaarLayout';
import {
  checkLowSourceQualityWarning,
  computeEffectiveSourceDpi,
  resolveNativeSlotTargetPx,
  resolveSheetExportDpi,
} from './printQuality';

const MM_TO_PT = 72 / 25.4;
const MM_TO_INCH = 1 / 25.4;
const MAX_DATA_URL_CHARS = 35 * 1024 * 1024; // safety cap per side image

function mmToPx(mm: number, dpi: number): number {
  return Math.max(1, Math.round(mm * MM_TO_INCH * dpi));
}

function decodeImageDataUrl(dataUrl: string): Buffer {
  if (typeof dataUrl !== 'string' || dataUrl.length > MAX_DATA_URL_CHARS) {
    throw new Error('Invalid or oversized card image data.');
  }
  const match = dataUrl.match(/^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=\r\n]+)$/);
  if (!match) {
    throw new Error('Unsupported card image format. Expected PNG or JPEG data.');
  }
  return Buffer.from(match[2], 'base64');
}

/**
 * Prepares a card side as a LOSSLESS PNG for PDF embedding (zero JPEG recompression,
 * preserves full native extracted/source pixels under Maximum Quality, zero stretching).
 */
async function prepareCardSidePngForPdf(
  dataUrl: string,
  slotWidthMm: number,
  slotHeightMm: number,
  fitMode: CardFitMode,
  qualityMode: AadhaarSheetRequest['printQuality'],
  explicitDpi?: number
): Promise<{ pngBuf: Buffer; widthPx: number; heightPx: number; effectiveDpi: number; srcW: number; srcH: number }> {
  const srcBytes = decodeImageDataUrl(dataUrl);
  const rotatedBuf = await sharp(srcBytes, { failOn: 'none' }).rotate().toBuffer({ resolveWithObject: true });
  const srcW = rotatedBuf.info.width;
  const srcH = rotatedBuf.info.height;

  const target = resolveNativeSlotTargetPx(srcW, srcH, slotWidthMm, slotHeightMm, qualityMode, explicitDpi);
  let pipeline = sharp(rotatedBuf.data, { failOn: 'none' }).flatten({ background: { r: 255, g: 255, b: 255 } });

  if (fitMode === 'cover') {
    const slotAspect = slotWidthMm / Math.max(0.01, slotHeightMm);
    const srcAspect = srcW / Math.max(1, srcH);
    const covW = srcAspect > slotAspect ? Math.round(srcH * slotAspect) : srcW;
    const covH = srcAspect > slotAspect ? srcH : Math.round(srcW / slotAspect);
    const covTarget = resolveNativeSlotTargetPx(covW, covH, slotWidthMm, slotHeightMm, qualityMode, explicitDpi);
    pipeline = pipeline.resize(covTarget.widthPx, covTarget.heightPx, {
      fit: 'cover',
      position: 'center',
      kernel: sharp.kernel.lanczos3,
    });
  } else if (target.widthPx !== srcW || target.heightPx !== srcH) {
    pipeline = pipeline.resize(target.widthPx, target.heightPx, {
      fit: 'inside',
      withoutEnlargement: true,
      kernel: sharp.kernel.lanczos3,
    });
  }

  const out = await pipeline.png({ compressionLevel: 4 }).toBuffer({ resolveWithObject: true });
  const effectiveDpi = computeEffectiveSourceDpi(out.info.width, out.info.height, slotWidthMm, slotHeightMm);
  return {
    pngBuf: out.data,
    widthPx: out.info.width,
    heightPx: out.info.height,
    effectiveDpi,
    srcW,
    srcH,
  };
}

/**
 * Renders a single card side (front or back) onto exact (slotW, slotH) pixels for JPG sheet compositing.
 */
async function renderCardSideBufferForSheet(
  dataUrl: string,
  slotWpx: number,
  slotHpx: number,
  fitMode: CardFitMode
): Promise<Buffer> {
  const srcBytes = decodeImageDataUrl(dataUrl);
  return sharp(srcBytes, { failOn: 'none' })
    .rotate()
    .resize(slotWpx, slotHpx, {
      fit: fitMode === 'cover' ? 'cover' : 'contain',
      position: 'center',
      background: { r: 255, g: 255, b: 255, alpha: 1 },
      kernel: sharp.kernel.lanczos3,
    })
    .flatten({ background: { r: 255, g: 255, b: 255 } })
    .png({ compressionLevel: 3 })
    .toBuffer();
}

/**
 * Builds an exact-mm multi-page Aadhaar Smart Card print PDF using pdf-lib + sharp.
 * Embeds LOSSLESS PNG images preserving full native extracted/source pixels (zero JPEG recompression,
 * zero forced 300/600 DPI cap). Adds crisp 0.2 mm vector black cutting border matching assets/aadhar.html.
 * Stores ZERO personal info in PDF metadata.
 */
export async function buildAadhaarSheetPdfBytes(
  req: AadhaarSheetRequest
): Promise<{ pdfBytes: Uint8Array; layout: CardLayoutPlan; dpi: number; warnings: string[] }> {
  const layout = buildAadhaarLayout(req.paperSize, req.printSides, req.cards);
  if (layout.cardCount === 0 || layout.pageCount === 0) {
    throw new Error('No unlocked Aadhaar card front/back images available to generate.');
  }

  const qualityMode = req.printQuality ?? 'maximum';
  const drawBorder = req.drawBorder !== false;
  const fitMode: CardFitMode = req.fitMode === 'cover' ? 'cover' : 'contain';
  const warnings: string[] = [];

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle('ePoint Aadhaar Card Print Sheet');
  pdfDoc.setCreator('ePoint Smart Print Portal');
  pdfDoc.setProducer('ePoint Smart Print Portal (pdf-lib + sharp lossless)');

  const pageWpt = layout.paperWidthMm * MM_TO_PT;
  const pageHpt = layout.paperHeightMm * MM_TO_PT;
  // 0.2 mm vector border (~0.57 pt) matching assets/aadhar.html
  const borderWidthPt = 0.2 * MM_TO_PT;

  const embeddedCache = new Map<string, Awaited<ReturnType<typeof pdfDoc.embedPng>>>();
  let maxEffectiveDpi = 0;

  for (const planPage of layout.pages) {
    const page = pdfDoc.addPage([pageWpt, pageHpt]);
    page.drawRectangle({
      x: 0,
      y: 0,
      width: pageWpt,
      height: pageHpt,
      color: rgb(1, 1, 1),
    });

    for (const slot of planPage.slots) {
      const cacheKey = `${slot.cardId}:${slot.side}`;
      let embedded = embeddedCache.get(cacheKey);
      if (!embedded) {
        const prepared = await prepareCardSidePngForPdf(
          slot.dataUrl,
          slot.widthMm,
          slot.heightMm,
          fitMode,
          qualityMode,
          req.dpi
        );
        if (prepared.effectiveDpi > maxEffectiveDpi) maxEffectiveDpi = prepared.effectiveDpi;
        const lowWarn = checkLowSourceQualityWarning(
          `${slot.cardLabel} (${slot.side})`,
          prepared.srcW,
          prepared.srcH,
          slot.widthMm,
          slot.heightMm
        );
        if (lowWarn) warnings.push(lowWarn);
        embedded = await pdfDoc.embedPng(prepared.pngBuf);
        embeddedCache.set(cacheKey, embedded);
      }

      const xPt = slot.xMm * MM_TO_PT;
      const wPt = slot.widthMm * MM_TO_PT;
      const hPt = slot.heightMm * MM_TO_PT;
      const yPt = pageHpt - (slot.yMm + slot.heightMm) * MM_TO_PT;

      // Exact aspect-ratio contain math inside PDF slot — zero resampling loss!
      const natW = embedded.width;
      const natH = embedded.height;
      const scale = fitMode === 'cover' ? Math.max(wPt / natW, hPt / natH) : Math.min(wPt / natW, hPt / natH);
      const drawW = fitMode === 'cover' ? wPt : natW * scale;
      const drawH = fitMode === 'cover' ? hPt : natH * scale;
      const drawX = xPt + (wPt - drawW) / 2;
      const drawY = yPt + (hPt - drawH) / 2;

      page.drawImage(embedded, {
        x: drawX,
        y: drawY,
        width: drawW,
        height: drawH,
      });

      if (drawBorder) {
        page.drawRectangle({
          x: xPt,
          y: yPt,
          width: wPt,
          height: hPt,
          borderColor: rgb(0, 0, 0),
          borderWidth: borderWidthPt,
        });
      }
    }
  }

  const pdfBytes = await pdfDoc.save({ useObjectStreams: false });
  return { pdfBytes, layout, dpi: maxEffectiveDpi || 300, warnings };
}

/**
 * Writes a private (mode 0o600) temporary PDF strictly for Direct Print via Windows print helper.
 * Caller MUST clean up tempDir in finally.
 */
export async function buildAadhaarTempPdf(
  req: AadhaarSheetRequest
): Promise<{ tempDir: string; pdfPath: string; layout: CardLayoutPlan; dpi: number; warnings: string[] }> {
  const { pdfBytes, layout, dpi, warnings } = await buildAadhaarSheetPdfBytes(req);
  const tempDir = createTempJobDir();
  const pdfPath = path.join(tempDir, 'aadhaar-card-sheet.pdf');
  writePrivateTempFile(pdfPath, pdfBytes);
  return { tempDir, pdfPath, layout, dpi, warnings };
}

/**
 * Generates high-resolution JPG sheet image(s) for Download JPG (no forced 300 DPI ceiling).
 */
export async function buildAadhaarSheetJpgs(
  req: AadhaarSheetRequest
): Promise<{ buffers: Buffer[]; layout: CardLayoutPlan; widthPx: number; heightPx: number; dpi: number; warnings: string[] }> {
  const layout = buildAadhaarLayout(req.paperSize, req.printSides, req.cards);
  if (layout.cardCount === 0 || layout.pageCount === 0) {
    throw new Error('No unlocked Aadhaar card front/back images available to export.');
  }

  const qualityMode = req.printQuality ?? 'maximum';
  const drawBorder = req.drawBorder !== false;
  const fitMode: CardFitMode = req.fitMode === 'cover' ? 'cover' : 'contain';
  const warnings: string[] = [];

  // Probe source effective DPI so sheet resolution matches crisp extracted cards without downscaling
  let maxSourceDpi = 0;
  const seenProbe = new Set<string>();
  for (const planPage of layout.pages) {
    for (const slot of planPage.slots) {
      const k = `${slot.cardId}:${slot.side}`;
      if (seenProbe.has(k)) continue;
      seenProbe.add(k);
      const srcMeta = await sharp(decodeImageDataUrl(slot.dataUrl), { failOn: 'none' }).metadata();
      const eff = computeEffectiveSourceDpi(srcMeta.width ?? 0, srcMeta.height ?? 0, slot.widthMm, slot.heightMm);
      if (eff > maxSourceDpi) maxSourceDpi = eff;
      const lowWarn = checkLowSourceQualityWarning(
        `${slot.cardLabel} (${slot.side})`,
        srcMeta.width ?? 0,
        srcMeta.height ?? 0,
        slot.widthMm,
        slot.heightMm
      );
      if (lowWarn) warnings.push(lowWarn);
    }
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

  const pageWpx = mmToPx(layout.paperWidthMm, dpi);
  const pageHpx = mmToPx(layout.paperHeightMm, dpi);
  const slotWpx = mmToPx(layout.cardWidthMm, dpi);
  const slotHpx = mmToPx(layout.cardHeightMm, dpi);
  const strokePx = Math.max(1, Math.round(0.2 * MM_TO_INCH * dpi));

  const pngCache = new Map<string, Buffer>();
  const buffers: Buffer[] = [];

  for (const planPage of layout.pages) {
    const composites: OverlayOptions[] = [];
    const borderRects: string[] = [];

    for (const slot of planPage.slots) {
      const cacheKey = `${slot.cardId}:${slot.side}`;
      let pngBuf = pngCache.get(cacheKey);
      if (!pngBuf) {
        pngBuf = await renderCardSideBufferForSheet(slot.dataUrl, slotWpx, slotHpx, fitMode);
        pngCache.set(cacheKey, pngBuf);
      }

      const left = Math.round(slot.xMm * MM_TO_INCH * dpi);
      const top = Math.round(slot.yMm * MM_TO_INCH * dpi);

      composites.push({
        input: pngBuf,
        left: Math.max(0, Math.min(pageWpx - slotWpx, left)),
        top: Math.max(0, Math.min(pageHpx - slotHpx, top)),
      });

      if (drawBorder) {
        borderRects.push(
          `<rect x="${left + strokePx / 2}" y="${top + strokePx / 2}" width="${slotWpx - strokePx}" height="${slotHpx - strokePx}" fill="none" stroke="#000000" stroke-width="${strokePx}"/>`
        );
      }
    }

    if (drawBorder && borderRects.length > 0) {
      const svgOverlay = Buffer.from(
        `<svg width="${pageWpx}" height="${pageHpx}" xmlns="http://www.w3.org/2000/svg">${borderRects.join('')}</svg>`
      );
      composites.push({ input: svgOverlay, left: 0, top: 0 });
    }

    const jpgBuf = await sharp({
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

    buffers.push(jpgBuf);
  }

  return { buffers, layout, widthPx: pageWpx, heightPx: pageHpx, dpi, warnings };
}

export function formatAadhaarJobName(cardCount: number, paperSize: string, printSides: string): string {
  const modeLabel = printSides === 'duplex' ? 'Duplex' : 'Single Side';
  return `Aadhaar Card Print · ${cardCount} ${cardCount === 1 ? 'Card' : 'Cards'} · ${paperSize} (${modeLabel})`;
}
