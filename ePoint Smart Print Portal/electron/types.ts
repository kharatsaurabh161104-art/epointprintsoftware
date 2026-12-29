export type PrintQualityMode = 'maximum' | 'high' | 'standard';
export type LicenseMode = 'online_revocable' | 'offline_permanent';
export type LicenseState =
  | 'testing_disabled'
  | 'unactivated'
  | 'active'
  | 'grace'
  | 'grace_expired'
  | 'revoked'
  | 'device_reset'
  | 'expired'
  | 'device_mismatch'
  | 'clock_tampered'
  | 'invalid';

export interface LicenseStatusInfo {
  licensed: boolean;
  state: LicenseState;
  mode?: LicenseMode;
  licenseType?: string;
  deviceId: string;
  keyHint?: string;
  customerLabel?: string;
  issuedAt?: string;
  expiresAt?: string | null;
  lastVerifiedAt?: string;
  nextCheckAt?: string | null;
  graceDaysRemaining?: number | null;
  serverUrl?: string;
  message: string;
}

export type TrialAuthState =
  | 'disabled'
  | 'logged_out'
  | 'pending_approval'
  | 'rejected'
  | 'active'
  | 'grace'
  | 'grace_expired'
  | 'expired'
  | 'blocked'
  | 'revoked'
  | 'device_revoked'
  | 'clock_tampered'
  | 'invalid';

export interface TrialAuthStatusInfo {
  enabled: boolean;
  authorized: boolean;
  state: TrialAuthState;
  deviceId: string;
  shopCode?: string;
  shopName?: string;
  username?: string;
  trialStartedAt?: string | null;
  trialExpiresAt?: string | null;
  remainingDays?: number | null;
  lastVerifiedAt?: string | null;
  nextCheckAt?: string | null;
  graceExpiresAt?: string | null;
  graceHoursRemaining?: number | null;
  serverUrl?: string;
  online: boolean;
  message: string;
}

export type PrintColorMode = 'auto' | 'color' | 'grayscale';
export type PrintSides = 'single' | 'duplex';
export type DuplexBinding = 'long_edge' | 'short_edge';
export type OrientationMode = 'auto' | 'portrait' | 'landscape';
export type FitMode = 'contain' | 'cover' | 'actual';
export type EnhanceMode = 'original' | 'auto_enhance' | 'magic_color' | 'grayscale' | 'bw' | 'black_to_white';
export type JobStatus = 'waiting' | 'processing' | 'submitted' | 'completed' | 'failed' | 'cancelled';
export type DocumentType = 'pdf' | 'image_sequence' | 'passport_photo' | 'aadhaar_card' | 'pan_card' | 'ayushman_card' | 'voter_id';

export type VoterCardSizeMode = 'cr80' | 'original';

export interface VoterCardPairInput {
  id: string;
  label: string;
  frontDataUrl: string | null;
  backDataUrl: string | null;
  frontWidthMm?: number;
  frontHeightMm?: number;
  backWidthMm?: number;
  backHeightMm?: number;
}

export interface VoterSheetRequest {
  paperSize: CardPaperSize;
  printSides: PrintSides;
  fitMode: CardFitMode;
  cardSizeMode: VoterCardSizeMode;
  marginMm?: number;
  gapMm?: number;
  cards: VoterCardPairInput[];
  printQuality?: PrintQualityMode;
  dpi?: number;
  drawBorder?: boolean;
}

export interface VoterPrintJobRequest extends VoterSheetRequest {
  printerName: string;
  copies?: number;
  allowFallbackToSimplex?: boolean;
  allowOfflineQueue?: boolean;
  forceDuplicate?: boolean;
  outputFilePath?: string;
}

export interface VoterExportResult {
  saved: boolean;
  cancelled?: boolean;
  paths: string[];
  byteSizes: number[];
  pages: number;
  cardCount: number;
  widthPx?: number;
  heightPx?: number;
  dpi?: number;
  warnings?: string[];
}

export type AyushmanCardSizeMode = 'cr80' | 'original';

export interface AyushmanCardPairInput {
  id: string;
  label: string;
  frontDataUrl: string | null;
  backDataUrl: string | null;
  frontWidthMm?: number;
  frontHeightMm?: number;
  backWidthMm?: number;
  backHeightMm?: number;
}

export interface AyushmanSheetRequest {
  paperSize: CardPaperSize;
  printSides: PrintSides;
  fitMode: CardFitMode;
  cardSizeMode: AyushmanCardSizeMode;
  marginMm?: number;
  gapMm?: number;
  cards: AyushmanCardPairInput[];
  printQuality?: PrintQualityMode;
  dpi?: number;
  drawBorder?: boolean;
}

export interface AyushmanPrintJobRequest extends AyushmanSheetRequest {
  printerName: string;
  copies?: number;
  allowFallbackToSimplex?: boolean;
  allowOfflineQueue?: boolean;
  forceDuplicate?: boolean;
  outputFilePath?: string;
}

export interface AyushmanExportResult {
  saved: boolean;
  cancelled?: boolean;
  paths: string[];
  byteSizes: number[];
  pages: number;
  cardCount: number;
  widthPx?: number;
  heightPx?: number;
  dpi?: number;
  warnings?: string[];
}

export type PanCardSizeMode = 'cr80' | 'original';

export interface NormalizedRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PanCardPairInput {
  id: string;
  label: string;
  frontDataUrl: string | null;
  backDataUrl: string | null;
  frontWidthMm?: number;
  frontHeightMm?: number;
  backWidthMm?: number;
  backHeightMm?: number;
}

export interface PanSheetRequest {
  paperSize: CardPaperSize;
  printSides: PrintSides;
  fitMode: CardFitMode;
  cardSizeMode: PanCardSizeMode;
  marginMm?: number;
  gapMm?: number;
  cards: PanCardPairInput[];
  printQuality?: PrintQualityMode;
  dpi?: number;
  drawBorder?: boolean;
}

export interface PanPrintJobRequest extends PanSheetRequest {
  printerName: string;
  copies?: number;
  allowFallbackToSimplex?: boolean;
  allowOfflineQueue?: boolean;
  forceDuplicate?: boolean;
  outputFilePath?: string; // only for virtual PrintToFile test
}

export interface PanExportResult {
  saved: boolean;
  cancelled?: boolean;
  paths: string[];
  byteSizes: number[];
  pages: number;
  cardCount: number;
  widthPx?: number;
  heightPx?: number;
  dpi?: number;
  warnings?: string[];
}

export type CardPaperSize = 'A4' | '4R';
export type CardFitMode = 'contain' | 'cover';

export interface AadhaarCardPairInput {
  id: string;
  label: string;
  frontDataUrl: string | null; // ephemeral in-memory PNG/JPEG data URL (never persisted)
  backDataUrl: string | null;
}

export interface AadhaarSheetRequest {
  paperSize: CardPaperSize;
  printSides: PrintSides;
  fitMode: CardFitMode;
  cards: AadhaarCardPairInput[];
  printQuality?: PrintQualityMode;
  dpi?: number;
  drawBorder?: boolean;
}

export interface AadhaarPrintJobRequest extends AadhaarSheetRequest {
  printerName: string;
  copies?: number;
  allowFallbackToSimplex?: boolean;
  allowOfflineQueue?: boolean;
  forceDuplicate?: boolean;
  outputFilePath?: string; // only for virtual PrintToFile test
}

export interface AadhaarExportResult {
  saved: boolean;
  cancelled?: boolean;
  paths: string[];
  byteSizes: number[];
  pages: number;
  cardCount: number;
  widthPx?: number;
  heightPx?: number;
  dpi?: number;
  warnings?: string[];
}

export type PassportSizeKey = '30x37' | '35x45' | '51x51';
export type PanItemType = 'photo' | 'signature';
export type PassportPaperSize = 'A4' | '4R';
export type PassportBgColor = 'none' | 'white' | 'blue';

export interface PassportEditParams {
  cropX: number;
  cropY: number;
  cropW: number;
  cropH: number;
  hasCustomCrop: boolean;
  rotation: number;
  flipH: boolean;
  flipV: boolean;
  zoom: number;
  brightness: number;
  contrast: number;
  bgColor: PassportBgColor;
}

export interface PassportPhotoEntryInput {
  id: string;
  filePath: string;
  fileName: string;
  quantity: number;
  edit: PassportEditParams;
}

export interface PassportSheetRequest {
  sizeKey: PassportSizeKey;
  paperSize: PassportPaperSize;
  photos: PassportPhotoEntryInput[];
  marginMm?: number;
  gapMm?: number;
  printQuality?: PrintQualityMode;
  dpi?: number;
  drawBorder?: boolean;
}

export interface PassportPrintJobRequest extends PassportSheetRequest {
  printerName: string;
  copies?: number;
  allowOfflineQueue?: boolean;
  forceDuplicate?: boolean;
  outputFilePath?: string; // only for virtual PrintToFile test
}

export interface PassportSingleExportRequest {
  filePath: string;
  fileName: string;
  sizeKey: PassportSizeKey;
  edit: PassportEditParams;
  printQuality?: PrintQualityMode;
  dpi?: number;
}

export interface PassportPanExportRequest {
  filePath: string;
  fileName: string;
  panType: PanItemType;
  edit: PassportEditParams;
  maxBytes?: number;
}

export interface PassportExportResult {
  saved: boolean;
  cancelled?: boolean;
  paths: string[];
  byteSizes: number[];
  pages: number;
  totalPhotos: number;
  widthPx?: number;
  heightPx?: number;
  dpi?: number;
  warning?: string;
  warnings?: string[];
}

export interface PassportPreviewImageResult {
  path: string;
  width: number;
  height: number;
  hasAlpha: boolean;
  dataUrl: string;
}

export interface PaperSizeInfo {
  id: string;
  name: string;
  widthMm: number;
  heightMm: number;
}

export interface PrinterResolutionInfo {
  xDpi: number;
  yDpi: number;
  kind: string;
  label: string;
}

export interface PrinterInfo {
  name: string;
  driverName: string;
  portName: string;
  connectionType: 'USB' | 'LAN / Network' | 'Wi-Fi / WSD' | 'Virtual' | 'Other';
  isDefault: boolean;
  isShared: boolean;
  isVirtual: boolean;
  isOffline: boolean;
  isInError: boolean;
  isPaused: boolean;
  statusText: string;
  jobCount: number;
  location: string;
  comment: string;
  supportsDuplex: boolean;
  supportsLongEdge: boolean;
  supportsShortEdge: boolean;
  supportsColor: boolean;
  maxCopies: number;
  maxDpi?: number;
  defaultDpi?: number;
  resolutions?: PrinterResolutionInfo[];
  qualitativeResolutions?: string[];
  outputQualities?: string[];
  duplexSource: string;
  paperSizes: PaperSizeInfo[];
}

export type DocumentCategory = 'pdf' | 'word' | 'powerpoint' | 'excel' | 'image' | 'text';

export interface ConversionEngineStatus {
  libreOfficeAvailable: boolean;
  libreOfficePath: string | null;
  msOffice: { word: boolean; excel: boolean; powerpoint: boolean };
  officeSupported: boolean;
  builtInFormats: string[];
  summary: string;
}

export interface InspectedDocument {
  path: string;
  printablePath: string;
  tempDir: string | null;
  fileName: string;
  fileSize: number;
  ext: string;
  formatLabel: string;
  category: DocumentCategory;
  pageCount: number;
  isEncrypted: boolean;
  converterUsed: 'native_pdf' | 'libreoffice' | 'ms_office' | 'builtin_image' | 'builtin_text' | 'none';
  conversionMissingEngine?: boolean;
  error?: string;
}

export interface InspectedPdf {
  path: string;
  fileName: string;
  fileSize: number;
  pageCount: number;
  isEncrypted: boolean;
  error?: string;
}

export interface InspectedImage {
  path: string;
  fileName: string;
  fileSize: number;
  width: number;
  height: number;
  format: string;
  detectedOrientation: 'portrait' | 'landscape' | 'square';
  hasAlpha?: boolean;
  thumbnailDataUrl: string;
  error?: string;
}

export interface PdfPrintJobRequest {
  filePath: string;
  fileName: string;
  fileSize: number;
  pageCount: number;
  printerName: string;
  copies: number;
  printSides: PrintSides;
  duplexBinding: DuplexBinding;
  pageRange: string; // "all" or "1-3,5"
  paperSize?: string;
  orientation?: OrientationMode;
  fitMode?: FitMode;
  allowFallbackToSimplex?: boolean;
  allowOfflineQueue?: boolean;
  forceDuplicate?: boolean;
  outputFilePath?: string; // only for virtual PrintToFile test
  // Mixed single-sided / double-sided overrides (1-indexed page number -> 'single' | 'duplex')
  pageSideMap?: Record<string, PrintSides>;
  // Manual duplex workflow for non-duplex printers: Pass 1 (front) or Pass 2 (back)
  manualDuplexPass?: 'front' | 'back';
  reverseOrderForPass2?: boolean;
  rotateBack180ForShortEdge?: boolean;
}

export interface ImagePrintJobRequest {
  imagePaths: string[];
  imageNames: string[];
  jobLabel?: string;
  printerName: string;
  copies?: number;
  printSides: PrintSides;
  duplexBinding: DuplexBinding;
  paperSize: string; // "A4" | "A5" | "4x6" | custom name
  paperWidthMm?: number;
  paperHeightMm?: number;
  orientation: OrientationMode;
  fitMode?: FitMode;
  enhanceModes?: EnhanceMode[]; // per-image document scan mode, aligned with imagePaths
  blackToWhiteThresholds?: number[]; // per-image darkness threshold (5..230), aligned with imagePaths
  cropRects?: Array<NormalizedRect | null>; // per-image normalized crop rect (0..1), aligned with imagePaths
  allowFallbackToSimplex?: boolean;
  allowOfflineQueue?: boolean;
  forceDuplicate?: boolean;
  outputFilePath?: string; // only for virtual PrintToFile test
}

export interface PrintJobRecord {
  id: string;
  shortId: string;
  documentName: string;
  documentType: DocumentType;
  filePathsJson: string;
  fileCount: number;
  totalPages: number;
  printedPages: number;
  pageRange: string;
  printerName: string;
  copies: number;
  printSides: PrintSides;
  duplexBinding: DuplexBinding | 'none';
  paperSize: string;
  orientation: OrientationMode;
  status: JobStatus;
  spoolerJobId: number | null;
  spoolerStatus: string;
  physicalVerificationNote: string;
  errorCode: string | null;
  errorMessage: string | null;
  warningsJson: string;
  fingerprint: string;
  submittedAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface SpoolerJobInfo {
  printerName: string;
  spoolerJobId: number;
  documentName: string;
  submitter: string;
  timeSubmitted: string;
  numberOfPages: number;
  numberOfPagesPrinted: number;
  jobSize: number;
  statusText: string;
  isPrinting: boolean;
  isPaused: boolean;
  isInError: boolean;
  isPaperOut: boolean;
  isOffline: boolean;
  isDeleting: boolean;
  isDeleted: boolean;
  isPrinted: boolean;
  isCompleted: boolean;
  isSpooling: boolean;
  isUserInterventionRequired: boolean;
}

export interface AppSettings {
  defaultPdfPrinter: string;
  defaultImagePrinter: string;
  defaultImagePaperSize: string;
  printQuality: PrintQualityMode;
  pdfRenderDpi: number;
  duplicateGuardEnabled: boolean;
  duplicateGuardWindowSec: number;
  confirmBeforeClearQueue: boolean;
  autoCleanTempFiles: boolean;
  allowOfflineSpooling: boolean;
}

export interface HistoryFilter {
  search?: string;
  status?: JobStatus | 'all';
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
}

export interface DashboardStats {
  todayTotal: number;
  todayCompleted: number;
  activeQueueCount: number;
  failedCount: number;
  totalHistoryCount: number;
  totalPagesToday: number;
  recentJobs: PrintJobRecord[];
}

export interface SubmitResult {
  job: PrintJobRecord;
  duplicateWarning?: boolean;
  message?: string;
}

export interface BatchSubmitResult {
  submitted: PrintJobRecord[];
  duplicates: Array<{ fileName: string; existingJobId: string; message: string }>;
  failed: Array<{ fileName: string; code: string; message: string }>;
}

export interface AppInfo {
  name: string;
  tagline: string;
  version: string;
  platform: string;
  arch: string;
  electronVersion: string;
  nodeVersion: string;
  userDataPath: string;
  dbPath: string;
  helperPath: string;
  helperAvailable: boolean;
  helperInfo?: Record<string, unknown>;
}
