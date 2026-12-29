import {
  AadhaarCardPairInput,
  AadhaarPrintJobRequest,
  AadhaarSheetRequest,
  AppSettings,
  AyushmanCardPairInput,
  AyushmanCardSizeMode,
  AyushmanPrintJobRequest,
  AyushmanSheetRequest,
  CardFitMode,
  CardPaperSize,
  DuplexBinding,
  EnhanceMode,
  FitMode,
  HistoryFilter,
  ImagePrintJobRequest,
  JobStatus,
  NormalizedRect,
  OrientationMode,
  PanCardPairInput,
  PanCardSizeMode,
  PanItemType,
  PanPrintJobRequest,
  PanSheetRequest,
  PassportBgColor,
  PassportEditParams,
  PassportPanExportRequest,
  PassportPaperSize,
  PassportPhotoEntryInput,
  PassportPrintJobRequest,
  PassportSheetRequest,
  PassportSingleExportRequest,
  PassportSizeKey,
  PdfPrintJobRequest,
  PrintQualityMode,
  VoterCardPairInput,
  VoterCardSizeMode,
  VoterPrintJobRequest,
  VoterSheetRequest,
  PrintSides,
} from '../types';

const VALID_PRINT_QUALITIES: PrintQualityMode[] = ['maximum', 'high', 'standard'];
const VALID_SIDES: PrintSides[] = ['single', 'duplex'];
const VALID_BINDINGS: DuplexBinding[] = ['long_edge', 'short_edge'];
const VALID_ORIENTATIONS: OrientationMode[] = ['auto', 'portrait', 'landscape'];
const VALID_FITS: FitMode[] = ['contain', 'cover', 'actual'];
const VALID_ENHANCE_MODES: EnhanceMode[] = ['original', 'auto_enhance', 'magic_color', 'grayscale', 'bw', 'black_to_white'];
const VALID_STATUSES: Array<JobStatus | 'all'> = [
  'all',
  'waiting',
  'processing',
  'submitted',
  'completed',
  'failed',
  'cancelled',
];

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function assertStringArray(v: unknown, fieldName: string, maxLen = 500): string[] {
  if (!Array.isArray(v) || v.length === 0) {
    throw new Error(`${fieldName} must be a non-empty array of file paths.`);
  }
  if (v.length > maxLen) {
    throw new Error(`${fieldName} exceeds maximum allowed count (${maxLen}).`);
  }
  return v.map((item, idx) => {
    if (typeof item !== 'string' || item.trim().length === 0) {
      throw new Error(`${fieldName}[${idx}] must be a valid non-empty string.`);
    }
    return item.trim();
  });
}

export function assertNonEmptyString(v: unknown, fieldName: string, maxLen = 500): string {
  if (typeof v !== 'string' || v.trim().length === 0) {
    throw new Error(`${fieldName} must be a non-empty string.`);
  }
  return v.trim().slice(0, maxLen);
}

export function validatePdfJobRequest(raw: unknown): PdfPrintJobRequest {
  if (!isRecord(raw)) throw new Error('Invalid PDF print job payload.');
  const copies = Number(raw.copies);
  if (!Number.isInteger(copies) || copies < 1 || copies > 999) {
    throw new Error('Copies must be an integer between 1 and 999.');
  }
  const pageCount = Number(raw.pageCount);
  if (!Number.isInteger(pageCount) || pageCount < 1 || pageCount > 50000) {
    throw new Error('Invalid PDF page count.');
  }
  const printSides = raw.printSides as PrintSides;
  if (!VALID_SIDES.includes(printSides)) {
    throw new Error('Invalid printSides setting.');
  }
  const duplexBinding = (raw.duplexBinding ?? 'long_edge') as DuplexBinding;
  if (!VALID_BINDINGS.includes(duplexBinding)) {
    throw new Error('Invalid duplexBinding setting.');
  }
  const orientation = (raw.orientation ?? 'auto') as OrientationMode;
  if (!VALID_ORIENTATIONS.includes(orientation)) {
    throw new Error('Invalid orientation setting.');
  }
  const fitMode = (raw.fitMode ?? 'contain') as FitMode;
  if (!VALID_FITS.includes(fitMode)) {
    throw new Error('Invalid fitMode setting.');
  }

  return {
    filePath: assertNonEmptyString(raw.filePath, 'filePath', 2000),
    fileName: assertNonEmptyString(raw.fileName, 'fileName', 500),
    fileSize: Math.max(0, Number(raw.fileSize) || 0),
    pageCount,
    printerName: assertNonEmptyString(raw.printerName, 'printerName', 300),
    copies,
    printSides,
    duplexBinding,
    pageRange: typeof raw.pageRange === 'string' ? raw.pageRange.trim().slice(0, 500) : 'all',
    paperSize: typeof raw.paperSize === 'string' ? raw.paperSize.trim().slice(0, 120) : undefined,
    orientation,
    fitMode,
    allowFallbackToSimplex: Boolean(raw.allowFallbackToSimplex),
    allowOfflineQueue: raw.allowOfflineQueue === undefined ? undefined : Boolean(raw.allowOfflineQueue),
    forceDuplicate: Boolean(raw.forceDuplicate),
    outputFilePath: typeof raw.outputFilePath === 'string' && raw.outputFilePath.trim()
      ? raw.outputFilePath.trim().slice(0, 2000)
      : undefined,
    pageSideMap: validateOptionalPageSideMap(raw.pageSideMap, pageCount),
    manualDuplexPass:
      raw.manualDuplexPass === 'front' || raw.manualDuplexPass === 'back'
        ? raw.manualDuplexPass
        : undefined,
    reverseOrderForPass2:
      raw.reverseOrderForPass2 === undefined ? undefined : Boolean(raw.reverseOrderForPass2),
    rotateBack180ForShortEdge:
      raw.rotateBack180ForShortEdge === undefined ? undefined : Boolean(raw.rotateBack180ForShortEdge),
  };
}

function validateOptionalPageSideMap(
  raw: unknown,
  pageCount: number
): Record<string, PrintSides> | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!isRecord(raw)) throw new Error('pageSideMap must be an object.');
  const out: Record<string, PrintSides> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!/^\d+$/.test(k)) {
      throw new Error(`Invalid page key "${k}" in pageSideMap.`);
    }
    const p = Number.parseInt(k, 10);
    if (p < 1 || p > pageCount) {
      throw new Error(`Page ${p} in pageSideMap is out of range (1–${pageCount}).`);
    }
    if (v !== 'single' && v !== 'duplex') {
      throw new Error(`Invalid print side "${String(v)}" for page ${p}.`);
    }
    out[String(p)] = v;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function validatePdfBatchRequest(raw: unknown): PdfPrintJobRequest[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error('Batch print request must include at least one PDF.');
  }
  if (raw.length > 200) {
    throw new Error('Batch print limit is 200 PDFs per submission.');
  }
  return raw.map((item) => validatePdfJobRequest(item));
}

export function validateEnhanceMode(raw: unknown): EnhanceMode {
  if (typeof raw !== 'string' || !VALID_ENHANCE_MODES.includes(raw as EnhanceMode)) {
    throw new Error('Invalid enhancement mode. Expected original, auto_enhance, magic_color, grayscale, bw, or black_to_white.');
  }
  return raw as EnhanceMode;
}

export function validateOptionalThreshold(raw: unknown): number | undefined {
  if (raw === undefined || raw === null) return undefined;
  const num = Number(raw);
  if (!Number.isFinite(num)) return undefined;
  return Math.max(5, Math.min(230, Math.round(num)));
}

export function validateOptionalCropRect(raw: unknown): NormalizedRect | null {
  if (raw === null || raw === undefined) return null;
  if (!isRecord(raw)) throw new Error('cropRect must be an object or null.');
  const x = Number(raw.x);
  const y = Number(raw.y);
  const w = Number(raw.w);
  const h = Number(raw.h);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) {
    throw new Error('cropRect coordinates must be finite numbers.');
  }
  const cx = Math.max(0, Math.min(0.99, x));
  const cy = Math.max(0, Math.min(0.99, y));
  const cw = Math.max(0.01, Math.min(1 - cx, w));
  const ch = Math.max(0.01, Math.min(1 - cy, h));
  return { x: cx, y: cy, w: cw, h: ch };
}

export function validateImageJobRequest(raw: unknown): ImagePrintJobRequest {
  if (!isRecord(raw)) throw new Error('Invalid image print job payload.');
  const imagePaths = assertStringArray(raw.imagePaths, 'imagePaths', 500);
  const imageNames = assertStringArray(raw.imageNames, 'imageNames', 500);
  if (imagePaths.length !== imageNames.length) {
    throw new Error('imagePaths and imageNames length mismatch.');
  }
  const printSides = raw.printSides as PrintSides;
  if (!VALID_SIDES.includes(printSides)) {
    throw new Error('Invalid printSides setting.');
  }
  const duplexBinding = (raw.duplexBinding ?? 'long_edge') as DuplexBinding;
  if (!VALID_BINDINGS.includes(duplexBinding)) {
    throw new Error('Invalid duplexBinding setting.');
  }
  const orientation = (raw.orientation ?? 'auto') as OrientationMode;
  if (!VALID_ORIENTATIONS.includes(orientation)) {
    throw new Error('Invalid orientation setting.');
  }
  const fitMode = (raw.fitMode ?? 'contain') as FitMode;
  if (!VALID_FITS.includes(fitMode)) {
    throw new Error('Invalid fitMode setting.');
  }
  const copies = raw.copies === undefined ? 1 : Number(raw.copies);
  if (!Number.isInteger(copies) || copies < 1 || copies > 999) {
    throw new Error('Copies must be an integer between 1 and 999.');
  }

  let enhanceModes: EnhanceMode[] | undefined;
  if (raw.enhanceModes !== undefined) {
    if (!Array.isArray(raw.enhanceModes) || raw.enhanceModes.length !== imagePaths.length) {
      throw new Error('enhanceModes must be an array matching imagePaths length.');
    }
    enhanceModes = raw.enhanceModes.map((v) => validateEnhanceMode(v));
  }

  let blackToWhiteThresholds: number[] | undefined;
  if (raw.blackToWhiteThresholds !== undefined) {
    if (!Array.isArray(raw.blackToWhiteThresholds) || raw.blackToWhiteThresholds.length !== imagePaths.length) {
      throw new Error('blackToWhiteThresholds must be an array matching imagePaths length.');
    }
    blackToWhiteThresholds = raw.blackToWhiteThresholds.map((v) => validateOptionalThreshold(v) ?? 70);
  }

  let cropRects: Array<NormalizedRect | null> | undefined;
  if (raw.cropRects !== undefined) {
    if (!Array.isArray(raw.cropRects) || raw.cropRects.length !== imagePaths.length) {
      throw new Error('cropRects must be an array matching imagePaths length.');
    }
    cropRects = raw.cropRects.map((v) => validateOptionalCropRect(v));
  }

  return {
    imagePaths,
    imageNames,
    jobLabel: typeof raw.jobLabel === 'string' ? raw.jobLabel.trim().slice(0, 200) : undefined,
    printerName: assertNonEmptyString(raw.printerName, 'printerName', 300),
    copies,
    printSides,
    duplexBinding,
    paperSize: assertNonEmptyString(raw.paperSize ?? 'A4', 'paperSize', 120),
    paperWidthMm: raw.paperWidthMm !== undefined ? Number(raw.paperWidthMm) : undefined,
    paperHeightMm: raw.paperHeightMm !== undefined ? Number(raw.paperHeightMm) : undefined,
    orientation,
    fitMode,
    enhanceModes,
    blackToWhiteThresholds,
    cropRects,
    allowFallbackToSimplex: Boolean(raw.allowFallbackToSimplex),
    allowOfflineQueue: raw.allowOfflineQueue === undefined ? undefined : Boolean(raw.allowOfflineQueue),
    forceDuplicate: Boolean(raw.forceDuplicate),
    outputFilePath: typeof raw.outputFilePath === 'string' && raw.outputFilePath.trim()
      ? raw.outputFilePath.trim().slice(0, 2000)
      : undefined,
  };
}

export function validateHistoryFilter(raw: unknown): HistoryFilter {
  if (!isRecord(raw)) return {};
  const filter: HistoryFilter = {};
  if (typeof raw.search === 'string') filter.search = raw.search.slice(0, 200);
  if (typeof raw.status === 'string' && VALID_STATUSES.includes(raw.status as JobStatus | 'all')) {
    filter.status = raw.status as JobStatus | 'all';
  }
  if (typeof raw.dateFrom === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.dateFrom)) {
    filter.dateFrom = raw.dateFrom;
  }
  if (typeof raw.dateTo === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.dateTo)) {
    filter.dateTo = raw.dateTo;
  }
  if (raw.limit !== undefined) {
    const n = Number(raw.limit);
    if (Number.isFinite(n)) filter.limit = Math.max(1, Math.min(2000, Math.round(n)));
  }
  return filter;
}

export function validateSettingsPartial(raw: unknown): Partial<AppSettings> {
  if (!isRecord(raw)) throw new Error('Invalid settings payload.');
  const out: Partial<AppSettings> = {};
  if (typeof raw.defaultPdfPrinter === 'string') out.defaultPdfPrinter = raw.defaultPdfPrinter.slice(0, 300);
  if (typeof raw.defaultImagePrinter === 'string') out.defaultImagePrinter = raw.defaultImagePrinter.slice(0, 300);
  if (typeof raw.defaultImagePaperSize === 'string') out.defaultImagePaperSize = raw.defaultImagePaperSize.slice(0, 120);
  if (raw.printQuality !== undefined) {
    if (typeof raw.printQuality !== 'string' || !VALID_PRINT_QUALITIES.includes(raw.printQuality as PrintQualityMode)) {
      throw new Error('printQuality must be maximum, high, or standard.');
    }
    out.printQuality = raw.printQuality as PrintQualityMode;
  }
  if (raw.pdfRenderDpi !== undefined) {
    const dpi = Number(raw.pdfRenderDpi);
    if (!Number.isInteger(dpi) || dpi < 72 || dpi > 4800) {
      throw new Error('pdfRenderDpi must be an integer between 72 and 4800.');
    }
    out.pdfRenderDpi = dpi;
  }
  if (typeof raw.duplicateGuardEnabled === 'boolean') out.duplicateGuardEnabled = raw.duplicateGuardEnabled;
  if (raw.duplicateGuardWindowSec !== undefined) {
    const sec = Number(raw.duplicateGuardWindowSec);
    if (!Number.isInteger(sec) || sec < 5 || sec > 3600) {
      throw new Error('duplicateGuardWindowSec must be between 5 and 3600 seconds.');
    }
    out.duplicateGuardWindowSec = sec;
  }
  if (typeof raw.confirmBeforeClearQueue === 'boolean') out.confirmBeforeClearQueue = raw.confirmBeforeClearQueue;
  if (typeof raw.autoCleanTempFiles === 'boolean') out.autoCleanTempFiles = raw.autoCleanTempFiles;
  if (typeof raw.allowOfflineSpooling === 'boolean') out.allowOfflineSpooling = raw.allowOfflineSpooling;
  return out;
}

const VALID_PASSPORT_SIZES: PassportSizeKey[] = ['30x37', '35x45', '51x51'];
const VALID_PAN_TYPES: PanItemType[] = ['photo', 'signature'];
const VALID_PASSPORT_PAPERS: PassportPaperSize[] = ['A4', '4R'];
const VALID_BG_COLORS: PassportBgColor[] = ['none', 'white', 'blue'];

function parseOptionalQuality(raw: unknown): PrintQualityMode | undefined {
  if (typeof raw === 'string' && VALID_PRINT_QUALITIES.includes(raw as PrintQualityMode)) {
    return raw as PrintQualityMode;
  }
  return undefined;
}

function parseOptionalDpi(raw: unknown): number | undefined {
  if (raw === undefined || raw === null) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return Math.round(Math.max(72, Math.min(4800, n)));
}

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function validatePassportEditParams(raw: unknown): PassportEditParams {
  if (!isRecord(raw)) {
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
  const bg = typeof raw.bgColor === 'string' && VALID_BG_COLORS.includes(raw.bgColor as PassportBgColor)
    ? (raw.bgColor as PassportBgColor)
    : 'none';
  return {
    cropX: clampNum(raw.cropX, 0, 1, 0),
    cropY: clampNum(raw.cropY, 0, 1, 0),
    cropW: clampNum(raw.cropW, 0.01, 1, 1),
    cropH: clampNum(raw.cropH, 0.01, 1, 1),
    hasCustomCrop: Boolean(raw.hasCustomCrop),
    rotation: clampNum(raw.rotation, -3600, 3600, 0),
    flipH: Boolean(raw.flipH),
    flipV: Boolean(raw.flipV),
    zoom: clampNum(raw.zoom, 0.5, 4, 1),
    brightness: clampNum(raw.brightness, -100, 100, 0),
    contrast: clampNum(raw.contrast, -100, 100, 0),
    bgColor: bg,
  };
}

function validatePassportPhotoEntry(raw: unknown, idx: number): PassportPhotoEntryInput {
  if (!isRecord(raw)) {
    throw new Error(`photos[${idx}] must be an object.`);
  }
  const quantity = Number(raw.quantity);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 500) {
    throw new Error(`Photo #${idx + 1} quantity must be an integer between 1 and 500.`);
  }
  return {
    id: assertNonEmptyString(raw.id, `photos[${idx}].id`, 120),
    filePath: assertNonEmptyString(raw.filePath, `photos[${idx}].filePath`, 2000),
    fileName: assertNonEmptyString(raw.fileName, `photos[${idx}].fileName`, 500),
    quantity,
    edit: validatePassportEditParams(raw.edit),
  };
}

export function validatePassportSheetRequest(raw: unknown): PassportSheetRequest {
  if (!isRecord(raw)) throw new Error('Invalid passport sheet request.');
  if (!VALID_PASSPORT_SIZES.includes(raw.sizeKey as PassportSizeKey)) {
    throw new Error('Invalid passport photo size.');
  }
  if (!VALID_PASSPORT_PAPERS.includes(raw.paperSize as PassportPaperSize)) {
    throw new Error('Invalid paper size. Expected A4 or 4R.');
  }
  if (!Array.isArray(raw.photos) || raw.photos.length === 0) {
    throw new Error('Upload at least one photo before generating a sheet.');
  }
  if (raw.photos.length > 100) {
    throw new Error('Maximum 100 distinct photos per sheet request.');
  }
  const photos = raw.photos.map((p, idx) => validatePassportPhotoEntry(p, idx));
  return {
    sizeKey: raw.sizeKey as PassportSizeKey,
    paperSize: raw.paperSize as PassportPaperSize,
    photos,
    marginMm: raw.marginMm !== undefined ? clampNum(raw.marginMm, 0, 25, 5) : undefined,
    gapMm: raw.gapMm !== undefined ? clampNum(raw.gapMm, 0, 20, 4) : undefined,
    printQuality: parseOptionalQuality(raw.printQuality),
    dpi: parseOptionalDpi(raw.dpi),
    drawBorder: raw.drawBorder === undefined ? true : Boolean(raw.drawBorder),
  };
}

export function validatePassportPrintJobRequest(raw: unknown): PassportPrintJobRequest {
  if (!isRecord(raw)) throw new Error('Invalid passport print job request.');
  const base = validatePassportSheetRequest(raw);
  const copies = raw.copies === undefined ? 1 : Number(raw.copies);
  if (!Number.isInteger(copies) || copies < 1 || copies > 99) {
    throw new Error('Copies must be an integer between 1 and 99.');
  }
  return {
    ...base,
    printerName: assertNonEmptyString(raw.printerName, 'printerName', 300),
    copies,
    allowOfflineQueue: raw.allowOfflineQueue === undefined ? undefined : Boolean(raw.allowOfflineQueue),
    forceDuplicate: Boolean(raw.forceDuplicate),
    outputFilePath:
      typeof raw.outputFilePath === 'string' && raw.outputFilePath.trim()
        ? raw.outputFilePath.trim().slice(0, 2000)
        : undefined,
  };
}

export function validatePassportSingleExportRequest(raw: unknown): PassportSingleExportRequest {
  if (!isRecord(raw)) throw new Error('Invalid single photo export request.');
  if (!VALID_PASSPORT_SIZES.includes(raw.sizeKey as PassportSizeKey)) {
    throw new Error('Invalid passport photo size.');
  }
  return {
    filePath: assertNonEmptyString(raw.filePath, 'filePath', 2000),
    fileName: assertNonEmptyString(raw.fileName, 'fileName', 500),
    sizeKey: raw.sizeKey as PassportSizeKey,
    edit: validatePassportEditParams(raw.edit),
    printQuality: parseOptionalQuality(raw.printQuality),
    dpi: parseOptionalDpi(raw.dpi),
  };
}

export function validatePassportPanExportRequest(raw: unknown): PassportPanExportRequest {
  if (!isRecord(raw)) throw new Error('Invalid PAN export request.');
  if (!VALID_PAN_TYPES.includes(raw.panType as PanItemType)) {
    throw new Error('Invalid PAN type. Expected photo or signature.');
  }
  return {
    filePath: assertNonEmptyString(raw.filePath, 'filePath', 2000),
    fileName: assertNonEmptyString(raw.fileName, 'fileName', 500),
    panType: raw.panType as PanItemType,
    edit: validatePassportEditParams(raw.edit),
    maxBytes:
      raw.maxBytes !== undefined
        ? Math.max(1024, Math.min(20000, Math.floor(Number(raw.maxBytes) || 18000)))
        : undefined,
  };
}

const VALID_CARD_PAPERS: CardPaperSize[] = ['A4', '4R'];
const VALID_CARD_FITS: CardFitMode[] = ['contain', 'cover'];
const MAX_CARD_DATA_URL_LEN = 35 * 1024 * 1024;

function validateOptionalCardDataUrl(v: unknown, label: string): string | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'string') throw new Error(`${label} must be a valid image data URL.`);
  if (v.length > MAX_CARD_DATA_URL_LEN) throw new Error(`${label} exceeds safe size limit.`);
  if (!/^data:image\/(png|jpeg|jpg);base64,/.test(v)) {
    throw new Error(`${label} must be PNG or JPEG image data.`);
  }
  return v;
}

export function validateAadhaarSheetRequest(raw: unknown): AadhaarSheetRequest {
  if (!isRecord(raw)) throw new Error('Invalid Aadhaar sheet request.');
  if (!VALID_CARD_PAPERS.includes(raw.paperSize as CardPaperSize)) {
    throw new Error('Invalid paper size. Expected A4 or 4R.');
  }
  if (!VALID_SIDES.includes(raw.printSides as PrintSides)) {
    throw new Error('Invalid printSides setting.');
  }
  const fitMode = (raw.fitMode ?? 'contain') as CardFitMode;
  if (!VALID_CARD_FITS.includes(fitMode)) {
    throw new Error('Invalid fitMode setting.');
  }
  if (!Array.isArray(raw.cards) || raw.cards.length === 0) {
    throw new Error('Add at least one Aadhaar card before exporting or printing.');
  }
  if (raw.cards.length > 40) {
    throw new Error('Maximum 40 Aadhaar cards per batch.');
  }

  const cards: AadhaarCardPairInput[] = raw.cards.map((item, idx) => {
    if (!isRecord(item)) throw new Error(`cards[${idx}] must be an object.`);
    return {
      id: assertNonEmptyString(item.id, `cards[${idx}].id`, 120),
      label: typeof item.label === 'string' && item.label.trim() ? item.label.trim().slice(0, 80) : `Aadhaar ${idx + 1}`,
      frontDataUrl: validateOptionalCardDataUrl(item.frontDataUrl, `cards[${idx}].front`),
      backDataUrl: validateOptionalCardDataUrl(item.backDataUrl, `cards[${idx}].back`),
    };
  });

  if (!cards.some((c) => Boolean(c.frontDataUrl || c.backDataUrl))) {
    throw new Error('No unlocked front or back card images are ready.');
  }

  return {
    paperSize: raw.paperSize as CardPaperSize,
    printSides: raw.printSides as PrintSides,
    fitMode,
    cards,
    printQuality: parseOptionalQuality(raw.printQuality),
    dpi: parseOptionalDpi(raw.dpi),
    drawBorder: raw.drawBorder === undefined ? true : Boolean(raw.drawBorder),
  };
}

export function validateAadhaarPrintJobRequest(raw: unknown): AadhaarPrintJobRequest {
  if (!isRecord(raw)) throw new Error('Invalid Aadhaar print job request.');
  const base = validateAadhaarSheetRequest(raw);
  const copies = raw.copies === undefined ? 1 : Number(raw.copies);
  if (!Number.isInteger(copies) || copies < 1 || copies > 99) {
    throw new Error('Copies must be an integer between 1 and 99.');
  }
  return {
    ...base,
    printerName: assertNonEmptyString(raw.printerName, 'printerName', 300),
    copies,
    allowFallbackToSimplex: Boolean(raw.allowFallbackToSimplex),
    allowOfflineQueue: raw.allowOfflineQueue === undefined ? undefined : Boolean(raw.allowOfflineQueue),
    forceDuplicate: Boolean(raw.forceDuplicate),
    outputFilePath:
      typeof raw.outputFilePath === 'string' && raw.outputFilePath.trim()
        ? raw.outputFilePath.trim().slice(0, 2000)
        : undefined,
  };
}

const VALID_PAN_CARD_SIZE_MODES: PanCardSizeMode[] = ['cr80', 'original'];

export function validatePanSheetRequest(raw: unknown): PanSheetRequest {
  if (!isRecord(raw)) throw new Error('Invalid PAN sheet request.');
  if (!VALID_CARD_PAPERS.includes(raw.paperSize as CardPaperSize)) {
    throw new Error('Invalid paper size. Expected A4 or 4R.');
  }
  if (!VALID_SIDES.includes(raw.printSides as PrintSides)) {
    throw new Error('Invalid printSides setting.');
  }
  const fitMode = (raw.fitMode ?? 'contain') as CardFitMode;
  if (!VALID_CARD_FITS.includes(fitMode)) {
    throw new Error('Invalid fitMode setting.');
  }
  const cardSizeMode = (raw.cardSizeMode ?? 'cr80') as PanCardSizeMode;
  if (!VALID_PAN_CARD_SIZE_MODES.includes(cardSizeMode)) {
    throw new Error('Invalid PAN cardSizeMode.');
  }
  if (!Array.isArray(raw.cards) || raw.cards.length === 0) {
    throw new Error('Add at least one PAN card before exporting or printing.');
  }
  if (raw.cards.length > 40) {
    throw new Error('Maximum 40 PAN cards per batch.');
  }

  const cards: PanCardPairInput[] = raw.cards.map((item, idx) => {
    if (!isRecord(item)) throw new Error(`cards[${idx}] must be an object.`);
    return {
      id: assertNonEmptyString(item.id, `cards[${idx}].id`, 120),
      label: typeof item.label === 'string' && item.label.trim() ? item.label.trim().slice(0, 80) : `PAN ${idx + 1}`,
      frontDataUrl: validateOptionalCardDataUrl(item.frontDataUrl, `cards[${idx}].front`),
      backDataUrl: validateOptionalCardDataUrl(item.backDataUrl, `cards[${idx}].back`),
      frontWidthMm: item.frontWidthMm !== undefined ? clampNum(item.frontWidthMm, 30, 120, 82.5) : undefined,
      frontHeightMm: item.frontHeightMm !== undefined ? clampNum(item.frontHeightMm, 20, 90, 51.85) : undefined,
      backWidthMm: item.backWidthMm !== undefined ? clampNum(item.backWidthMm, 30, 120, 82.5) : undefined,
      backHeightMm: item.backHeightMm !== undefined ? clampNum(item.backHeightMm, 20, 90, 51.85) : undefined,
    };
  });

  if (!cards.some((c) => Boolean(c.frontDataUrl || c.backDataUrl))) {
    throw new Error('No unlocked front or back PAN card images are ready.');
  }

  return {
    paperSize: raw.paperSize as CardPaperSize,
    printSides: raw.printSides as PrintSides,
    fitMode,
    cardSizeMode,
    marginMm: raw.marginMm !== undefined ? clampNum(raw.marginMm, 2, 25, 8) : undefined,
    gapMm: raw.gapMm !== undefined ? clampNum(raw.gapMm, 0, 25, 5) : undefined,
    cards,
    printQuality: parseOptionalQuality(raw.printQuality),
    dpi: parseOptionalDpi(raw.dpi),
    drawBorder: raw.drawBorder === undefined ? true : Boolean(raw.drawBorder),
  };
}

export function validatePanPrintJobRequest(raw: unknown): PanPrintJobRequest {
  if (!isRecord(raw)) throw new Error('Invalid PAN print job request.');
  const base = validatePanSheetRequest(raw);
  const copies = raw.copies === undefined ? 1 : Number(raw.copies);
  if (!Number.isInteger(copies) || copies < 1 || copies > 99) {
    throw new Error('Copies must be an integer between 1 and 99.');
  }
  return {
    ...base,
    printerName: assertNonEmptyString(raw.printerName, 'printerName', 300),
    copies,
    allowFallbackToSimplex: Boolean(raw.allowFallbackToSimplex),
    allowOfflineQueue: raw.allowOfflineQueue === undefined ? undefined : Boolean(raw.allowOfflineQueue),
    forceDuplicate: Boolean(raw.forceDuplicate),
    outputFilePath:
      typeof raw.outputFilePath === 'string' && raw.outputFilePath.trim()
        ? raw.outputFilePath.trim().slice(0, 2000)
        : undefined,
  };
}

const VALID_AYUSHMAN_SIZE_MODES: AyushmanCardSizeMode[] = ['cr80', 'original'];

export function validateAyushmanSheetRequest(raw: unknown): AyushmanSheetRequest {
  if (!isRecord(raw)) throw new Error('Invalid Ayushman sheet request.');
  if (!VALID_CARD_PAPERS.includes(raw.paperSize as CardPaperSize)) {
    throw new Error('Invalid paper size. Expected A4 or 4R.');
  }
  if (!VALID_SIDES.includes(raw.printSides as PrintSides)) {
    throw new Error('Invalid printSides setting.');
  }
  const fitMode = (raw.fitMode ?? 'contain') as CardFitMode;
  if (!VALID_CARD_FITS.includes(fitMode)) {
    throw new Error('Invalid fitMode setting.');
  }
  const cardSizeMode = (raw.cardSizeMode ?? 'cr80') as AyushmanCardSizeMode;
  if (!VALID_AYUSHMAN_SIZE_MODES.includes(cardSizeMode)) {
    throw new Error('Invalid Ayushman cardSizeMode.');
  }
  if (!Array.isArray(raw.cards) || raw.cards.length === 0) {
    throw new Error('Add at least one Ayushman card before exporting or printing.');
  }
  if (raw.cards.length > 40) {
    throw new Error('Maximum 40 Ayushman cards per batch.');
  }

  const cards: AyushmanCardPairInput[] = raw.cards.map((item, idx) => {
    if (!isRecord(item)) throw new Error(`cards[${idx}] must be an object.`);
    return {
      id: assertNonEmptyString(item.id, `cards[${idx}].id`, 120),
      label: typeof item.label === 'string' && item.label.trim() ? item.label.trim().slice(0, 80) : `Ayushman ${idx + 1}`,
      frontDataUrl: validateOptionalCardDataUrl(item.frontDataUrl, `cards[${idx}].front`),
      backDataUrl: validateOptionalCardDataUrl(item.backDataUrl, `cards[${idx}].back`),
      frontWidthMm: item.frontWidthMm !== undefined ? clampNum(item.frontWidthMm, 30, 130, 88) : undefined,
      frontHeightMm: item.frontHeightMm !== undefined ? clampNum(item.frontHeightMm, 20, 95, 56) : undefined,
      backWidthMm: item.backWidthMm !== undefined ? clampNum(item.backWidthMm, 30, 130, 88) : undefined,
      backHeightMm: item.backHeightMm !== undefined ? clampNum(item.backHeightMm, 20, 95, 56) : undefined,
    };
  });

  if (!cards.some((c) => Boolean(c.frontDataUrl || c.backDataUrl))) {
    throw new Error('No Ayushman front or reverse card images are ready.');
  }

  return {
    paperSize: raw.paperSize as CardPaperSize,
    printSides: raw.printSides as PrintSides,
    fitMode,
    cardSizeMode,
    marginMm: raw.marginMm !== undefined ? clampNum(raw.marginMm, 2, 25, 8) : undefined,
    gapMm: raw.gapMm !== undefined ? clampNum(raw.gapMm, 0, 25, 5) : undefined,
    cards,
    printQuality: parseOptionalQuality(raw.printQuality),
    dpi: parseOptionalDpi(raw.dpi),
    drawBorder: raw.drawBorder === undefined ? true : Boolean(raw.drawBorder),
  };
}

export function validateAyushmanPrintJobRequest(raw: unknown): AyushmanPrintJobRequest {
  if (!isRecord(raw)) throw new Error('Invalid Ayushman print job request.');
  const base = validateAyushmanSheetRequest(raw);
  const copies = raw.copies === undefined ? 1 : Number(raw.copies);
  if (!Number.isInteger(copies) || copies < 1 || copies > 99) {
    throw new Error('Copies must be an integer between 1 and 99.');
  }
  return {
    ...base,
    printerName: assertNonEmptyString(raw.printerName, 'printerName', 300),
    copies,
    allowFallbackToSimplex: Boolean(raw.allowFallbackToSimplex),
    allowOfflineQueue: raw.allowOfflineQueue === undefined ? undefined : Boolean(raw.allowOfflineQueue),
    forceDuplicate: Boolean(raw.forceDuplicate),
    outputFilePath:
      typeof raw.outputFilePath === 'string' && raw.outputFilePath.trim()
        ? raw.outputFilePath.trim().slice(0, 2000)
        : undefined,
  };
}

const VALID_VOTER_SIZE_MODES: VoterCardSizeMode[] = ['cr80', 'original'];

export function validateVoterSheetRequest(raw: unknown): VoterSheetRequest {
  if (!isRecord(raw)) throw new Error('Invalid Voter ID sheet request.');
  if (!VALID_CARD_PAPERS.includes(raw.paperSize as CardPaperSize)) {
    throw new Error('Invalid paper size. Expected A4 or 4R.');
  }
  if (!VALID_SIDES.includes(raw.printSides as PrintSides)) {
    throw new Error('Invalid printSides setting.');
  }
  const fitMode = (raw.fitMode ?? 'contain') as CardFitMode;
  if (!VALID_CARD_FITS.includes(fitMode)) {
    throw new Error('Invalid fitMode setting.');
  }
  const cardSizeMode = (raw.cardSizeMode ?? 'cr80') as VoterCardSizeMode;
  if (!VALID_VOTER_SIZE_MODES.includes(cardSizeMode)) {
    throw new Error('Invalid Voter ID cardSizeMode.');
  }
  if (!Array.isArray(raw.cards) || raw.cards.length === 0) {
    throw new Error('Add at least one Voter ID card before exporting or printing.');
  }
  if (raw.cards.length > 40) {
    throw new Error('Maximum 40 Voter ID cards per batch.');
  }

  const cards: VoterCardPairInput[] = raw.cards.map((item, idx) => {
    if (!isRecord(item)) throw new Error(`cards[${idx}] must be an object.`);
    return {
      id: assertNonEmptyString(item.id, `cards[${idx}].id`, 120),
      label: typeof item.label === 'string' && item.label.trim() ? item.label.trim().slice(0, 80) : `Voter ID ${idx + 1}`,
      frontDataUrl: validateOptionalCardDataUrl(item.frontDataUrl, `cards[${idx}].front`),
      backDataUrl: validateOptionalCardDataUrl(item.backDataUrl, `cards[${idx}].back`),
      // e-EPIC PDFs can report large virtual canvas dimensions (e.g. ~335 mm); allow up to 600 mm to preserve aspect ratio
      frontWidthMm: item.frontWidthMm !== undefined ? clampNum(item.frontWidthMm, 10, 600, 85.6) : undefined,
      frontHeightMm: item.frontHeightMm !== undefined ? clampNum(item.frontHeightMm, 10, 450, 53.98) : undefined,
      backWidthMm: item.backWidthMm !== undefined ? clampNum(item.backWidthMm, 10, 600, 85.6) : undefined,
      backHeightMm: item.backHeightMm !== undefined ? clampNum(item.backHeightMm, 10, 450, 53.98) : undefined,
    };
  });

  if (!cards.some((c) => Boolean(c.frontDataUrl || c.backDataUrl))) {
    throw new Error('No Voter ID front or back card images are ready.');
  }

  return {
    paperSize: raw.paperSize as CardPaperSize,
    printSides: raw.printSides as PrintSides,
    fitMode,
    cardSizeMode,
    marginMm: raw.marginMm !== undefined ? clampNum(raw.marginMm, 2, 25, 8) : undefined,
    gapMm: raw.gapMm !== undefined ? clampNum(raw.gapMm, 0, 25, 5) : undefined,
    cards,
    printQuality: parseOptionalQuality(raw.printQuality),
    dpi: parseOptionalDpi(raw.dpi),
    drawBorder: raw.drawBorder === undefined ? true : Boolean(raw.drawBorder),
  };
}

export function validateVoterPrintJobRequest(raw: unknown): VoterPrintJobRequest {
  if (!isRecord(raw)) throw new Error('Invalid Voter ID print job request.');
  const base = validateVoterSheetRequest(raw);
  const copies = raw.copies === undefined ? 1 : Number(raw.copies);
  if (!Number.isInteger(copies) || copies < 1 || copies > 99) {
    throw new Error('Copies must be an integer between 1 and 99.');
  }
  return {
    ...base,
    printerName: assertNonEmptyString(raw.printerName, 'printerName', 300),
    copies,
    allowFallbackToSimplex: Boolean(raw.allowFallbackToSimplex),
    allowOfflineQueue: raw.allowOfflineQueue === undefined ? undefined : Boolean(raw.allowOfflineQueue),
    forceDuplicate: Boolean(raw.forceDuplicate),
    outputFilePath:
      typeof raw.outputFilePath === 'string' && raw.outputFilePath.trim()
        ? raw.outputFilePath.trim().slice(0, 2000)
        : undefined,
  };
}
