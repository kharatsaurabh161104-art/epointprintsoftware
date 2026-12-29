import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type {
  AadhaarExportResult,
  AadhaarPrintJobRequest,
  AadhaarSheetRequest,
  AppInfo,
  AppSettings,
  AyushmanExportResult,
  AyushmanPrintJobRequest,
  AyushmanSheetRequest,
  BatchSubmitResult,
  ConversionEngineStatus,
  DashboardStats,
  EnhanceMode,
  HistoryFilter,
  ImagePrintJobRequest,
  InspectedDocument,
  InspectedImage,
  InspectedPdf,
  LicenseStatusInfo,
  NormalizedRect,
  PanExportResult,
  PanPrintJobRequest,
  PanSheetRequest,
  PassportExportResult,
  PassportPanExportRequest,
  PassportPreviewImageResult,
  PassportPrintJobRequest,
  PassportSheetRequest,
  PassportSingleExportRequest,
  PdfPrintJobRequest,
  PrinterInfo,
  PrintJobRecord,
  SpoolerJobInfo,
  SubmitResult,
  TrialAuthStatusInfo,
  VoterExportResult,
  VoterPrintJobRequest,
  VoterSheetRequest,
} from './types';

const api = {
  getAppInfo: (): Promise<AppInfo> => ipcRenderer.invoke('app:getInfo'),
  getLogoDataUrl: (): Promise<string | null> => ipcRenderer.invoke('app:getLogoDataUrl'),
  exitApp: (): Promise<boolean> => ipcRenderer.invoke('app:exit'),

  // Safe local path extraction for drag-and-drop File objects in sandboxed Electron
  getPathForFile: (file: File): string => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return '';
    }
  },

  pickPdfs: (): Promise<InspectedPdf[]> => ipcRenderer.invoke('dialog:pickPdfs'),
  pickDocuments: (paperSize?: string): Promise<InspectedDocument[]> =>
    ipcRenderer.invoke('dialog:pickDocuments', paperSize ?? 'A4'),
  inspectDocuments: (paths: string[], paperSize?: string): Promise<InspectedDocument[]> =>
    ipcRenderer.invoke('files:inspectDocuments', paths, paperSize ?? 'A4'),
  getConversionEngineStatus: (forceRefresh?: boolean): Promise<ConversionEngineStatus> =>
    ipcRenderer.invoke('docs:getEngineStatus', Boolean(forceRefresh)),
  cleanupTempDir: (tempDir: string): Promise<boolean> =>
    ipcRenderer.invoke('files:cleanupTempDir', tempDir),
  pickImages: (): Promise<InspectedImage[]> => ipcRenderer.invoke('dialog:pickImages'),
  pickCardFiles: (): Promise<string[]> => ipcRenderer.invoke('dialog:pickCardFiles'),
  pickSingleCardPdf: (): Promise<string | null> => ipcRenderer.invoke('dialog:pickSingleCardPdf'),
  pickSingleCardImage: (): Promise<string | null> => ipcRenderer.invoke('dialog:pickSingleCardImage'),
  pickPanFiles: (): Promise<string[]> => ipcRenderer.invoke('dialog:pickPanFiles'),
  pickSinglePanPdf: (): Promise<string | null> => ipcRenderer.invoke('dialog:pickSinglePanPdf'),
  pickAyushmanFiles: (): Promise<string[]> => ipcRenderer.invoke('dialog:pickAyushmanFiles'),
  pickSingleAyushmanPdf: (): Promise<string | null> => ipcRenderer.invoke('dialog:pickSingleAyushmanPdf'),
  pickVoterFiles: (): Promise<string[]> => ipcRenderer.invoke('dialog:pickVoterFiles'),
  pickSingleVoterPdf: (): Promise<string | null> => ipcRenderer.invoke('dialog:pickSingleVoterPdf'),
  inspectPdfs: (paths: string[]): Promise<InspectedPdf[]> => ipcRenderer.invoke('files:inspectPdfs', paths),
  inspectImages: (paths: string[]): Promise<InspectedImage[]> => ipcRenderer.invoke('files:inspectImages', paths),
  enhanceImagePreview: (
    filePath: string,
    mode: EnhanceMode,
    maxSide?: number,
    cropRect?: NormalizedRect | null,
    blackToWhiteThreshold?: number
  ): Promise<{ path: string; mode: EnhanceMode; thumbnailDataUrl: string; width: number; height: number }> =>
    ipcRenderer.invoke('files:enhanceImagePreview', filePath, mode, maxSide, cropRect ?? null, blackToWhiteThreshold),
  exportProcessedImage: (
    filePath: string,
    mode: EnhanceMode,
    cropRect?: NormalizedRect | null,
    blackToWhiteThreshold?: number
  ): Promise<{ saved: boolean; cancelled?: boolean; path?: string; byteSize?: number; width?: number; height?: number }> =>
    ipcRenderer.invoke('files:exportProcessedImage', filePath, mode, cropRect ?? null, blackToWhiteThreshold),
  readPdfBytes: (filePath: string): Promise<Uint8Array> => ipcRenderer.invoke('files:readPdfBytes', filePath),

  listPrinters: (): Promise<{ printers: PrinterInfo[]; defaultPrinter: string }> =>
    ipcRenderer.invoke('printers:list'),
  getPrinterCapabilities: (printerName: string): Promise<Record<string, unknown>> =>
    ipcRenderer.invoke('printers:capabilities', printerName),
  getSpoolerJobs: (printerNames?: string[]): Promise<{ jobs: SpoolerJobInfo[] }> =>
    ipcRenderer.invoke('printers:spoolerJobs', printerNames ?? []),

  submitPdfJob: (req: PdfPrintJobRequest): Promise<SubmitResult> =>
    ipcRenderer.invoke('print:submitPdfJob', req),
  submitPdfBatch: (requests: PdfPrintJobRequest[]): Promise<BatchSubmitResult> =>
    ipcRenderer.invoke('print:submitPdfBatch', requests),
  submitImageJob: (req: ImagePrintJobRequest): Promise<SubmitResult> =>
    ipcRenderer.invoke('print:submitImageJob', req),
  submitPassportJob: (req: PassportPrintJobRequest): Promise<SubmitResult> =>
    ipcRenderer.invoke('print:submitPassportJob', req),
  submitAadhaarCardJob: (req: AadhaarPrintJobRequest): Promise<SubmitResult> =>
    ipcRenderer.invoke('print:submitAadhaarCardJob', req),
  exportAadhaarPdf: (req: AadhaarSheetRequest): Promise<AadhaarExportResult> =>
    ipcRenderer.invoke('card:exportAadhaarPdf', req),
  exportAadhaarJpg: (req: AadhaarSheetRequest): Promise<AadhaarExportResult> =>
    ipcRenderer.invoke('card:exportAadhaarJpg', req),
  submitPanCardJob: (req: PanPrintJobRequest): Promise<SubmitResult> =>
    ipcRenderer.invoke('print:submitPanCardJob', req),
  exportPanPdf: (req: PanSheetRequest): Promise<PanExportResult> =>
    ipcRenderer.invoke('card:exportPanPdf', req),
  exportPanJpg: (req: PanSheetRequest): Promise<PanExportResult> =>
    ipcRenderer.invoke('card:exportPanJpg', req),
  submitAyushmanCardJob: (req: AyushmanPrintJobRequest): Promise<SubmitResult> =>
    ipcRenderer.invoke('print:submitAyushmanCardJob', req),
  exportAyushmanPdf: (req: AyushmanSheetRequest): Promise<AyushmanExportResult> =>
    ipcRenderer.invoke('card:exportAyushmanPdf', req),
  exportAyushmanJpg: (req: AyushmanSheetRequest): Promise<AyushmanExportResult> =>
    ipcRenderer.invoke('card:exportAyushmanJpg', req),
  submitVoterIdJob: (req: VoterPrintJobRequest): Promise<SubmitResult> =>
    ipcRenderer.invoke('print:submitVoterIdJob', req),
  exportVoterPdf: (req: VoterSheetRequest): Promise<VoterExportResult> =>
    ipcRenderer.invoke('card:exportVoterPdf', req),
  exportVoterJpg: (req: VoterSheetRequest): Promise<VoterExportResult> =>
    ipcRenderer.invoke('card:exportVoterJpg', req),
  loadPassportPreviewImage: (filePath: string, maxSide?: number): Promise<PassportPreviewImageResult> =>
    ipcRenderer.invoke('passport:loadPreviewImage', filePath, maxSide),
  exportPassportSingleJpg: (req: PassportSingleExportRequest): Promise<PassportExportResult> =>
    ipcRenderer.invoke('passport:exportSingleJpg', req),
  exportPassportSheetPdf: (req: PassportSheetRequest): Promise<PassportExportResult> =>
    ipcRenderer.invoke('passport:exportSheetPdf', req),
  exportPassportSheetJpg: (req: PassportSheetRequest): Promise<PassportExportResult> =>
    ipcRenderer.invoke('passport:exportSheetJpg', req),
  exportPassportPanJpg: (req: PassportPanExportRequest): Promise<PassportExportResult> =>
    ipcRenderer.invoke('passport:exportPanJpg', req),
  cancelJob: (jobId: string): Promise<{ ok: boolean; message: string; job: PrintJobRecord | null }> =>
    ipcRenderer.invoke('print:cancelJob', jobId),
  getQueue: (): Promise<PrintJobRecord[]> => ipcRenderer.invoke('print:getQueue'),
  refreshQueue: (): Promise<PrintJobRecord[]> => ipcRenderer.invoke('print:refreshQueue'),

  onQueueUpdated: (callback: (jobs: PrintJobRecord[]) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, jobs: PrintJobRecord[]) => {
      callback(jobs);
    };
    ipcRenderer.on('queue:updated', handler);
    return () => {
      ipcRenderer.removeListener('queue:updated', handler);
    };
  },

  listHistory: (filter?: HistoryFilter): Promise<PrintJobRecord[]> =>
    ipcRenderer.invoke('history:list', filter ?? {}),
  getHistoryItem: (id: string): Promise<PrintJobRecord | null> =>
    ipcRenderer.invoke('history:getById', id),
  clearHistory: (): Promise<{ removed: number }> => ipcRenderer.invoke('history:clear'),
  exportHistoryCsv: (filter?: HistoryFilter): Promise<{ saved: boolean; path: string | null; count: number }> =>
    ipcRenderer.invoke('history:exportCsv', filter ?? {}),

  getDashboardStats: (): Promise<DashboardStats> => ipcRenderer.invoke('dashboard:getStats'),
  getSettings: (): Promise<AppSettings> => ipcRenderer.invoke('settings:get'),
  updateSettings: (partial: Partial<AppSettings>): Promise<AppSettings> =>
    ipcRenderer.invoke('settings:update', partial),

  getLicenseStatus: (): Promise<LicenseStatusInfo> => ipcRenderer.invoke('license:getStatus'),
  activateLicense: (
    keyOrToken: string,
    serverUrl?: string
  ): Promise<{ ok: boolean; status: LicenseStatusInfo; error?: string }> =>
    ipcRenderer.invoke('license:activate', keyOrToken, serverUrl),
  verifyLicenseNow: (): Promise<{ ok: boolean; status: LicenseStatusInfo; error?: string }> =>
    ipcRenderer.invoke('license:verifyNow'),
  deactivateLicense: (): Promise<LicenseStatusInfo> => ipcRenderer.invoke('license:deactivate'),
  onLicenseUpdated: (callback: (status: LicenseStatusInfo) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, status: LicenseStatusInfo) => {
      callback(status);
    };
    ipcRenderer.on('license:updated', handler);
    return () => {
      ipcRenderer.removeListener('license:updated', handler);
    };
  },

  getTrialStatus: (): Promise<TrialAuthStatusInfo> => ipcRenderer.invoke('trial:getStatus'),
  loginShop: (params: {
    email?: string;
    username?: string;
    password: string;
    serverUrl?: string;
  }): Promise<{ ok: boolean; status: TrialAuthStatusInfo; error?: string }> =>
    ipcRenderer.invoke('trial:login', params),
  registerShop: (params: {
    fullName: string;
    email: string;
    password: string;
    serverUrl?: string;
  }): Promise<{ ok: boolean; status: TrialAuthStatusInfo; message?: string; error?: string }> =>
    ipcRenderer.invoke('trial:register', params),
  verifyTrialNow: (): Promise<{ ok: boolean; status: TrialAuthStatusInfo; error?: string }> =>
    ipcRenderer.invoke('trial:verifyNow'),
  logoutShop: (): Promise<TrialAuthStatusInfo> => ipcRenderer.invoke('trial:logout'),
  reportUsageEvent: (
    eventType: string,
    module: string,
    status?: string,
    metadata?: Record<string, unknown>
  ): Promise<boolean> => ipcRenderer.invoke('trial:reportEvent', eventType, module, status ?? 'ok', metadata),
  onTrialUpdated: (callback: (status: TrialAuthStatusInfo) => void): (() => void) => {
    const handler = (_event: Electron.IpcRendererEvent, status: TrialAuthStatusInfo) => {
      callback(status);
    };
    ipcRenderer.on('trial:updated', handler);
    return () => {
      ipcRenderer.removeListener('trial:updated', handler);
    };
  },
};

contextBridge.exposeInMainWorld('epoint', api);

export type EPointAPI = typeof api;
