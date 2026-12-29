import path from 'path';
import sharp from 'sharp';
import { PDFDocument, rgb } from 'pdf-lib';
import type { CardFitMode, PanSheetRequest } from '../types';
import { createTempJobDir, writePrivateTempFile } from './fileService';
import { buildPanLayout, resolvePanCardDimsMm, type PanLayoutPlan } from './panLayout';
import {
  checkLowSourceQualityWarning,
  computeEffectiveSourceDpi,
  resolveNativeSlotTargetPx,
} from './printQuality';

const MM_TO_PT = 72 / 25.4;
const MAX_DATA_URL_CHARS = 35 * 1024 * 1024;

function decodeImageDataUrl(dataUrl: string): Buffer {
  if (typeof dataUrl !== 'string' || dataUrl.length > MAX_DATA_URL_CHARS) {
    throw new Error('Invalid or oversized PAN card image data.');
  }
  const match = dataUrl.match(/^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=\r\n]+)$/);
  if (!match) {
    throw new Error('Unsupported PAN card image format. Expected PNG or JPEG.');
  }
  return Buffer.from(match[2], 'base64');
}

async function preparePanSidePngForPdf(
  dataUrl: string,
  slotWidthMm: number,
  slotHeightMm: number,
  fitMode: CardFitMode,
  qualityMode: PanSheetRequest['printQuality'],
  explicitDpi?: number
): Promise<{ pngBuf: Buffer; effectiveDpi: number; srcW: number; srcH: number }> {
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
  return { pngBuf: out.data, effectiveDpi, srcW, srcH };
}

async function renderPanSideJpeg(
  dataUrl: string,
  slotWidthMm: number,
  slotHeightMm: number,
  fitMode: CardFitMode,
  qualityMode: PanSheetRequest['printQuality'],
  explicitDpi?: number
): Promise<{ buffer: Buffer; widthPx: number; heightPx: number; dpi: number; srcW: number; srcH: number }> {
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

  const probeMeta = await pipeline.clone().toBuffer({ resolveWithObject: true });
  const dpi = Math.max(72, computeEffectiveSourceDpi(probeMeta.info.width, probeMeta.info.height, slotWidthMm, slotHeightMm));
  const out = await sharp(probeMeta.data)
    .withMetadata({ density: dpi })
    .jpeg({ quality: 99, chromaSubsampling: '4:4:4', optimiseCoding: true })
    .toBuffer({ resolveWithObject: true });

  return {
    buffer: out.data,
    widthPx: out.info.width,
    heightPx: out.info.height,
    dpi,
    srcW,
    srcH,
  };
}

/**
 * Generates an exact-physical-dimension multi-page PAN Card PDF sheet.
 * Embeds LOSSLESS PNG images preserving full native extracted QR codes, signatures, photos & text
 * (zero JPEG recompression, zero forced 300/600 DPI cap). Zero personal info stored in PDF metadata.
 */
export async function buildPanSheetPdfBytes(
  req: PanSheetRequest
): Promise<{ pdfBytes: Uint8Array; layout: PanLayoutPlan; dpi: number; warnings: string[] }> {
  const layout = buildPanLayout(
    req.paperSize,
    req.printSides,
    req.cardSizeMode,
    req.cards,
    req.marginMm,
    req.gapMm
  );
  if (layout.cardCount === 0 || layout.pageCount === 0) {
    throw new Error('No unlocked PAN card images available to generate.');
  }

  const qualityMode = req.printQuality ?? 'maximum';
  const drawBorder = req.drawBorder !== false;
  const fitMode: CardFitMode = req.fitMode === 'cover' ? 'cover' : 'contain';
  const warnings: string[] = [];

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle('ePoint PAN Card Print Sheet');
  pdfDoc.setCreator('ePoint Smart Print Portal');
  pdfDoc.setProducer('ePoint Smart Print Portal (pdf-lib + sharp lossless)');

  const pageWpt = layout.paperWidthMm * MM_TO_PT;
  const pageHpt = layout.paperHeightMm * MM_TO_PT;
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
        const prepared = await preparePanSidePngForPdf(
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

export async function buildPanTempPdf(
  req: PanSheetRequest
): Promise<{ tempDir: string; pdfPath: string; layout: PanLayoutPlan; dpi: number; warnings: string[] }> {
  const { pdfBytes, layout, dpi, warnings } = await buildPanSheetPdfBytes(req);
  const tempDir = createTempJobDir();
  const pdfPath = path.join(tempDir, 'pan-card-sheet.pdf');
  writePrivateTempFile(pdfPath, pdfBytes);
  return { tempDir, pdfPath, layout, dpi, warnings };
}

/**
 * Exports individual maximum-quality cropped Front and Back JPG images for each PAN card.
 * Preserves native cropped resolution under Maximum Quality (no forced 300 DPI ceiling or upscaling).
 */
export async function buildPanIndividualJpgs(
  req: PanSheetRequest
): Promise<{
  files: Array<{ suggestedName: string; buffer: Buffer; widthPx: number; heightPx: number }>;
  cardCount: number;
  dpi: number;
  warnings: string[];
}> {
  const usable = req.cards.filter((c) => Boolean(c.frontDataUrl || c.backDataUrl));
  if (usable.length === 0) {
    throw new Error('No unlocked PAN card images available to export.');
  }

  const qualityMode = req.printQuality ?? 'maximum';
  const dims = resolvePanCardDimsMm(req.cardSizeMode, usable);
  const fitMode: CardFitMode = req.fitMode === 'cover' ? 'cover' : 'contain';

  const files: Array<{ suggestedName: string; buffer: Buffer; widthPx: number; heightPx: number }> = [];
  const warnings: string[] = [];
  let maxDpi = 0;

  for (let i = 0; i < usable.length; i++) {
    const card = usable[i];
    const num = i + 1;
    if (card.frontDataUrl) {
      const res = await renderPanSideJpeg(
        card.frontDataUrl,
        dims.widthMm,
        dims.heightMm,
        fitMode,
        qualityMode,
        req.dpi
      );
      if (res.dpi > maxDpi) maxDpi = res.dpi;
      const lowWarn = checkLowSourceQualityWarning(
        `${card.label} (front)`,
        res.srcW,
        res.srcH,
        dims.widthMm,
        dims.heightMm
      );
      if (lowWarn) warnings.push(lowWarn);
      files.push({
        suggestedName: `ePoint-PAN-Card-${num}-Front.jpg`,
        buffer: res.buffer,
        widthPx: res.widthPx,
        heightPx: res.heightPx,
      });
    }
    if (card.backDataUrl) {
      const res = await renderPanSideJpeg(
        card.backDataUrl,
        dims.widthMm,
        dims.heightMm,
        fitMode,
        qualityMode,
        req.dpi
      );
      if (res.dpi > maxDpi) maxDpi = res.dpi;
      const lowWarn = checkLowSourceQualityWarning(
        `${card.label} (back)`,
        res.srcW,
        res.srcH,
        dims.widthMm,
        dims.heightMm
      );
      if (lowWarn) warnings.push(lowWarn);
      files.push({
        suggestedName: `ePoint-PAN-Card-${num}-Back.jpg`,
        buffer: res.buffer,
        widthPx: res.widthPx,
        heightPx: res.heightPx,
      });
    }
  }

  return { files, cardCount: usable.length, dpi: maxDpi || 300, warnings };
}

export function formatPanJobName(cardCount: number, paperSize: string, printSides: string): string {
  const modeLabel = printSides === 'duplex' ? 'Duplex' : 'Single Side';
  return `PAN Card Print · ${cardCount} ${cardCount === 1 ? 'Card' : 'Cards'} · ${paperSize} (${modeLabel})`;
}
