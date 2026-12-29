import path from 'path';
import sharp from 'sharp';
import { PDFDocument, rgb } from 'pdf-lib';
import type { AyushmanSheetRequest, CardFitMode } from '../types';
import { createTempJobDir, writePrivateTempFile } from './fileService';
import { buildAyushmanLayout, resolveAyushmanCardDimsMm, type AyushmanLayoutPlan } from './ayushmanLayout';
import {
  checkLowSourceQualityWarning,
  computeEffectiveSourceDpi,
  resolveNativeSlotTargetPx,
} from './printQuality';

const MM_TO_PT = 72 / 25.4;
const MAX_DATA_URL_CHARS = 35 * 1024 * 1024;

function decodeImageDataUrl(dataUrl: string): Buffer {
  if (typeof dataUrl !== 'string' || dataUrl.length > MAX_DATA_URL_CHARS) {
    throw new Error('Invalid or oversized Ayushman card image data.');
  }
  const match = dataUrl.match(/^data:image\/(png|jpeg|jpg);base64,([A-Za-z0-9+/=\r\n]+)$/);
  if (!match) {
    throw new Error('Unsupported Ayushman card image format. Expected PNG or JPEG.');
  }
  return Buffer.from(match[2], 'base64');
}

interface RgbColor {
  r: number;
  g: number;
  b: number;
}

interface FrontBannerInfo {
  data: Buffer<ArrayBufferLike>;
  width: number;
  height: number;
  topColor: RgbColor | null;
  bottomColor: RgbColor | null;
}

function rgbDist(r: number, g: number, b: number, c: RgbColor): number {
  const dr = r - c.r;
  const dg = g - c.g;
  const db = b - c.b;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/**
 * Samples the solid header (orange) & footer (dark green) background colors from
 * the Ayushman Front card only, and trims any outer 1–2 px white/anti-aliased edge
 * fringe so extended solid strips blend seamlessly with zero hairline gap.
 * Never trims real card content (strictly bounded to ~1.2% of height and only when
 * a solid matching row is confirmed right beneath the fringe).
 */
async function detectAndTrimAyushmanFrontBanners(srcBuf: Buffer): Promise<FrontBannerInfo> {
  const { data, info } = await sharp(srcBuf, { failOn: 'none' })
    .flatten({ background: { r: 255, g: 255, b: 255 } })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const w = info.width;
  const h = info.height;
  const ch = info.channels;

  const findModalChromaticColor = (yStart: number, yEnd: number): RgbColor | null => {
    const counts = new Map<number, { count: number; rSum: number; gSum: number; bSum: number }>();
    let total = 0;
    let chromatic = 0;
    const xStep = Math.max(1, Math.floor(w / 320));
    const yStep = Math.max(1, Math.floor((yEnd - yStart) / 36));
    for (let y = yStart; y < yEnd; y += yStep) {
      const rowOff = y * w * ch;
      for (let x = 0; x < w; x += xStep) {
        total++;
        const o = rowOff + x * ch;
        const r = data[o];
        const g = data[o + 1];
        const b = data[o + 2];
        const maxC = r > g ? (r > b ? r : b) : (g > b ? g : b);
        const minC = r < g ? (r < b ? r : b) : (g < b ? g : b);
        if (maxC - minC < 25) continue;
        chromatic++;
        // Quantize into 4-step bins to survive faint JPEG/AA noise while preserving exact mean RGB
        const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
        const cur = counts.get(key);
        if (cur) {
          cur.count++;
          cur.rSum += r;
          cur.gSum += g;
          cur.bSum += b;
        } else {
          counts.set(key, { count: 1, rSum: r, gSum: g, bSum: b });
        }
      }
    }
    if (total === 0 || chromatic / total < 0.35 || counts.size === 0) return null;
    let best: { count: number; rSum: number; gSum: number; bSum: number } | null = null;
    for (const entry of counts.values()) {
      if (!best || entry.count > best.count) best = entry;
    }
    if (!best || best.count / total < 0.28) return null;
    return {
      r: Math.round(best.rSum / best.count),
      g: Math.round(best.gSum / best.count),
      b: Math.round(best.bSum / best.count),
    };
  };

  const bandDepth = Math.max(4, Math.round(h * 0.08));
  const topColor = findModalChromaticColor(0, Math.min(h, bandDepth));
  const bottomColor = findModalChromaticColor(Math.max(0, h - bandDepth), h);

  const maxTrim = Math.min(28, Math.max(2, Math.round(h * 0.012)));
  const xStep = Math.max(1, Math.floor(w / 240));
  const rowMatchRatio = (y: number, color: RgbColor): number => {
    let matched = 0;
    let checked = 0;
    const rowOff = y * w * ch;
    const xStart = Math.floor(w * 0.03);
    const xEnd = Math.ceil(w * 0.97);
    for (let x = xStart; x < xEnd; x += xStep) {
      checked++;
      const o = rowOff + x * ch;
      if (rgbDist(data[o], data[o + 1], data[o + 2], color) <= 18) {
        matched++;
      }
    }
    return checked > 0 ? matched / checked : 0;
  };

  let trimTop = 0;
  if (topColor) {
    for (let y = 0; y < maxTrim; y++) {
      if (rowMatchRatio(y, topColor) >= 0.85) {
        trimTop = y;
        break;
      }
    }
  }

  let trimBot = 0;
  if (bottomColor) {
    for (let i = 0; i < maxTrim; i++) {
      const y = h - 1 - i;
      if (rowMatchRatio(y, bottomColor) >= 0.85) {
        trimBot = i;
        break;
      }
    }
  }

  // Also trim any 1–4 px outer white/anti-aliased vertical edge sliver next to the
  // solid top header & bottom footer so both color bars meet the card border flush.
  let trimLeft = 0;
  let trimRight = 0;
  if (topColor && bottomColor) {
    const maxTrimX = Math.min(20, Math.max(2, Math.round(w * 0.01)));
    const topBandY = Math.min(h - 1, trimTop + Math.max(2, Math.round(h * 0.015)));
    const botBandY = Math.max(0, h - 1 - trimBot - Math.max(2, Math.round(h * 0.015)));
    const isSolidCol = (x: number): boolean => {
      const oTop = (topBandY * w + x) * ch;
      const oBot = (botBandY * w + x) * ch;
      return (
        rgbDist(data[oTop], data[oTop + 1], data[oTop + 2], topColor) <= 18 &&
        rgbDist(data[oBot], data[oBot + 1], data[oBot + 2], bottomColor) <= 18
      );
    };
    for (let x = 0; x < maxTrimX; x++) {
      if (isSolidCol(x)) {
        trimLeft = x;
        break;
      }
    }
    for (let i = 0; i < maxTrimX; i++) {
      if (isSolidCol(w - 1 - i)) {
        trimRight = i;
        break;
      }
    }
  }

  const trimmedW = w - trimLeft - trimRight;
  const trimmedH = h - trimTop - trimBot;
  if (
    (trimTop > 0 || trimBot > 0 || trimLeft > 0 || trimRight > 0) &&
    trimmedW >= Math.round(w * 0.95) &&
    trimmedH >= Math.round(h * 0.9)
  ) {
    const out = await sharp(srcBuf, { failOn: 'none' })
      .flatten({ background: { r: 255, g: 255, b: 255 } })
      .extract({ left: trimLeft, top: trimTop, width: trimmedW, height: trimmedH })
      .png({ compressionLevel: 4 })
      .toBuffer({ resolveWithObject: true });
    return {
      data: out.data,
      width: out.info.width,
      height: out.info.height,
      topColor,
      bottomColor,
    };
  }

  return { data: srcBuf, width: w, height: h, topColor, bottomColor };
}

async function prepareAyushmanSidePngForPdf(
  dataUrl: string,
  side: 'front' | 'back',
  slotWidthMm: number,
  slotHeightMm: number,
  fitMode: CardFitMode,
  qualityMode: AyushmanSheetRequest['printQuality'],
  explicitDpi?: number
): Promise<{
  pngBuf: Buffer;
  effectiveDpi: number;
  srcW: number;
  srcH: number;
  topColor: RgbColor | null;
  bottomColor: RgbColor | null;
}> {
  const srcBytes = decodeImageDataUrl(dataUrl);
  const rotatedBuf = await sharp(srcBytes, { failOn: 'none' }).rotate().toBuffer({ resolveWithObject: true });

  // Only inspect/extend header & footer colors on the FRONT side — NEVER modify the reverse side.
  let workingBuf: Buffer<ArrayBufferLike> = rotatedBuf.data;
  let srcW = rotatedBuf.info.width;
  let srcH = rotatedBuf.info.height;
  let topColor: RgbColor | null = null;
  let bottomColor: RgbColor | null = null;
  if (side === 'front') {
    const info = await detectAndTrimAyushmanFrontBanners(rotatedBuf.data);
    workingBuf = info.data;
    srcW = info.width;
    srcH = info.height;
    topColor = info.topColor;
    bottomColor = info.bottomColor;
  }

  const target = resolveNativeSlotTargetPx(srcW, srcH, slotWidthMm, slotHeightMm, qualityMode, explicitDpi);
  let pipeline = sharp(workingBuf, { failOn: 'none' }).flatten({ background: { r: 255, g: 255, b: 255 } });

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
  return { pngBuf: out.data, effectiveDpi, srcW, srcH, topColor, bottomColor };
}

async function renderAyushmanSideJpeg(
  dataUrl: string,
  side: 'front' | 'back',
  slotWidthMm: number,
  slotHeightMm: number,
  fitMode: CardFitMode,
  qualityMode: AyushmanSheetRequest['printQuality'],
  explicitDpi?: number
): Promise<{ buffer: Buffer; widthPx: number; heightPx: number; dpi: number; srcW: number; srcH: number }> {
  const srcBytes = decodeImageDataUrl(dataUrl);
  const rotatedBuf = await sharp(srcBytes, { failOn: 'none' }).rotate().toBuffer({ resolveWithObject: true });

  // Only inspect/extend header & footer colors on the FRONT side — NEVER modify the reverse side.
  let workingBuf: Buffer<ArrayBufferLike> = rotatedBuf.data;
  let srcW = rotatedBuf.info.width;
  let srcH = rotatedBuf.info.height;
  let topColor: RgbColor | null = null;
  let bottomColor: RgbColor | null = null;
  if (side === 'front') {
    const info = await detectAndTrimAyushmanFrontBanners(rotatedBuf.data);
    workingBuf = info.data;
    srcW = info.width;
    srcH = info.height;
    topColor = info.topColor;
    bottomColor = info.bottomColor;
  }

  const target = resolveNativeSlotTargetPx(srcW, srcH, slotWidthMm, slotHeightMm, qualityMode, explicitDpi);
  let pipeline = sharp(workingBuf, { failOn: 'none' }).flatten({ background: { r: 255, g: 255, b: 255 } });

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

  let probeMeta = await pipeline.clone().toBuffer({ resolveWithObject: true });

  // Extend top orange & bottom dark green strips on Front JPG when wider than card slot aspect
  if (side === 'front' && fitMode === 'contain' && topColor && bottomColor) {
    const slotAspect = slotWidthMm / Math.max(0.01, slotHeightMm);
    const curAspect = probeMeta.info.width / Math.max(1, probeMeta.info.height);
    if (curAspect > slotAspect + 0.01) {
      const totalH = Math.round(probeMeta.info.width / slotAspect);
      const totalPad = totalH - probeMeta.info.height;
      if (totalPad > 0) {
        const padTop = Math.floor(totalPad / 2);
        const padBot = totalPad - padTop;
        const topStrip = await sharp({
          create: { width: probeMeta.info.width, height: padTop, channels: 3, background: topColor },
        })
          .png()
          .toBuffer();
        const botStrip = await sharp({
          create: { width: probeMeta.info.width, height: padBot, channels: 3, background: bottomColor },
        })
          .png()
          .toBuffer();
        const cardPng = await sharp(probeMeta.data).removeAlpha().png().toBuffer();
        probeMeta = await sharp({
          create: { width: probeMeta.info.width, height: totalH, channels: 3, background: { r: 255, g: 255, b: 255 } },
        })
          .composite([
            { input: topStrip, left: 0, top: 0 },
            { input: cardPng, left: 0, top: padTop },
            { input: botStrip, left: 0, top: padTop + probeMeta.info.height },
          ])
          .png()
          .toBuffer({ resolveWithObject: true });
      }
    }
  }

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
 * Generates an exact-physical-dimension multi-page Ayushman Card PDF sheet.
 * Embeds LOSSLESS PNG images preserving full native extracted photos, QR codes, text & logos.
 * Zero personal info stored in PDF metadata.
 */
export async function buildAyushmanSheetPdfBytes(
  req: AyushmanSheetRequest
): Promise<{ pdfBytes: Uint8Array; layout: AyushmanLayoutPlan; dpi: number; warnings: string[] }> {
  const layout = buildAyushmanLayout(
    req.paperSize,
    req.printSides,
    req.cardSizeMode,
    req.cards,
    req.marginMm,
    req.gapMm
  );
  if (layout.cardCount === 0 || layout.pageCount === 0) {
    throw new Error('No Ayushman card images available to generate.');
  }

  const qualityMode = req.printQuality ?? 'maximum';
  const drawBorder = req.drawBorder !== false;
  const fitMode: CardFitMode = req.fitMode === 'cover' ? 'cover' : 'contain';
  const warnings: string[] = [];

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle('ePoint Ayushman Card Print Sheet');
  pdfDoc.setCreator('ePoint Smart Print Portal');
  pdfDoc.setProducer('ePoint Smart Print Portal (pdf-lib + sharp lossless)');

  const pageWpt = layout.paperWidthMm * MM_TO_PT;
  const pageHpt = layout.paperHeightMm * MM_TO_PT;
  const borderWidthPt = 0.2 * MM_TO_PT;

  const embeddedCache = new Map<
    string,
    {
      image: Awaited<ReturnType<typeof pdfDoc.embedPng>>;
      topColor: RgbColor | null;
      bottomColor: RgbColor | null;
    }
  >();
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
      let cached = embeddedCache.get(cacheKey);
      if (!cached) {
        const prepared = await prepareAyushmanSidePngForPdf(
          slot.dataUrl,
          slot.side,
          slot.widthMm,
          slot.heightMm,
          fitMode,
          qualityMode,
          req.dpi
        );
        if (prepared.effectiveDpi > maxEffectiveDpi) maxEffectiveDpi = prepared.effectiveDpi;
        const lowWarn = checkLowSourceQualityWarning(
          `${slot.cardLabel} (${slot.side === 'front' ? 'front' : 'reverse'})`,
          prepared.srcW,
          prepared.srcH,
          slot.widthMm,
          slot.heightMm
        );
        if (lowWarn) warnings.push(lowWarn);
        cached = {
          image: await pdfDoc.embedPng(prepared.pngBuf),
          topColor: prepared.topColor,
          bottomColor: prepared.bottomColor,
        };
        embeddedCache.set(cacheKey, cached);
      }

      const xPt = slot.xMm * MM_TO_PT;
      const wPt = slot.widthMm * MM_TO_PT;
      const hPt = slot.heightMm * MM_TO_PT;
      const yPt = pageHpt - (slot.yMm + slot.heightMm) * MM_TO_PT;

      const natW = cached.image.width;
      const natH = cached.image.height;
      const scale = fitMode === 'cover' ? Math.max(wPt / natW, hPt / natH) : Math.min(wPt / natW, hPt / natH);
      const drawW = fitMode === 'cover' ? wPt : natW * scale;
      const drawH = fitMode === 'cover' ? hPt : natH * scale;
      const drawX = xPt + (wPt - drawW) / 2;
      const drawY = yPt + (hPt - drawH) / 2;

      // Extend header orange (top) and footer dark green (bottom) behind the FRONT card only
      // so zero empty white strips appear inside the CR80/slot border (no stretching or cropping).
      if (
        slot.side === 'front' &&
        fitMode === 'contain' &&
        drawH < hPt - 0.1 &&
        cached.topColor &&
        cached.bottomColor
      ) {
        const fillX = drawW >= wPt - 0.5 ? xPt : drawX;
        const fillW = drawW >= wPt - 0.5 ? wPt : drawW;
        // PDF Y-axis points upward: bottom half = dark green footer, top half = orange header.
        page.drawRectangle({
          x: fillX,
          y: yPt,
          width: fillW,
          height: hPt / 2,
          color: rgb(cached.bottomColor.r / 255, cached.bottomColor.g / 255, cached.bottomColor.b / 255),
        });
        page.drawRectangle({
          x: fillX,
          y: yPt + hPt / 2,
          width: fillW,
          height: hPt / 2,
          color: rgb(cached.topColor.r / 255, cached.topColor.g / 255, cached.topColor.b / 255),
        });
      }

      page.drawImage(cached.image, {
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

export async function buildAyushmanTempPdf(
  req: AyushmanSheetRequest
): Promise<{ tempDir: string; pdfPath: string; layout: AyushmanLayoutPlan; dpi: number; warnings: string[] }> {
  const { pdfBytes, layout, dpi, warnings } = await buildAyushmanSheetPdfBytes(req);
  const tempDir = createTempJobDir();
  const pdfPath = path.join(tempDir, 'ayushman-card-sheet.pdf');
  writePrivateTempFile(pdfPath, pdfBytes);
  return { tempDir, pdfPath, layout, dpi, warnings };
}

/**
 * Exports individual maximum-quality cropped Front and Reverse JPG images for each Ayushman card.
 */
export async function buildAyushmanIndividualJpgs(
  req: AyushmanSheetRequest
): Promise<{
  files: Array<{ suggestedName: string; buffer: Buffer; widthPx: number; heightPx: number }>;
  cardCount: number;
  dpi: number;
  warnings: string[];
}> {
  const usable = req.cards.filter((c) => Boolean(c.frontDataUrl || c.backDataUrl));
  if (usable.length === 0) {
    throw new Error('No Ayushman card images available to export.');
  }

  const qualityMode = req.printQuality ?? 'maximum';
  const dims = resolveAyushmanCardDimsMm(req.cardSizeMode, usable);
  const fitMode: CardFitMode = req.fitMode === 'cover' ? 'cover' : 'contain';

  const files: Array<{ suggestedName: string; buffer: Buffer; widthPx: number; heightPx: number }> = [];
  const warnings: string[] = [];
  let maxDpi = 0;

  for (let i = 0; i < usable.length; i++) {
    const card = usable[i];
    const num = i + 1;
    if (card.frontDataUrl) {
      const res = await renderAyushmanSideJpeg(
        card.frontDataUrl,
        'front',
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
        suggestedName: `ePoint-Ayushman-Card-${num}-Front.jpg`,
        buffer: res.buffer,
        widthPx: res.widthPx,
        heightPx: res.heightPx,
      });
    }
    if (card.backDataUrl) {
      const res = await renderAyushmanSideJpeg(
        card.backDataUrl,
        'back',
        dims.widthMm,
        dims.heightMm,
        fitMode,
        qualityMode,
        req.dpi
      );
      if (res.dpi > maxDpi) maxDpi = res.dpi;
      const lowWarn = checkLowSourceQualityWarning(
        `${card.label} (reverse)`,
        res.srcW,
        res.srcH,
        dims.widthMm,
        dims.heightMm
      );
      if (lowWarn) warnings.push(lowWarn);
      files.push({
        suggestedName: `ePoint-Ayushman-Card-${num}-Reverse.jpg`,
        buffer: res.buffer,
        widthPx: res.widthPx,
        heightPx: res.heightPx,
      });
    }
  }

  return { files, cardCount: usable.length, dpi: maxDpi || 300, warnings };
}

export function formatAyushmanJobName(cardCount: number, paperSize: string, printSides: string): string {
  const modeLabel = printSides === 'duplex' ? 'Duplex' : 'Single Side';
  return `Ayushman Card Print · ${cardCount} ${cardCount === 1 ? 'Card' : 'Cards'} · ${paperSize} (${modeLabel})`;
}
