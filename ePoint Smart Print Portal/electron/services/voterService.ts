import path from 'path';
import sharp from 'sharp';
import { PDFDocument, rgb } from 'pdf-lib';
import type { CardFitMode, VoterSheetRequest } from '../types';
import { createTempJobDir, writePrivateTempFile } from './fileService';
import { buildVoterLayout, resolveVoterCardDimsMm, type VoterLayoutPlan } from './voterLayout';
import {
  checkLowSourceQualityWarning,
  computeEffectiveSourceDpi,
  resolveNativeSlotTargetPx,
} from './printQuality';

const MM_TO_PT = 72 / 25.4;
const MAX_DATA_URL_CHARS = 35 * 1024 * 1024;

function decodeImageDataUrl(dataUrl: string): Buffer {
  if (typeof dataUrl !== 'string' || dataUrl.length > MAX_DATA_URL_CHARS) {
    throw new Error('Invalid or oversized Voter ID card image data.');
  }
  const match = dataUrl.match(/^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=\r\n]+)$/);
  if (!match) {
    throw new Error('Unsupported Voter ID card image format. Expected PNG or JPEG.');
  }
  return Buffer.from(match[2], 'base64');
}

async function prepareVoterSidePngForPdf(
  dataUrl: string,
  slotWidthMm: number,
  slotHeightMm: number,
  fitMode: CardFitMode,
  qualityMode: VoterSheetRequest['printQuality'],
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

async function renderVoterSideJpeg(
  dataUrl: string,
  slotWidthMm: number,
  slotHeightMm: number,
  fitMode: CardFitMode,
  qualityMode: VoterSheetRequest['printQuality'],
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
 * Generates an exact-physical-dimension multi-page Voter ID Card PDF sheet.
 * Embeds LOSSLESS PNG images preserving full native extracted photo, QR code & micro text.
 * Zero personal info stored in PDF metadata.
 */
export async function buildVoterSheetPdfBytes(
  req: VoterSheetRequest
): Promise<{ pdfBytes: Uint8Array; layout: VoterLayoutPlan; dpi: number; warnings: string[] }> {
  const layout = buildVoterLayout(
    req.paperSize,
    req.printSides,
    req.cardSizeMode,
    req.cards,
    req.marginMm,
    req.gapMm
  );
  if (layout.cardCount === 0 || layout.pageCount === 0) {
    throw new Error('No Voter ID card images available to generate.');
  }

  const qualityMode = req.printQuality ?? 'maximum';
  const drawBorder = req.drawBorder !== false;
  const fitMode: CardFitMode = req.fitMode === 'cover' ? 'cover' : 'contain';
  const warnings: string[] = [];

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle('ePoint Voter ID Card Print Sheet');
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
        const prepared = await prepareVoterSidePngForPdf(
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

export async function buildVoterTempPdf(
  req: VoterSheetRequest
): Promise<{ tempDir: string; pdfPath: string; layout: VoterLayoutPlan; dpi: number; warnings: string[] }> {
  const { pdfBytes, layout, dpi, warnings } = await buildVoterSheetPdfBytes(req);
  const tempDir = createTempJobDir();
  const pdfPath = path.join(tempDir, 'voter-id-card-sheet.pdf');
  writePrivateTempFile(pdfPath, pdfBytes);
  return { tempDir, pdfPath, layout, dpi, warnings };
}

/**
 * Exports individual maximum-quality cropped Front and Back JPG images for each Voter ID card.
 */
export async function buildVoterIndividualJpgs(
  req: VoterSheetRequest
): Promise<{
  files: Array<{ suggestedName: string; buffer: Buffer; widthPx: number; heightPx: number }>;
  cardCount: number;
  dpi: number;
  warnings: string[];
}> {
  const usable = req.cards.filter((c) => Boolean(c.frontDataUrl || c.backDataUrl));
  if (usable.length === 0) {
    throw new Error('No Voter ID card images available to export.');
  }

  const qualityMode = req.printQuality ?? 'maximum';
  const dims = resolveVoterCardDimsMm(req.cardSizeMode, usable);
  const fitMode: CardFitMode = req.fitMode === 'cover' ? 'cover' : 'contain';

  const files: Array<{ suggestedName: string; buffer: Buffer; widthPx: number; heightPx: number }> = [];
  const warnings: string[] = [];
  let maxDpi = 0;

  for (let i = 0; i < usable.length; i++) {
    const card = usable[i];
    const num = i + 1;
    if (card.frontDataUrl) {
      const res = await renderVoterSideJpeg(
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
        suggestedName: `ePoint-Voter-ID-Card-${num}-Front.jpg`,
        buffer: res.buffer,
        widthPx: res.widthPx,
        heightPx: res.heightPx,
      });
    }
    if (card.backDataUrl) {
      const res = await renderVoterSideJpeg(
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
        suggestedName: `ePoint-Voter-ID-Card-${num}-Back.jpg`,
        buffer: res.buffer,
        widthPx: res.widthPx,
        heightPx: res.heightPx,
      });
    }
  }

  return { files, cardCount: usable.length, dpi: maxDpi || 300, warnings };
}

export function formatVoterJobName(cardCount: number, paperSize: string, printSides: string): string {
  const modeLabel = printSides === 'duplex' ? 'Duplex' : 'Single Side';
  return `Voter ID Card Print · ${cardCount} ${cardCount === 1 ? 'Card' : 'Cards'} · ${paperSize} (${modeLabel})`;
}
