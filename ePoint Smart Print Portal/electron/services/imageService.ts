import fs from 'fs';
import path from 'path';
import sharp, { type Metadata } from 'sharp';
import { PDFDocument } from 'pdf-lib';
import { EnhanceMode, FitMode, InspectedImage, NormalizedRect, OrientationMode, PrintSides } from '../types';
import { createTempJobDir, validateImageFile } from './fileService';
import { isActiveCropRect, resolveCropRegionPx, writeEnhancedTempImage } from './docEnhanceService';

const MM_TO_PT = 72 / 25.4;

const STANDARD_PAPER_MM: Record<string, { w: number; h: number }> = {
  A4: { w: 210, h: 297 },
  A5: { w: 148, h: 210 },
  A3: { w: 297, h: 420 },
  '4x6': { w: 101.6, h: 152.4 },
  '4×6': { w: 101.6, h: 152.4 },
  '4×6 in': { w: 101.6, h: 152.4 },
  '4x6 in': { w: 101.6, h: 152.4 },
  '5x7': { w: 127, h: 177.8 },
  '5×7 in': { w: 127, h: 177.8 },
  Letter: { w: 215.9, h: 279.4 },
  Legal: { w: 215.9, h: 355.6 },
};

export function resolvePaperSizeMm(
  paperSize: string,
  customW?: number,
  customH?: number
): { widthMm: number; heightMm: number } {
  if (customW && customH && customW > 10 && customH > 10) {
    return { widthMm: customW, heightMm: customH };
  }
  const trimmed = (paperSize || 'A4').trim();
  for (const [key, dims] of Object.entries(STANDARD_PAPER_MM)) {
    if (key.toLowerCase() === trimmed.toLowerCase()) {
      return { widthMm: dims.w, heightMm: dims.h };
    }
  }
  const lower = trimmed.toLowerCase();
  if (lower.includes('a5')) return { widthMm: 148, heightMm: 210 };
  if (lower.includes('a3')) return { widthMm: 297, heightMm: 420 };
  if (lower.includes('4x6') || lower.includes('4×6') || lower.includes('10x15') || lower.includes('postcard')) {
    return { widthMm: 101.6, heightMm: 152.4 };
  }
  if (lower.includes('5x7') || lower.includes('5×7')) return { widthMm: 127, heightMm: 177.8 };
  if (lower.includes('legal')) return { widthMm: 215.9, heightMm: 355.6 };
  if (lower.includes('letter')) return { widthMm: 215.9, heightMm: 279.4 };
  return { widthMm: 210, heightMm: 297 };
}

function getEffectiveDimensions(meta: Metadata): { width: number; height: number } {
  const rawW = meta.width ?? 0;
  const rawH = meta.height ?? 0;
  const orient = meta.orientation ?? 1;
  // EXIF orientations 5, 6, 7, 8 swap width and height
  if (orient >= 5 && orient <= 8) {
    return { width: rawH, height: rawW };
  }
  return { width: rawW, height: rawH };
}

export async function inspectImage(filePath: string): Promise<InspectedImage> {
  const fileName = path.basename(filePath);
  const validation = validateImageFile(filePath);
  if (!validation.ok) {
    return {
      path: filePath,
      fileName,
      fileSize: 0,
      width: 0,
      height: 0,
      format: '',
      detectedOrientation: 'portrait',
      hasAlpha: false,
      thumbnailDataUrl: '',
      error: validation.error,
    };
  }

  try {
    const img = sharp(filePath, { failOn: 'none' });
    const meta = await img.metadata();
    const { width, height } = getEffectiveDimensions(meta);
    if (width <= 0 || height <= 0) {
      throw new Error('Could not determine image dimensions.');
    }

    const detectedOrientation: 'portrait' | 'landscape' | 'square' =
      width > height ? 'landscape' : height > width ? 'portrait' : 'square';

    const keepPngAlpha = validation.detectedFormat === 'png' && Boolean(meta.hasAlpha);
    const thumbPipeline = sharp(filePath, { failOn: 'none' })
      .rotate() // auto-orient for accurate preview without altering source file
      .resize({ width: 360, height: 360, fit: 'inside', withoutEnlargement: true });

    const thumbBuf = keepPngAlpha
      ? await thumbPipeline.png({ compressionLevel: 6 }).toBuffer()
      : await thumbPipeline.jpeg({ quality: 82 }).toBuffer();

    const mime = keepPngAlpha ? 'image/png' : 'image/jpeg';

    return {
      path: path.resolve(filePath),
      fileName,
      fileSize: validation.size,
      width,
      height,
      format: validation.detectedFormat.toUpperCase(),
      detectedOrientation,
      hasAlpha: keepPngAlpha,
      thumbnailDataUrl: `data:${mime};base64,${thumbBuf.toString('base64')}`,
    };
  } catch (err) {
    return {
      path: path.resolve(filePath),
      fileName,
      fileSize: validation.size,
      width: 0,
      height: 0,
      format: validation.detectedFormat.toUpperCase(),
      detectedOrientation: 'portrait',
      hasAlpha: false,
      thumbnailDataUrl: '',
      error: err instanceof Error ? err.message : 'Unable to inspect image.',
    };
  }
}

export async function inspectImages(filePaths: string[]): Promise<InspectedImage[]> {
  const results: InspectedImage[] = [];
  for (const fp of filePaths) {
    results.push(await inspectImage(fp));
  }
  return results;
}

export interface BuildImagePdfOptions {
  imagePaths: string[];
  enhanceModes?: EnhanceMode[];
  blackToWhiteThresholds?: number[];
  cropRects?: Array<NormalizedRect | null>;
  paperSize: string;
  paperWidthMm?: number;
  paperHeightMm?: number;
  orientation: OrientationMode;
  printSides: PrintSides;
  fitMode?: FitMode;
}

export interface BuiltImagePdfResult {
  tempDir: string;
  pdfPath: string;
  pageCount: number;
  paperWidthMm: number;
  paperHeightMm: number;
  sheetOrientation: 'portrait' | 'landscape';
}

/**
 * Generates a temporary print-ready PDF strictly for ONE image sequence job.
 * - NEVER alters original image files.
 * - NEVER mixes images with PDFs.
 * - Preserves exact selected image sequence (index 0 -> page 1, index 1 -> page 2, ...).
 * - Preserves original JPEG/PNG bytes without lossy recompression whenever safe.
 */
export async function buildImageSequencePdf(opts: BuildImagePdfOptions): Promise<BuiltImagePdfResult> {
  if (!opts.imagePaths || opts.imagePaths.length === 0) {
    throw new Error('No images provided for printing.');
  }

  const basePaper = resolvePaperSizeMm(opts.paperSize, opts.paperWidthMm, opts.paperHeightMm);
  const shortMm = Math.min(basePaper.widthMm, basePaper.heightMm);
  const longMm = Math.max(basePaper.widthMm, basePaper.heightMm);
  const fitMode: FitMode = opts.fitMode ?? 'contain';

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle('ePoint Smart Print Portal - Image Sequence');
  pdfDoc.setCreator('ePoint Smart Print Portal');
  pdfDoc.setProducer('ePoint Smart Print Portal (pdf-lib + sharp)');

  // Inspect orientations up front (respecting crop on image #1) so duplex auto-orientation keeps consistent sheet orientation
  const firstMeta = await sharp(opts.imagePaths[0], { failOn: 'none' }).metadata();
  const firstRawDims = getEffectiveDimensions(firstMeta);
  const firstCrop = opts.cropRects?.[0] ?? null;
  const firstDims = isActiveCropRect(firstCrop)
    ? resolveCropRegionPx(firstRawDims.width, firstRawDims.height, firstCrop)
    : firstRawDims;
  const firstIsLandscape = firstDims.width > firstDims.height;

  const duplexSheetLandscape =
    opts.orientation === 'landscape'
      ? true
      : opts.orientation === 'portrait'
        ? false
        : firstIsLandscape;

  const tempDir = createTempJobDir();

  for (let idx = 0; idx < opts.imagePaths.length; idx++) {
    const imgPath = opts.imagePaths[idx];
    const enhanceMode: EnhanceMode = opts.enhanceModes?.[idx] ?? 'original';
    const threshold = opts.blackToWhiteThresholds?.[idx];
    const cropRect = opts.cropRects?.[idx] ?? null;
    const hasCrop = isActiveCropRect(cropRect);
    const validation = validateImageFile(imgPath);
    if (!validation.ok) {
      throw new Error(`Invalid image "${path.basename(imgPath)}": ${validation.error}`);
    }

    const rawMeta = await sharp(imgPath, { failOn: 'none' }).metadata();
    const rawEffDims = getEffectiveDimensions(rawMeta);
    const cropRegion = hasCrop ? resolveCropRegionPx(rawEffDims.width, rawEffDims.height, cropRect!) : null;
    const effDims = cropRegion ? { width: cropRegion.width, height: cropRegion.height } : rawEffDims;
    const hasExifRotation = (rawMeta.orientation ?? 1) !== 1;
    const isCmykOrOther = rawMeta.space !== 'srgb' && rawMeta.space !== 'b-w' && rawMeta.space !== undefined;
    const imgIsLandscape = effDims.width > effDims.height;

    const pageIsLandscape =
      opts.printSides === 'duplex'
        ? duplexSheetLandscape
        : opts.orientation === 'landscape'
          ? true
          : opts.orientation === 'portrait'
            ? false
            : imgIsLandscape;

    const pageWpt = (pageIsLandscape ? longMm : shortMm) * MM_TO_PT;
    const pageHpt = (pageIsLandscape ? shortMm : longMm) * MM_TO_PT;

    let embedded;
    if (enhanceMode !== 'original' || hasCrop) {
      // Non-destructive crop & optional document scanner enhancement:
      // Always computed from ORIGINAL file and embedded as LOSSLESS PNG (zero JPEG recompression loss!)
      if (enhanceMode !== 'original') {
        const enhanced = await writeEnhancedTempImage(imgPath, enhanceMode, tempDir, idx, cropRect, threshold);
        embedded =
          enhanced.format === 'png'
            ? await pdfDoc.embedPng(enhanced.buffer)
            : await pdfDoc.embedJpg(enhanced.buffer);
      } else {
        let pipe = sharp(imgPath, { failOn: 'none' }).rotate();
        if (cropRegion) {
          pipe = pipe.extract(cropRegion);
        }
        if (isCmykOrOther) {
          pipe = pipe.toColorspace('srgb');
        }
        const croppedPng = await pipe.png({ compressionLevel: 4 }).toBuffer();
        embedded = await pdfDoc.embedPng(croppedPng);
      }
    } else if (validation.detectedFormat === 'jpeg' && !hasExifRotation && !isCmykOrOther) {
      // Zero-loss pass-through: embed original JPEG bytes directly
      const rawBytes = await fs.promises.readFile(imgPath);
      embedded = await pdfDoc.embedJpg(rawBytes);
    } else if (validation.detectedFormat === 'png' && !hasExifRotation && !isCmykOrOther && !rawMeta.hasAlpha) {
      // Zero-loss pass-through: embed original PNG bytes directly
      const rawBytes = await fs.promises.readFile(imgPath);
      embedded = await pdfDoc.embedPng(rawBytes);
    } else if (validation.detectedFormat === 'png') {
      // Preserve EXIF orientation & PNG alpha transparency cleanly
      let pipeline = sharp(imgPath, { failOn: 'none' }).rotate();
      if (isCmykOrOther) {
        pipeline = pipeline.toColorspace('srgb');
      }
      const processed = await pipeline.png({ compressionLevel: 6 }).toBuffer();
      embedded = await pdfDoc.embedPng(processed);
    } else {
      // Lossless PNG intermediate preserves full native pixels with zero recompression loss on EXIF-rotated/CMYK inputs
      const processed = await sharp(imgPath, { failOn: 'none' })
        .rotate()
        .flatten({ background: { r: 255, g: 255, b: 255 } })
        .toColorspace('srgb')
        .png({ compressionLevel: 4 })
        .toBuffer();
      embedded = await pdfDoc.embedPng(processed);
    }

    const page = pdfDoc.addPage([pageWpt, pageHpt]);
    const natW = embedded.width;
    const natH = embedded.height;

    const scaleX = pageWpt / natW;
    const scaleY = pageHpt / natH;
    const ratio = fitMode === 'cover' ? Math.max(scaleX, scaleY) : Math.min(scaleX, scaleY);

    // Subtle 0 margin for cover / full-sheet photo, clean tiny 0-margin contain preserving exact aspect ratio
    const drawW = natW * ratio;
    const drawH = natH * ratio;
    const x = (pageWpt - drawW) / 2;
    const y = (pageHpt - drawH) / 2;

    page.drawImage(embedded, { x, y, width: drawW, height: drawH });
  }

  const pdfPath = path.join(tempDir, 'image-sequence.pdf');
  const savedBytes = await pdfDoc.save();
  await fs.promises.writeFile(pdfPath, savedBytes);

  return {
    tempDir,
    pdfPath,
    pageCount: pdfDoc.getPageCount(),
    paperWidthMm: duplexSheetLandscape ? longMm : shortMm,
    paperHeightMm: duplexSheetLandscape ? shortMm : longMm,
    sheetOrientation: duplexSheetLandscape ? 'landscape' : 'portrait',
  };
}
