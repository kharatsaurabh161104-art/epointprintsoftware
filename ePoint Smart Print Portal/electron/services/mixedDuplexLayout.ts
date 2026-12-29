import fs from 'fs';
import path from 'path';
import { PDFDocument, degrees } from 'pdf-lib';
import type { DuplexBinding, OrientationMode, PrintSides } from '../types';
import { createTempJobDir, writePrivateTempFile } from './fileService';

export interface MixedSheetPlanEntry {
  sheetNumber: number; // 1-indexed physical sheet
  frontPage: number | null; // 1-indexed source PDF page
  backPage: number | null; // 1-indexed source PDF page, or null for blank backing side
  mode: PrintSides; // 'single' for single-sided sheet, 'duplex' for duplex sheet
  frontIsBlank: boolean;
  backIsBlank: boolean;
}

export interface MixedSheetPlan {
  sheets: MixedSheetPlanEntry[];
  totalDocumentPages: number;
  singleSidedPages: number;
  doubleSidedPages: number;
  blankBackingSides: number;
  physicalSheetsPerCopy: number;
  hasSingle: boolean;
  hasDuplex: boolean;
  isMixed: boolean;
  hasAnyBackPage: boolean;
}

export function normalizePageSideMap(
  raw: Record<string, PrintSides> | undefined | null
): Record<number, PrintSides> {
  const out: Record<number, PrintSides> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw)) {
    if (!/^\d+$/.test(k)) continue;
    const pageNum = Number.parseInt(k, 10);
    if (pageNum >= 1 && (v === 'single' || v === 'duplex')) {
      out[pageNum] = v;
    }
  }
  return out;
}

export function getEffectivePageSide(
  pageNumber: number,
  defaultSide: PrintSides,
  pageSideMap?: Record<number, PrintSides> | Record<string, PrintSides>
): PrintSides {
  if (!pageSideMap) return defaultSide;
  const hit = (pageSideMap as Record<string | number, PrintSides>)[pageNumber]
    ?? (pageSideMap as Record<string, PrintSides>)[String(pageNumber)];
  return hit === 'single' || hit === 'duplex' ? hit : defaultSide;
}

/**
 * Exact physical sheet imposition planner for mixed simplex/duplex documents.
 * Rules:
 * - Every single-sided page starts its OWN new physical sheet: (front=p, back=null).
 * - Consecutive double-sided pages pair cleanly: (p[i] front, p[i+1] back).
 * - A trailing odd double-sided page ends its sheet with (front=p, back=null).
 * - A single-sided page NEVER shares a sheet with a previous or next page.
 */
export function buildMixedSheetPlan(
  selectedPages: number[],
  defaultSide: PrintSides,
  pageSideMap?: Record<number, PrintSides> | Record<string, PrintSides>
): MixedSheetPlan {
  const sheets: MixedSheetPlanEntry[] = [];
  let singleSidedPages = 0;
  let doubleSidedPages = 0;
  let blankBackingSides = 0;

  let i = 0;
  while (i < selectedPages.length) {
    const pageNum = selectedPages[i];
    const side = getEffectivePageSide(pageNum, defaultSide, pageSideMap);

    if (side === 'single') {
      sheets.push({
        sheetNumber: sheets.length + 1,
        frontPage: pageNum,
        backPage: null,
        mode: 'single',
        frontIsBlank: false,
        backIsBlank: true,
      });
      singleSidedPages += 1;
      blankBackingSides += 1;
      i += 1;
    } else {
      // Consecutive duplex run: pair strictly within this contiguous duplex run!
      const nextPage = i + 1 < selectedPages.length ? selectedPages[i + 1] : null;
      const nextIsDuplex =
        nextPage !== null &&
        getEffectivePageSide(nextPage, defaultSide, pageSideMap) === 'duplex';

      if (nextIsDuplex && nextPage !== null) {
        sheets.push({
          sheetNumber: sheets.length + 1,
          frontPage: pageNum,
          backPage: nextPage,
          mode: 'duplex',
          frontIsBlank: false,
          backIsBlank: false,
        });
        doubleSidedPages += 2;
        i += 2;
      } else {
        sheets.push({
          sheetNumber: sheets.length + 1,
          frontPage: pageNum,
          backPage: null,
          mode: 'duplex',
          frontIsBlank: false,
          backIsBlank: true,
        });
        doubleSidedPages += 1;
        blankBackingSides += 1;
        i += 1;
      }
    }
  }

  const hasSingle = singleSidedPages > 0;
  const hasDuplex = doubleSidedPages > 0;

  return {
    sheets,
    totalDocumentPages: selectedPages.length,
    singleSidedPages,
    doubleSidedPages,
    blankBackingSides,
    physicalSheetsPerCopy: sheets.length,
    hasSingle,
    hasDuplex,
    isMixed: hasSingle && hasDuplex,
    hasAnyBackPage: sheets.some((s) => s.backPage !== null),
  };
}

export function needsImposedAutoDuplexPdf(
  selectedPages: number[],
  defaultSide: PrintSides,
  pageSideMap?: Record<number, PrintSides> | Record<string, PrintSides>
): boolean {
  const plan = buildMixedSheetPlan(selectedPages, defaultSide, pageSideMap);
  return plan.hasDuplex && (plan.isMixed || plan.blankBackingSides > 0);
}

/**
 * Builds a lossless vector even-paged PDF where consecutive page pairs (2k-1, 2k)
 * map strictly 1-to-1 to (Sheet k Front, Sheet k Back). Blank backing pages match
 * the physical dimensions of their corresponding front page so duplex printers
 * keep every sheet boundary 100% accurate — even when copies > 1 with Collate=true.
 */
export async function buildAutoDuplexImposedPdf(
  sourcePdfPath: string,
  plan: MixedSheetPlan
): Promise<{ tempDir: string; pdfPath: string; totalOutputPages: number }> {
  const srcBytes = await fs.promises.readFile(sourcePdfPath);
  const srcDoc = await PDFDocument.load(srcBytes, { updateMetadata: false });
  const outDoc = await PDFDocument.create();
  outDoc.setCreator('ePoint Smart Print Portal');
  outDoc.setTitle('Mixed Duplex Imposition');

  const indicesToCopy = new Set<number>();
  for (const s of plan.sheets) {
    if (s.frontPage !== null) indicesToCopy.add(s.frontPage - 1);
    if (s.backPage !== null) indicesToCopy.add(s.backPage - 1);
  }
  const uniqueIndices = Array.from(indicesToCopy).sort((a, b) => a - b);
  const copied = await outDoc.copyPages(srcDoc, uniqueIndices);
  const pageMap = new Map<number, (typeof copied)[number]>();
  for (let idx = 0; idx < uniqueIndices.length; idx++) {
    pageMap.set(uniqueIndices[idx] + 1, copied[idx]);
  }

  for (const sheet of plan.sheets) {
    const front = sheet.frontPage !== null ? pageMap.get(sheet.frontPage) : undefined;
    const back = sheet.backPage !== null ? pageMap.get(sheet.backPage) : undefined;

    const frontSize = front ? front.getSize() : { width: 595.28, height: 841.89 };

    if (front) {
      outDoc.addPage(front);
    } else {
      outDoc.addPage([frontSize.width, frontSize.height]);
    }

    if (back) {
      outDoc.addPage(back);
    } else {
      // Explicit blank backing page matching Sheet k Front size
      outDoc.addPage([frontSize.width, frontSize.height]);
    }
  }

  const outBytes = await outDoc.save({ useObjectStreams: false });
  const tempDir = createTempJobDir();
  const pdfPath = path.join(tempDir, 'imposed-auto-duplex.pdf');
  writePrivateTempFile(pdfPath, outBytes);
  return { tempDir, pdfPath, totalOutputPages: outDoc.getPageCount() };
}

export interface ManualDuplexPassOptions {
  sourcePdfPath: string;
  plan: MixedSheetPlan;
  pass: 'front' | 'back';
  copies: number;
  duplexBinding: DuplexBinding;
  reverseOrderForPass2: boolean;
  rotateBack180ForShortEdge: boolean;
  orientation?: OrientationMode;
}

/**
 * Builds Pass 1 (all front sides) or Pass 2 (all back sides, aligned with blanks
 * for single-sided sheets!) as a SINGLE-SIDED vector PDF for printers without
 * automatic duplex hardware.
 *
 * Copies > 1 handling: repeats the full sheet sequence `copies` times inside the
 * imposed stack so the user only flips the paper stack ONCE:
 * - Face-down tray (default, reverseOrderForPass2=true):
 *     Pass 1: [S1F..SNF] × copies
 *     Flip entire stack → Pass 2: [SNB..S1B] × copies
 * - Face-up tray (reverseOrderForPass2=false):
 *     Pass 1: [S1F..SNF] × copies
 *     Flip entire stack → Pass 2: [S1B..SNB] × copies
 */
export async function buildManualDuplexPassPdf(
  opts: ManualDuplexPassOptions
): Promise<{ tempDir: string; pdfPath: string; totalOutputPages: number }> {
  const srcBytes = await fs.promises.readFile(opts.sourcePdfPath);
  const srcDoc = await PDFDocument.load(srcBytes, { updateMetadata: false });
  const outDoc = await PDFDocument.create();
  outDoc.setCreator('ePoint Smart Print Portal');
  outDoc.setTitle(`Manual Duplex Pass - ${opts.pass.toUpperCase()}`);

  const safeCopies = Math.max(1, Math.min(999, Math.round(opts.copies || 1)));
  const orderedSheets =
    opts.pass === 'back' && opts.reverseOrderForPass2
      ? [...opts.plan.sheets].reverse()
      : [...opts.plan.sheets];

  const defaultSize = srcDoc.getPage(0).getSize();
  const rotate180 =
    opts.pass === 'back' &&
    opts.duplexBinding === 'short_edge' &&
    opts.rotateBack180ForShortEdge;

  for (let c = 0; c < safeCopies; c++) {
    for (const sheet of orderedSheets) {
      const targetPageNum = opts.pass === 'front' ? sheet.frontPage : sheet.backPage;
      if (targetPageNum !== null) {
        const [copiedPage] = await outDoc.copyPages(srcDoc, [targetPageNum - 1]);
        if (rotate180) {
          const curAngle = copiedPage.getRotation().angle;
          copiedPage.setRotation(degrees((curAngle + 180) % 360));
        }
        outDoc.addPage(copiedPage);
      } else {
        // Blank alignment page so single-sided sheets stay 100% aligned with the flipped stack!
        const refPageNum = sheet.frontPage;
        let sz = defaultSize;
        if (refPageNum !== null) {
          try {
            sz = srcDoc.getPage(refPageNum - 1).getSize();
          } catch {
            sz = defaultSize;
          }
        }
        outDoc.addPage([sz.width, sz.height]);
      }
    }
  }

  const outBytes = await outDoc.save({ useObjectStreams: false });
  const tempDir = createTempJobDir();
  const fileName = `manual-duplex-${opts.pass}.pdf`;
  const pdfPath = path.join(tempDir, fileName);
  writePrivateTempFile(pdfPath, outBytes);
  return { tempDir, pdfPath, totalOutputPages: outDoc.getPageCount() };
}
