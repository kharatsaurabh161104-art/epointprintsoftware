import type { PrintSides } from '../types';

export interface MixedSheetPlanEntry {
  sheetNumber: number;
  frontPage: number | null;
  backPage: number | null;
  mode: PrintSides;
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

export interface MixedRangeRule {
  id: string;
  spec: string; // e.g. "1-2", "7", "3-6"
  start: number;
  end: number;
  side: PrintSides;
}

export function getEffectivePageSide(
  pageNumber: number,
  defaultSide: PrintSides,
  pageSideMap?: Record<number, PrintSides>
): PrintSides {
  if (!pageSideMap) return defaultSide;
  const val = pageSideMap[pageNumber];
  return val === 'single' || val === 'duplex' ? val : defaultSide;
}

export function hasActivePageOverrides(
  selectedPages: number[],
  defaultSide: PrintSides,
  pageSideMap?: Record<number, PrintSides>
): boolean {
  if (!pageSideMap) return false;
  for (const p of selectedPages) {
    const val = pageSideMap[p];
    if (val === 'single' || val === 'duplex') {
      if (val !== defaultSide) return true;
    }
  }
  return false;
}

/**
 * Pure mirror of electron/services/mixedDuplexLayout.ts so preview,
 * card counters, batch summary counters, and actual imposed PDF match 100%.
 */
export function buildMixedSheetPlan(
  selectedPages: number[],
  defaultSide: PrintSides,
  pageSideMap?: Record<number, PrintSides>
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

  return {
    sheets,
    totalDocumentPages: selectedPages.length,
    singleSidedPages,
    doubleSidedPages,
    blankBackingSides,
    physicalSheetsPerCopy: sheets.length,
    hasSingle: singleSidedPages > 0,
    hasDuplex: doubleSidedPages > 0,
    isMixed: singleSidedPages > 0 && doubleSidedPages > 0,
    hasAnyBackPage: sheets.some((s) => s.backPage !== null),
  };
}

export function parseSingleRangeSpec(
  rawSpec: string,
  totalPages: number
): { ok: true; start: number; end: number; normalized: string } | { ok: false; error: string } {
  const s = (rawSpec || '').trim();
  if (!s) return { ok: false, error: 'Enter a page number or range (e.g., 1-2 or 7).' };
  if (/^\d+$/.test(s)) {
    const p = Number.parseInt(s, 10);
    if (p < 1 || p > totalPages) return { ok: false, error: `Page ${p} is out of range (1–${totalPages}).` };
    return { ok: true, start: p, end: p, normalized: String(p) };
  }
  const m = s.match(/^(\d+)\s*-\s*(\d+)$/);
  if (!m) return { ok: false, error: `Invalid range "${s}". Use format like 3-6 or 7.` };
  const start = Number.parseInt(m[1], 10);
  const end = Number.parseInt(m[2], 10);
  if (start < 1 || end > totalPages || start > end) {
    return { ok: false, error: `Range "${s}" is invalid for a ${totalPages}-page document.` };
  }
  return { ok: true, start, end, normalized: start === end ? String(start) : `${start}-${end}` };
}

export function findOverlappingPages(
  start: number,
  end: number,
  existingMap: Record<number, PrintSides>
): number[] {
  const overlaps: number[] = [];
  for (let p = start; p <= end; p++) {
    if (existingMap[p] === 'single' || existingMap[p] === 'duplex') {
      overlaps.push(p);
    }
  }
  return overlaps;
}

/**
 * Compresses an explicit pageSideMap into human-readable range summary chips
 * (e.g. "1-2: Single · 3-6: Duplex · 7: Single · 8-10: Duplex").
 */
export function summarizeSideRanges(
  selectedPages: number[],
  defaultSide: PrintSides,
  pageSideMap?: Record<number, PrintSides>
): Array<{ label: string; start: number; end: number; side: PrintSides }> {
  if (selectedPages.length === 0) return [];
  const out: Array<{ label: string; start: number; end: number; side: PrintSides }> = [];
  let start = selectedPages[0];
  let end = selectedPages[0];
  let side = getEffectivePageSide(start, defaultSide, pageSideMap);

  for (let i = 1; i < selectedPages.length; i++) {
    const p = selectedPages[i];
    const pSide = getEffectivePageSide(p, defaultSide, pageSideMap);
    if (pSide === side && p === end + 1) {
      end = p;
    } else {
      out.push({
        label: start === end ? `${start}` : `${start}-${end}`,
        start,
        end,
        side,
      });
      start = p;
      end = p;
      side = pSide;
    }
  }
  out.push({
    label: start === end ? `${start}` : `${start}-${end}`,
    start,
    end,
    side,
  });
  return out;
}

export function serializePageSideMapForIpc(
  pageSideMap?: Record<number, PrintSides>
): Record<string, PrintSides> | undefined {
  if (!pageSideMap) return undefined;
  const entries = Object.entries(pageSideMap).filter(
    ([k, v]) => /^\d+$/.test(k) && (v === 'single' || v === 'duplex')
  );
  if (entries.length === 0) return undefined;
  const out: Record<string, PrintSides> = {};
  for (const [k, v] of entries) out[k] = v;
  return out;
}
