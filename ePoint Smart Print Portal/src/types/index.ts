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

export interface VoterCardItem {
  id: string;
  label: string;
  sourceKind: 'pdf' | 'images';
  pdfPath: string | null;
  pdfFileName: string | null;
  frontFileName: string | null;
  backFileName: string | null;
  frontDataUrl: string | null;
  backDataUrl: string | null;
  frontWidthMm?: number;
  frontHeightMm?: number;
  backWidthMm?: number;
  backHeightMm?: number;
  pagePreviewDataUrl: string | null;
  pageWidthMm?: number;
  pageHeightMm?: number;
  frontCropRect: NormalizedRect | null;
  backCropRect: NormalizedRect | null;
  autoFrontCropRect: NormalizedRect | null;
  autoBackCropRect: NormalizedRect | null;
  detectionConfidence: 'high' | 'low' | 'manual' | null;
  isPasswordProtected: boolean;
  passwordDraft: string;
  status: 'ready' | 'needs_password' | 'error';
  errorMessage: string | null;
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

export interface AyushmanCardItem {
  id: string;
  label: string;
  sourceKind: 'pdf' | 'images';
  pdfPath: string | null;
  pdfFileName: string | null;
  frontFileName: string | null;
  backFileName: string | null;
  frontDataUrl: string | null;
  backDataUrl: string | null;
  frontWidthMm?: number;
  frontHeightMm?: number;
  backWidthMm?: number;
  backHeightMm?: number;
  pagePreviewDataUrl: string | null;
  pageWidthMm?: number;
  pageHeightMm?: number;
  frontCropRect: NormalizedRect | null;
  backCropRect: NormalizedRect | null;
  autoFrontCropRect: NormalizedRect | null;
  autoBackCropRect: NormalizedRect | null;
  detectionConfidence: 'high' | 'low' | 'manual' | null;
  status: 'ready' | 'error';
  errorMessage: string | null;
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

export interface PanCardItem {
  id: string;
  label: string;
  sourceKind: 'pdf' | 'images';
  pdfPath: string | null;
  pdfFileName: string | null;
  frontFileName: string | null;
  backFileName: string | null;
  frontDataUrl: string | null;
  backDataUrl: string | null;
  frontWidthMm?: number;
  frontHeightMm?: number;
  backWidthMm?: number;
  backHeightMm?: number;
  pagePreviewDataUrl: string | null;
  pageWidthMm?: number;
  pageHeightMm?: number;
  frontCropRect: NormalizedRect | null;
  backCropRect: NormalizedRect | null;
  autoFrontCropRect: NormalizedRect | null;
  autoBackCropRect: NormalizedRect | null;
  detectionConfidence: 'high' | 'low' | 'manual' | null;
  status: 'locked' | 'unlocking' | 'ready' | 'error';
  errorMessage: string | null;
  passwordDraft: string; // ephemeral in-memory only — NEVER persisted
  passwordError: string | null;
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

export type CardServiceId = 'aadhaar' | 'pan' | 'ayushman' | 'voter';
export type CardPaperSize = 'A4' | '4R';
export type CardFitMode = 'contain' | 'cover';

export interface AadhaarCardPairInput {
  id: string;
  label: string;
  frontDataUrl: string | null;
  backDataUrl: string | null;
}

export interface AadhaarCardItem {
  id: string;
  label: string;
  sourceKind: 'pdf' | 'images';
  pdfPath: string | null;
  pdfFileName: string | null;
  frontFileName: string | null;
  backFileName: string | null;
  frontDataUrl: string | null;
  backDataUrl: string | null;
  status: 'locked' | 'unlocking' | 'ready' | 'error';
  errorMessage: string | null;
  passwordDraft: string; // ephemeral in-memory only — NEVER persisted
  passwordError: string | null;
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
export type PassportTheme = 'light' | 'dark';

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

export interface PassportPhotoItem {
  id: string;
  filePath: string;
  fileName: string;
  fileSize: number;
  width: number;
  height: number;
  format: string;
  hasAlpha: boolean;
  thumbnailDataUrl: string;
  previewDataUrl: string; // EXIF-oriented max-1600px preview loaded from untouched original file
  quantity: number;
  edit: PassportEditParams;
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

export interface PassportHistoryRecord {
  id: string;
  dateTime: string; // ISO string
  photoSize: string;
  paperSize: string;
  uploadedPhotos: number;
  totalOutputPhotos: number;
  pages: number;
  outputType: string;
  status: string;
  detail?: string;
}

export type NavPage =
  | 'dashboard'
  | 'pdf'
  | 'images'
  | 'passport'
  | 'cards'
  | 'queue'
  | 'history'
  | 'printers'
  | 'settings'
  | 'about';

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

export interface PdfQueueItem {
  id: string;
  path: string;
  printablePath: string; // original path for PDF; converted temporary PDF for Office/TXT/Image
  tempDir: string | null; // managed temp directory for cleanup on remove/clear
  fileName: string;
  fileSize: number;
  formatLabel: string;
  category: DocumentCategory;
  converterUsed: InspectedDocument['converterUsed'];
  conversionStatus: 'ready' | 'error';
  conversionError?: string;
  conversionMissingEngine?: boolean;
  pageCount: number;
  isEncrypted: boolean;
  selected: boolean;
  // Strictly independent per-document print settings:
  copies: number;
  copiesPreset: '1' | '2' | '3' | 'custom';
  printSides: PrintSides;
  duplexBinding: DuplexBinding;
  printerName: string;
  pageMode: 'all' | 'custom';
  pageRange: string;
  paperSize: string;
  orientation: OrientationMode;
  // Optional per-page overrides (1-indexed page -> 'single' | 'duplex'); overrides printSides default
  pageSideMap?: Record<number, PrintSides>;
  thumbnails: string[];
  thumbStatus: 'loading' | 'ready' | 'error';
  lastJobId?: string;
  lastError?: string;
}

export interface ImageQueueItem {
  id: string;
  path: string;
  fileName: string;
  fileSize: number;
  width: number;
  height: number;
  format: string;
  detectedOrientation: 'portrait' | 'landscape' | 'square';
  hasAlpha?: boolean;
  thumbnailDataUrl: string;
  originalThumbnailDataUrl: string;
  enhanceMode: EnhanceMode;
  blackToWhiteThreshold?: number;
  enhancing?: boolean;
  cropRect?: NormalizedRect | null; // non-destructive normalized crop rect (0..1) on EXIF-oriented original
}

export interface ImagePrintSettings {
  printSides: PrintSides;
  duplexBinding: DuplexBinding;
  printerName: string;
  paperSize: string;
  paperWidthMm?: number;
  paperHeightMm?: number;
  orientation: OrientationMode;
  fitMode: FitMode;
  copies: number;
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
  pageRange: string;
  paperSize?: string;
  orientation?: OrientationMode;
  fitMode?: FitMode;
  allowFallbackToSimplex?: boolean;
  allowOfflineQueue?: boolean;
  forceDuplicate?: boolean;
  pageSideMap?: Record<string, PrintSides>;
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
  paperSize: string;
  paperWidthMm?: number;
  paperHeightMm?: number;
  orientation: OrientationMode;
  fitMode?: FitMode;
  enhanceModes?: EnhanceMode[];
  blackToWhiteThresholds?: number[];
  cropRects?: Array<NormalizedRect | null>;
  allowFallbackToSimplex?: boolean;
  allowOfflineQueue?: boolean;
  forceDuplicate?: boolean;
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

export interface EPointAPI {
  getAppInfo: () => Promise<AppInfo>;
  getLogoDataUrl: () => Promise<string | null>;
  exitApp: () => Promise<boolean>;
  getPathForFile: (file: File) => string;
  pickPdfs: () => Promise<InspectedPdf[]>;
  pickDocuments: (paperSize?: string) => Promise<InspectedDocument[]>;
  inspectDocuments: (paths: string[], paperSize?: string) => Promise<InspectedDocument[]>;
  getConversionEngineStatus: (forceRefresh?: boolean) => Promise<ConversionEngineStatus>;
  cleanupTempDir: (tempDir: string) => Promise<boolean>;
  pickImages: () => Promise<InspectedImage[]>;
  pickCardFiles: () => Promise<string[]>;
  pickSingleCardPdf: () => Promise<string | null>;
  pickSingleCardImage: () => Promise<string | null>;
  pickPanFiles: () => Promise<string[]>;
  pickSinglePanPdf: () => Promise<string | null>;
  pickAyushmanFiles: () => Promise<string[]>;
  pickSingleAyushmanPdf: () => Promise<string | null>;
  pickVoterFiles: () => Promise<string[]>;
  pickSingleVoterPdf: () => Promise<string | null>;
  inspectPdfs: (paths: string[]) => Promise<InspectedPdf[]>;
  inspectImages: (paths: string[]) => Promise<InspectedImage[]>;
  enhanceImagePreview: (
    filePath: string,
    mode: EnhanceMode,
    maxSide?: number,
    cropRect?: NormalizedRect | null,
    blackToWhiteThreshold?: number
  ) => Promise<{ path: string; mode: EnhanceMode; thumbnailDataUrl: string; width: number; height: number }>;
  exportProcessedImage: (
    filePath: string,
    mode: EnhanceMode,
    cropRect?: NormalizedRect | null,
    blackToWhiteThreshold?: number
  ) => Promise<{ saved: boolean; cancelled?: boolean; path?: string; byteSize?: number; width?: number; height?: number }>;
  readPdfBytes: (filePath: string) => Promise<Uint8Array>;
  listPrinters: () => Promise<{ printers: PrinterInfo[]; defaultPrinter: string }>;
  getPrinterCapabilities: (printerName: string) => Promise<Record<string, unknown>>;
  getSpoolerJobs: (printerNames?: string[]) => Promise<{ jobs: SpoolerJobInfo[] }>;
  submitPdfJob: (req: PdfPrintJobRequest) => Promise<SubmitResult>;
  submitPdfBatch: (requests: PdfPrintJobRequest[]) => Promise<BatchSubmitResult>;
  submitImageJob: (req: ImagePrintJobRequest) => Promise<SubmitResult>;
  submitPassportJob: (req: PassportPrintJobRequest) => Promise<SubmitResult>;
  submitAadhaarCardJob: (req: AadhaarPrintJobRequest) => Promise<SubmitResult>;
  exportAadhaarPdf: (req: AadhaarSheetRequest) => Promise<AadhaarExportResult>;
  exportAadhaarJpg: (req: AadhaarSheetRequest) => Promise<AadhaarExportResult>;
  submitPanCardJob: (req: PanPrintJobRequest) => Promise<SubmitResult>;
  exportPanPdf: (req: PanSheetRequest) => Promise<PanExportResult>;
  exportPanJpg: (req: PanSheetRequest) => Promise<PanExportResult>;
  submitAyushmanCardJob: (req: AyushmanPrintJobRequest) => Promise<SubmitResult>;
  exportAyushmanPdf: (req: AyushmanSheetRequest) => Promise<AyushmanExportResult>;
  exportAyushmanJpg: (req: AyushmanSheetRequest) => Promise<AyushmanExportResult>;
  submitVoterIdJob: (req: VoterPrintJobRequest) => Promise<SubmitResult>;
  exportVoterPdf: (req: VoterSheetRequest) => Promise<VoterExportResult>;
  exportVoterJpg: (req: VoterSheetRequest) => Promise<VoterExportResult>;
  loadPassportPreviewImage: (filePath: string, maxSide?: number) => Promise<PassportPreviewImageResult>;
  exportPassportSingleJpg: (req: PassportSingleExportRequest) => Promise<PassportExportResult>;
  exportPassportSheetPdf: (req: PassportSheetRequest) => Promise<PassportExportResult>;
  exportPassportSheetJpg: (req: PassportSheetRequest) => Promise<PassportExportResult>;
  exportPassportPanJpg: (req: PassportPanExportRequest) => Promise<PassportExportResult>;
  cancelJob: (jobId: string) => Promise<{ ok: boolean; message: string; job: PrintJobRecord | null }>;
  getQueue: () => Promise<PrintJobRecord[]>;
  refreshQueue: () => Promise<PrintJobRecord[]>;
  onQueueUpdated: (callback: (jobs: PrintJobRecord[]) => void) => () => void;
  listHistory: (filter?: HistoryFilter) => Promise<PrintJobRecord[]>;
  getHistoryItem: (id: string) => Promise<PrintJobRecord | null>;
  clearHistory: () => Promise<{ removed: number }>;
  exportHistoryCsv: (filter?: HistoryFilter) => Promise<{ saved: boolean; path: string | null; count: number }>;
  getDashboardStats: () => Promise<DashboardStats>;
  getSettings: () => Promise<AppSettings>;
  updateSettings: (partial: Partial<AppSettings>) => Promise<AppSettings>;
  getLicenseStatus: () => Promise<LicenseStatusInfo>;
  activateLicense: (keyOrToken: string, serverUrl?: string) => Promise<{ ok: boolean; status: LicenseStatusInfo; error?: string }>;
  verifyLicenseNow: () => Promise<{ ok: boolean; status: LicenseStatusInfo; error?: string }>;
  deactivateLicense: () => Promise<LicenseStatusInfo>;
  onLicenseUpdated: (callback: (status: LicenseStatusInfo) => void) => () => void;
  getTrialStatus: () => Promise<TrialAuthStatusInfo>;
  loginShop: (params: {
    email?: string;
    username?: string;
    password: string;
    serverUrl?: string;
  }) => Promise<{ ok: boolean; status: TrialAuthStatusInfo; error?: string }>;
  registerShop: (params: {
    fullName: string;
    email: string;
    password: string;
    serverUrl?: string;
  }) => Promise<{ ok: boolean; status: TrialAuthStatusInfo; message?: string; error?: string }>;
  verifyTrialNow: () => Promise<{ ok: boolean; status: TrialAuthStatusInfo; error?: string }>;
  logoutShop: () => Promise<TrialAuthStatusInfo>;
  reportUsageEvent: (
    eventType: string,
    module: string,
    status?: string,
    metadata?: Record<string, unknown>
  ) => Promise<boolean>;
  onTrialUpdated: (callback: (status: TrialAuthStatusInfo) => void) => () => void;
}

declare global {
  interface Window {
    epoint: EPointAPI;
  }
}
