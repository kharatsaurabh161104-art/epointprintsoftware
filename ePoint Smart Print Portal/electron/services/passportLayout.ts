import type { PassportPaperSize, PassportPhotoEntryInput, PassportSizeKey } from '../types';

export interface PassportSizeSpec {
  key: PassportSizeKey;
  label: string;
  shortLabel: string;
  widthMm: number;
  heightMm: number;
  quantities: number[];
  preferRotateOnA4: boolean;
}

export interface PanSizeSpec {
  type: 'photo' | 'signature';
  label: string;
  widthMm: number;
  heightMm: number;
  maxBytes: number;
  maxLabel: string;
}

export interface PaperSpec {
  id: PassportPaperSize;
  label: string;
  widthMm: number;
  heightMm: number;
  defaultMarginMm: number;
  defaultGapMm: number;
}

export interface PassportLayoutSlot {
  photoId: string;
  filePath: string;
  fileName: string;
  photoOrder: number; // 1-based upload order
  copyIndex: number; // 1-based copy index for this photo
  quantity: number;
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
  rotated: boolean; // true when placed 90° clockwise (e.g. 35x45 -> 45x35)
}

export interface PassportLayoutPage {
  pageNumber: number;
  slots: PassportLayoutSlot[];
}

export interface PassportLayoutPlan {
  sizeKey: PassportSizeKey;
  sizeSpec: PassportSizeSpec;
  paperSize: PassportPaperSize;
  paperSpec: PaperSpec;
  paperWidthMm: number;
  paperHeightMm: number;
  marginMm: number;
  gapMm: number;
  cellWidthMm: number;
  cellHeightMm: number;
  rotated: boolean;
  cols: number;
  rows: number;
  perPage: number;
  gridWidthMm: number;
  startXMm: number;
  startYMm: number;
  totalPhotos: number;
  pageCount: number;
  pages: PassportLayoutPage[];
}

export const PASSPORT_SIZE_SPECS: Record<PassportSizeKey, PassportSizeSpec> = {
  '30x37': {
    key: '30x37',
    label: '3 × 3.7 cm',
    shortLabel: '3×3.7 cm',
    widthMm: 30,
    heightMm: 37,
    quantities: [1, 2, 3, 6, 12, 18, 42],
    preferRotateOnA4: false,
  },
  '35x45': {
    key: '35x45',
    label: '3.5 × 4.5 cm',
    shortLabel: '3.5×4.5 cm',
    widthMm: 35,
    heightMm: 45,
    quantities: [1, 2, 4, 8, 12, 16, 28],
    preferRotateOnA4: true, // matches original HTML 4×7 = 28 photos on A4
  },
  '51x51': {
    key: '51x51',
    label: '2 × 2 inches',
    shortLabel: '2×2 in',
    widthMm: 50.8,
    heightMm: 50.8,
    quantities: [1, 2, 6, 15],
    preferRotateOnA4: false,
  },
};

export const PAN_SIZE_SPECS: Record<'photo' | 'signature', PanSizeSpec> = {
  photo: {
    type: 'photo',
    label: 'PAN Photo (2.5 × 3.5 cm)',
    widthMm: 25,
    heightMm: 35,
    maxBytes: 18000, // strictly <= 18 KB (decimal & binary safe)
    maxLabel: '≤ 18 KB',
  },
  signature: {
    type: 'signature',
    label: 'PAN Signature (4.5 × 2 cm)',
    widthMm: 45,
    heightMm: 20,
    maxBytes: 9000, // strictly <= 9 KB (decimal & binary safe)
    maxLabel: '≤ 9 KB',
  },
};

export const PASSPORT_PAPER_SPECS: Record<PassportPaperSize, PaperSpec> = {
  A4: {
    id: 'A4',
    label: 'A4 (210 × 297 mm)',
    widthMm: 210,
    heightMm: 297,
    defaultMarginMm: 5,
    defaultGapMm: 4,
  },
  '4R': {
    id: '4R',
    label: '4R (4 × 6 in · 101.6 × 152.4 mm)',
    widthMm: 101.6,
    heightMm: 152.4,
    defaultMarginMm: 3,
    defaultGapMm: 2,
  },
};

export function resolveQuantityForSize(qty: number, sizeKey: PassportSizeKey): number {
  const options = PASSPORT_SIZE_SPECS[sizeKey].quantities;
  if (options.includes(qty)) return qty;
  // Pick closest lower valid option so switching sizes never unexpectedly multiplies cost/paper
  const lower = options.filter((o) => o <= qty);
  if (lower.length > 0) return lower[lower.length - 1];
  return options[0];
}

function fitGrid(
  printableW: number,
  printableH: number,
  cellW: number,
  cellH: number,
  gapMm: number
): { cols: number; rows: number; perPage: number } {
  if (cellW <= 0 || cellH <= 0 || printableW < cellW - 1e-6 || printableH < cellH - 1e-6) {
    return { cols: 0, rows: 0, perPage: 0 };
  }
  const cols = Math.floor((printableW + gapMm + 1e-6) / (cellW + gapMm));
  const rows = Math.floor((printableH + gapMm + 1e-6) / (cellH + gapMm));
  return { cols, rows, perPage: cols * rows };
}

/**
 * Pure deterministic layout engine shared by backend PDF/JPG/Direct-Print generation
 * and verified to match the renderer Print Preview pixel-for-pixel.
 */
export function buildPassportLayout(
  sizeKey: PassportSizeKey,
  paperSize: PassportPaperSize,
  photos: PassportPhotoEntryInput[],
  marginMmOverride?: number,
  gapMmOverride?: number
): PassportLayoutPlan {
  const sizeSpec = PASSPORT_SIZE_SPECS[sizeKey];
  const paperSpec = PASSPORT_PAPER_SPECS[paperSize];

  const marginMm =
    marginMmOverride !== undefined && Number.isFinite(marginMmOverride)
      ? Math.max(0, Math.min(25, marginMmOverride))
      : paperSpec.defaultMarginMm;
  const gapMm =
    gapMmOverride !== undefined && Number.isFinite(gapMmOverride)
      ? Math.max(0, Math.min(20, gapMmOverride))
      : paperSpec.defaultGapMm;

  const printableW = Math.max(10, paperSpec.widthMm - marginMm * 2);
  const printableH = Math.max(10, paperSpec.heightMm - marginMm * 2);

  const portraitFit = fitGrid(printableW, printableH, sizeSpec.widthMm, sizeSpec.heightMm, gapMm);
  const rotatedFit = fitGrid(printableW, printableH, sizeSpec.heightMm, sizeSpec.widthMm, gapMm);

  let rotated = false;
  let chosen = portraitFit;

  if (sizeSpec.widthMm === sizeSpec.heightMm) {
    rotated = false;
    chosen = portraitFit;
  } else if (paperSize === 'A4' && sizeSpec.preferRotateOnA4 && rotatedFit.perPage > 0) {
    // Preserve original HTML A4 3.5×4.5 landscape packing (4 × 7 = 28 photos/page)
    rotated = true;
    chosen = rotatedFit;
  } else if (paperSize === 'A4' && !sizeSpec.preferRotateOnA4 && portraitFit.perPage > 0) {
    // Preserve original HTML A4 3×3.7 portrait packing (6 × 7 = 42 photos/page)
    rotated = false;
    chosen = portraitFit;
  } else if (rotatedFit.perPage > portraitFit.perPage) {
    // Maximize usable space on 4R (e.g. 3.5×4.5 -> 2×4 = 8 photos/4R sheet)
    rotated = true;
    chosen = rotatedFit;
  }

  if (chosen.perPage <= 0) {
    throw new Error(
      `Photo size ${sizeSpec.label} does not fit inside ${paperSpec.label} with ${marginMm} mm margin.`
    );
  }

  const cellWidthMm = rotated ? sizeSpec.heightMm : sizeSpec.widthMm;
  const cellHeightMm = rotated ? sizeSpec.widthMm : sizeSpec.heightMm;
  const gridWidthMm = chosen.cols * cellWidthMm + (chosen.cols - 1) * gapMm;
  // Center horizontally for balanced left/right cutting margins; anchor top at marginMm so partial sheets stay reusable
  const startXMm = Math.max(marginMm, (paperSpec.widthMm - gridWidthMm) / 2);
  const startYMm = marginMm;

  const pages: PassportLayoutPage[] = [];
  let currentPageSlots: PassportLayoutSlot[] = [];
  let col = 0;
  let row = 0;
  let totalPhotos = 0;

  const flushPage = () => {
    if (currentPageSlots.length > 0) {
      pages.push({ pageNumber: pages.length + 1, slots: currentPageSlots });
      currentPageSlots = [];
    }
  };

  photos.forEach((photo, orderIdx) => {
    const qty = Math.max(0, Math.floor(photo.quantity));
    if (qty <= 0) return;

    for (let copy = 1; copy <= qty; copy++) {
      const xMm = startXMm + col * (cellWidthMm + gapMm);
      const yMm = startYMm + row * (cellHeightMm + gapMm);

      currentPageSlots.push({
        photoId: photo.id,
        filePath: photo.filePath,
        fileName: photo.fileName,
        photoOrder: orderIdx + 1,
        copyIndex: copy,
        quantity: qty,
        xMm,
        yMm,
        widthMm: cellWidthMm,
        heightMm: cellHeightMm,
        rotated,
      });

      totalPhotos++;
      col++;
      if (col >= chosen.cols) {
        col = 0;
        row++;
        if (row >= chosen.rows) {
          flushPage();
          row = 0;
        }
      }
    }
  });

  flushPage();

  return {
    sizeKey,
    sizeSpec,
    paperSize,
    paperSpec,
    paperWidthMm: paperSpec.widthMm,
    paperHeightMm: paperSpec.heightMm,
    marginMm,
    gapMm,
    cellWidthMm,
    cellHeightMm,
    rotated,
    cols: chosen.cols,
    rows: chosen.rows,
    perPage: chosen.perPage,
    gridWidthMm,
    startXMm,
    startYMm,
    totalPhotos,
    pageCount: pages.length,
    pages,
  };
}
