import type {
  PanItemType,
  PassportEditParams,
  PassportPaperSize,
  PassportPhotoEntryInput,
  PassportSizeKey,
} from '../types';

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
  type: PanItemType;
  label: string;
  shortLabel: string;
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
  photoOrder: number;
  copyIndex: number;
  quantity: number;
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
  rotated: boolean;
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
    preferRotateOnA4: true,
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

export const PAN_SIZE_SPECS: Record<PanItemType, PanSizeSpec> = {
  photo: {
    type: 'photo',
    label: 'PAN Photo (2.5 × 3.5 cm)',
    shortLabel: '2.5×3.5 cm',
    widthMm: 25,
    heightMm: 35,
    maxBytes: 18000,
    maxLabel: '≤ 18 KB',
  },
  signature: {
    type: 'signature',
    label: 'PAN Signature (4.5 × 2 cm)',
    shortLabel: '4.5×2 cm',
    widthMm: 45,
    heightMm: 20,
    maxBytes: 9000,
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

export function createDefaultEditParams(): PassportEditParams {
  return {
    cropX: 0,
    cropY: 0,
    cropW: 1,
    cropH: 1,
    hasCustomCrop: false,
    rotation: 0,
    flipH: false,
    flipV: false,
    zoom: 1,
    brightness: 0,
    contrast: 0,
    bgColor: 'none',
  };
}

export function hasAnyEdit(edit: PassportEditParams): boolean {
  return (
    edit.hasCustomCrop ||
    edit.rotation !== 0 ||
    edit.flipH ||
    edit.flipV ||
    edit.zoom !== 1 ||
    edit.brightness !== 0 ||
    edit.contrast !== 0 ||
    edit.bgColor !== 'none'
  );
}

export function resolveQuantityForSize(qty: number, sizeKey: PassportSizeKey): number {
  const options = PASSPORT_SIZE_SPECS[sizeKey].quantities;
  if (options.includes(qty)) return qty;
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
    rotated = true;
    chosen = rotatedFit;
  } else if (paperSize === 'A4' && !sizeSpec.preferRotateOnA4 && portraitFit.perPage > 0) {
    rotated = false;
    chosen = portraitFit;
  } else if (rotatedFit.perPage > portraitFit.perPage) {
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
