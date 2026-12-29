import fs from 'fs';
import path from 'path';
import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import {
  AppInfo,
  type AadhaarExportResult,
  type AyushmanExportResult,
  type PanExportResult,
  type PassportExportResult,
  type VoterExportResult,
} from '../types';
import { getDbPath } from '../database/db';
import {
  clearHistory,
  getDashboardStats,
  getJobById,
  getSettings,
  listHistory,
  listQueueJobs,
  updateSettings,
} from '../database/repositories';
import { buildAadhaarSheetJpgs, buildAadhaarSheetPdfBytes } from '../services/aadhaarService';
import { buildAyushmanIndividualJpgs, buildAyushmanSheetPdfBytes } from '../services/ayushmanService';
import { buildVoterIndividualJpgs, buildVoterSheetPdfBytes } from '../services/voterService';
import { buildPanIndividualJpgs, buildPanSheetPdfBytes } from '../services/panService';
import {
  getConversionEngineStatus,
  inspectAndConvertDocuments,
} from '../services/documentConverterService';
import { cleanupTempPath } from '../services/fileService';
import { inspectImages } from '../services/imageService';
import { exportProcessedImage, previewEnhancedImage } from '../services/docEnhanceService';
import {
  activateLicense,
  assertLicenseActiveForNewJob,
  deactivateLocalLicense,
  getLicenseStatus,
  verifyLicenseNow,
} from '../services/licenseService';
import {
  buildPassportSheetJpgs,
  buildPassportSheetPdfBytes,
  loadPassportPreviewImage,
  makeExportFailure,
  renderPanCardJpg,
  renderSinglePassportJpg,
} from '../services/passportService';
import { PAN_SIZE_SPECS, PASSPORT_SIZE_SPECS } from '../services/passportLayout';
import { inspectPdfs } from '../services/pdfService';
import {
  getPrinterCapabilities,
  getSpoolerJobs,
  isHelperAvailable,
  listWindowsPrinters,
  pingHelper,
  resolveHelperPath,
} from '../services/printHelperService';
import { printQueueManager } from '../services/printQueueManager';
import {
  assertTrialAuthorizedForNewJob,
  getTrialAuthStatus,
  loginShop,
  logoutShop,
  recordUsageEvent,
  registerShop,
  verifyTrialNow,
  type TrialModuleId,
} from '../services/trialAuthService';
import {
  assertNonEmptyString,
  assertStringArray,
  validateAadhaarPrintJobRequest,
  validateAadhaarSheetRequest,
  validateAyushmanPrintJobRequest,
  validateAyushmanSheetRequest,
  validateEnhanceMode,
  validateHistoryFilter,
  validateImageJobRequest,
  validateOptionalCropRect,
  validateOptionalThreshold,
  validatePanPrintJobRequest,
  validatePanSheetRequest,
  validatePassportPanExportRequest,
  validatePassportPrintJobRequest,
  validatePassportSheetRequest,
  validatePassportSingleExportRequest,
  validatePdfBatchRequest,
  validatePdfJobRequest,
  validateSettingsPartial,
  validateVoterPrintJobRequest,
  validateVoterSheetRequest,
} from './validators';

let cachedLogoDataUrl: string | null = null;

function resolveLogoPath(): string | null {
  const candidates = [
    path.join(process.resourcesPath || '', 'assets', 'logo.png'),
    path.join(app.getAppPath(), 'assets', 'logo.png'),
    path.join(app.getAppPath(), 'LOGO.png'),
    path.join(process.cwd(), 'assets', 'logo.png'),
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  return null;
}

function getLogoDataUrl(): string | null {
  if (cachedLogoDataUrl) return cachedLogoDataUrl;
  const logoPath = resolveLogoPath();
  if (!logoPath) return null;
  const bytes = fs.readFileSync(logoPath);
  cachedLogoDataUrl = `data:image/png;base64,${bytes.toString('base64')}`;
  return cachedLogoDataUrl;
}

function csvEscape(v: unknown): string {
  const s = String(v ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function registerIpcHandlers(): void {
  ipcMain.handle('license:getStatus', async () => {
    return getLicenseStatus();
  });

  ipcMain.handle('license:activate', async (_event, rawKeyOrToken: unknown, rawServerUrl?: unknown) => {
    const keyOrToken = typeof rawKeyOrToken === 'string' ? rawKeyOrToken.trim().slice(0, 4000) : '';
    const serverUrl = typeof rawServerUrl === 'string' ? rawServerUrl.trim().slice(0, 500) : undefined;
    return activateLicense(keyOrToken, serverUrl);
  });

  ipcMain.handle('license:verifyNow', async () => {
    return verifyLicenseNow();
  });

  ipcMain.handle('license:deactivate', async () => {
    return deactivateLocalLicense();
  });

  // ── 15-Day Testing Shop Auth & Usage Telemetry (separate from commercial licensing) ──
  ipcMain.handle('trial:getStatus', async () => {
    return getTrialAuthStatus();
  });

  ipcMain.handle('trial:login', async (_event, rawParams: unknown) => {
    const obj = (rawParams && typeof rawParams === 'object' ? rawParams : {}) as Record<string, unknown>;
    const email = typeof obj.email === 'string' ? obj.email.trim().slice(0, 120) : '';
    const username = typeof obj.username === 'string' ? obj.username.trim().slice(0, 120) : '';
    const password = typeof obj.password === 'string' ? obj.password.slice(0, 128) : '';
    const serverUrl = typeof obj.serverUrl === 'string' ? obj.serverUrl.trim().slice(0, 500) : undefined;
    return loginShop({ email: email || undefined, username: username || undefined, password, serverUrl });
  });

  ipcMain.handle('trial:register', async (_event, rawParams: unknown) => {
    const obj = (rawParams && typeof rawParams === 'object' ? rawParams : {}) as Record<string, unknown>;
    const fullName = typeof obj.fullName === 'string' ? obj.fullName.trim().slice(0, 100) : '';
    const email = typeof obj.email === 'string' ? obj.email.trim().slice(0, 120) : '';
    const password = typeof obj.password === 'string' ? obj.password.slice(0, 128) : '';
    const serverUrl = typeof obj.serverUrl === 'string' ? obj.serverUrl.trim().slice(0, 500) : undefined;
    return registerShop({ fullName, email, password, serverUrl });
  });

  ipcMain.handle('trial:verifyNow', async () => {
    return verifyTrialNow();
  });

  ipcMain.handle('trial:logout', async () => {
    return logoutShop();
  });

  ipcMain.handle(
    'trial:reportEvent',
    async (_event, rawEventType: unknown, rawModule: unknown, rawStatus?: unknown, rawMeta?: unknown) => {
      const allowedModules = new Set<TrialModuleId>(['document', 'image', 'passport', 'aadhaar', 'pan', 'ayushman', 'voter', 'general']);
      const eventType = typeof rawEventType === 'string' ? rawEventType.slice(0, 48) : '';
      const mod = typeof rawModule === 'string' && allowedModules.has(rawModule as TrialModuleId) ? (rawModule as TrialModuleId) : 'general';
      const status = typeof rawStatus === 'string' ? rawStatus.slice(0, 24) : 'ok';
      const meta = rawMeta && typeof rawMeta === 'object' ? (rawMeta as Record<string, unknown>) : undefined;
      recordUsageEvent(eventType, mod, status, meta);
      return true;
    }
  );

  ipcMain.handle('app:getInfo', async (): Promise<AppInfo> => {
    let helperInfo: Record<string, unknown> | undefined;
    const available = isHelperAvailable();
    if (available) {
      try {
        helperInfo = await pingHelper();
      } catch {
        helperInfo = undefined;
      }
    }
    return {
      name: 'ePoint Smart Print Portal',
      tagline: 'One Platform. Every Service.',
      version: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      electronVersion: process.versions.electron,
      nodeVersion: process.versions.node,
      userDataPath: app.getPath('userData'),
      dbPath: getDbPath(),
      helperPath: resolveHelperPath(),
      helperAvailable: available,
      helperInfo,
    };
  });

  ipcMain.handle('app:getLogoDataUrl', async (): Promise<string | null> => {
    return getLogoDataUrl();
  });

  ipcMain.handle('app:exit', async () => {
    app.quit();
    return true;
  });

  ipcMain.handle('dialog:pickPdfs', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.OpenDialogOptions = {
      title: 'Select PDF Documents to Print',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'PDF Documents', extensions: ['pdf'] }],
    };
    const res = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    if (res.canceled || res.filePaths.length === 0) return [];
    return inspectPdfs(res.filePaths);
  });

  ipcMain.handle('dialog:pickImages', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.OpenDialogOptions = {
      title: 'Select Images to Print',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Images (JPG, JPEG, PNG)', extensions: ['jpg', 'jpeg', 'png'] }],
    };
    const res = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    if (res.canceled || res.filePaths.length === 0) return [];
    return inspectImages(res.filePaths);
  });

  ipcMain.handle('files:inspectPdfs', async (_event, rawPaths: unknown) => {
    const paths = assertStringArray(rawPaths, 'filePaths', 200);
    return inspectPdfs(paths);
  });

  ipcMain.handle('docs:getEngineStatus', async (_event, rawForce?: unknown) => {
    return getConversionEngineStatus(Boolean(rawForce));
  });

  ipcMain.handle('dialog:pickDocuments', async (event, rawPaperSize?: unknown) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.OpenDialogOptions = {
      title: 'Select Documents to Print (PDF, Office, Images, TXT)',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: 'All Supported Documents',
          extensions: ['pdf', 'doc', 'docx', 'ppt', 'pptx', 'xls', 'xlsx', 'jpg', 'jpeg', 'png', 'bmp', 'tif', 'tiff', 'txt'],
        },
        { name: 'PDF Documents', extensions: ['pdf'] },
        { name: 'Microsoft Word', extensions: ['doc', 'docx'] },
        { name: 'Microsoft PowerPoint', extensions: ['ppt', 'pptx'] },
        { name: 'Microsoft Excel', extensions: ['xls', 'xlsx'] },
        { name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'bmp', 'tif', 'tiff'] },
        { name: 'Plain Text', extensions: ['txt'] },
      ],
    };
    const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (res.canceled || res.filePaths.length === 0) return [];
    const paperSize = typeof rawPaperSize === 'string' && rawPaperSize.trim() ? rawPaperSize.trim().slice(0, 32) : 'A4';
    return inspectAndConvertDocuments(res.filePaths, paperSize);
  });

  ipcMain.handle('files:inspectDocuments', async (_event, rawPaths: unknown, rawPaperSize?: unknown) => {
    const paths = assertStringArray(rawPaths, 'filePaths', 200);
    const paperSize = typeof rawPaperSize === 'string' && rawPaperSize.trim() ? rawPaperSize.trim().slice(0, 32) : 'A4';
    return inspectAndConvertDocuments(paths, paperSize);
  });

  ipcMain.handle('files:cleanupTempDir', async (_event, rawDir: unknown) => {
    if (typeof rawDir === 'string' && rawDir.trim()) {
      cleanupTempPath(rawDir.trim());
      return true;
    }
    return false;
  });

  ipcMain.handle('files:inspectImages', async (_event, rawPaths: unknown) => {
    const paths = assertStringArray(rawPaths, 'filePaths', 500);
    return inspectImages(paths);
  });

  ipcMain.handle(
    'files:enhanceImagePreview',
    async (_event, rawPath: unknown, rawMode: unknown, rawMaxSide?: unknown, rawCropRect?: unknown, rawThreshold?: unknown) => {
      const filePath = assertNonEmptyString(rawPath, 'filePath', 2000);
      const mode = validateEnhanceMode(rawMode);
      const maxSide =
        rawMaxSide !== undefined && Number.isFinite(Number(rawMaxSide))
          ? Math.max(120, Math.min(1800, Math.round(Number(rawMaxSide))))
          : 440;
      const cropRect = validateOptionalCropRect(rawCropRect);
      const threshold = validateOptionalThreshold(rawThreshold);
      return previewEnhancedImage(filePath, mode, maxSide, cropRect, threshold);
    }
  );

  ipcMain.handle(
    'files:exportProcessedImage',
    async (event, rawPath: unknown, rawMode: unknown, rawCropRect?: unknown, rawThreshold?: unknown) => {
      assertLicenseActiveForNewJob();
      assertTrialAuthorizedForNewJob();
      const filePath = assertNonEmptyString(rawPath, 'filePath', 2000);
      const mode = validateEnhanceMode(rawMode);
      const cropRect = validateOptionalCropRect(rawCropRect);
      const threshold = validateOptionalThreshold(rawThreshold);
      const out = await exportProcessedImage(filePath, mode, cropRect, threshold);
      const ext = out.format === 'png' ? 'png' : 'jpg';
      const baseName = path.parse(filePath).name.replace(/[^\w.-]+/g, '_');
      const win = BrowserWindow.fromWebContents(event.sender);
      const saveOpts: Electron.SaveDialogOptions = {
        title: `Save Processed Image (${out.width}×${out.height} px)`,
        defaultPath: `ePoint-${baseName}-edited.${ext}`,
        filters:
          out.format === 'png'
            ? [{ name: 'PNG Image (Lossless)', extensions: ['png'] }]
            : [{ name: 'JPEG Image (Max Quality)', extensions: ['jpg', 'jpeg'] }],
      };
      const res = win ? await dialog.showSaveDialog(win, saveOpts) : await dialog.showSaveDialog(saveOpts);
      if (res.canceled || !res.filePath) {
        return { saved: false, cancelled: true };
      }
      await fs.promises.writeFile(res.filePath, out.buffer);
      recordUsageEvent('image_exported', 'image', 'ok', {
        imagesCount: 1,
        scanMode: mode,
        enhancementUsed: mode !== 'original' || Boolean(cropRect),
        exportType: out.format === 'png' ? 'png' : 'jpg',
      });
      return {
        saved: true,
        path: res.filePath,
        byteSize: out.buffer.length,
        width: out.width,
        height: out.height,
      };
    }
  );

  ipcMain.handle('files:readPdfBytes', async (_event, rawPath: unknown) => {
    const filePath = assertNonEmptyString(rawPath, 'filePath', 2000);
    const resolved = path.resolve(filePath);
    if (path.extname(resolved).toLowerCase() !== '.pdf') {
      throw new Error('Only PDF files can be previewed.');
    }
    const stat = await fs.promises.stat(resolved);
    if (!stat.isFile() || stat.size > 250 * 1024 * 1024) {
      throw new Error('PDF file cannot be read for preview (missing or exceeds 250 MB).');
    }
    const buf = await fs.promises.readFile(resolved);
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  });

  ipcMain.handle('printers:list', async () => {
    return listWindowsPrinters();
  });

  ipcMain.handle('printers:capabilities', async (_event, rawName: unknown) => {
    const printerName = assertNonEmptyString(rawName, 'printerName', 300);
    return getPrinterCapabilities(printerName);
  });

  ipcMain.handle('printers:spoolerJobs', async (_event, rawNames: unknown) => {
    const names = Array.isArray(rawNames)
      ? rawNames.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      : [];
    return getSpoolerJobs(names);
  });

  ipcMain.handle('print:submitPdfJob', async (_event, rawReq: unknown) => {
    assertLicenseActiveForNewJob();
    assertTrialAuthorizedForNewJob();
    const req = validatePdfJobRequest(rawReq);
    return printQueueManager.submitPdfJob(req);
  });

  ipcMain.handle('print:submitPdfBatch', async (_event, rawBatch: unknown) => {
    assertLicenseActiveForNewJob();
    assertTrialAuthorizedForNewJob();
    const requests = validatePdfBatchRequest(rawBatch);
    return printQueueManager.submitPdfBatch(requests);
  });

  ipcMain.handle('print:submitImageJob', async (_event, rawReq: unknown) => {
    assertLicenseActiveForNewJob();
    assertTrialAuthorizedForNewJob();
    const req = validateImageJobRequest(rawReq);
    return printQueueManager.submitImageJob(req);
  });

  ipcMain.handle('print:submitPassportJob', async (_event, rawReq: unknown) => {
    assertLicenseActiveForNewJob();
    assertTrialAuthorizedForNewJob();
    const req = validatePassportPrintJobRequest(rawReq);
    return printQueueManager.submitPassportJob(req);
  });

  ipcMain.handle('print:submitAadhaarCardJob', async (_event, rawReq: unknown) => {
    assertLicenseActiveForNewJob();
    assertTrialAuthorizedForNewJob();
    const req = validateAadhaarPrintJobRequest(rawReq);
    return printQueueManager.submitAadhaarCardJob(req);
  });

  ipcMain.handle('print:submitPanCardJob', async (_event, rawReq: unknown) => {
    assertLicenseActiveForNewJob();
    assertTrialAuthorizedForNewJob();
    const req = validatePanPrintJobRequest(rawReq);
    return printQueueManager.submitPanCardJob(req);
  });

  ipcMain.handle('print:submitAyushmanCardJob', async (_event, rawReq: unknown) => {
    assertLicenseActiveForNewJob();
    assertTrialAuthorizedForNewJob();
    const req = validateAyushmanPrintJobRequest(rawReq);
    return printQueueManager.submitAyushmanCardJob(req);
  });

  ipcMain.handle('dialog:pickAyushmanFiles', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.OpenDialogOptions = {
      title: 'Select Ayushman Card PDF or Images (JPG, PNG)',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'PDF & Images', extensions: ['pdf', 'jpg', 'jpeg', 'png'] },
        { name: 'PDF Documents', extensions: ['pdf'] },
        { name: 'Images (JPG, JPEG, PNG)', extensions: ['jpg', 'jpeg', 'png'] },
      ],
    };
    const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (res.canceled || res.filePaths.length === 0) return [];
    return res.filePaths;
  });

  ipcMain.handle('dialog:pickSingleAyushmanPdf', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.OpenDialogOptions = {
      title: 'Select Replacement Ayushman PDF',
      properties: ['openFile'],
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    };
    const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('card:exportAyushmanPdf', async (event, rawReq: unknown): Promise<AyushmanExportResult> => {
    assertLicenseActiveForNewJob();
    assertTrialAuthorizedForNewJob();
    const req = validateAyushmanSheetRequest(rawReq);
    const settings = getSettings();
    const win = BrowserWindow.fromWebContents(event.sender);
    const saveOpts: Electron.SaveDialogOptions = {
      title: `Save Ayushman Card Print PDF (${req.paperSize})`,
      defaultPath: `ePoint-Ayushman-Cards-${req.paperSize}.pdf`,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    };
    const res = win ? await dialog.showSaveDialog(win, saveOpts) : await dialog.showSaveDialog(saveOpts);
    if (res.canceled || !res.filePath) {
      return { saved: false, cancelled: true, paths: [], byteSizes: [], pages: 0, cardCount: 0 };
    }
    const built = await buildAyushmanSheetPdfBytes({ ...req, printQuality: req.printQuality ?? settings.printQuality });
    await fs.promises.writeFile(res.filePath, built.pdfBytes);
    recordUsageEvent('card_sheet_exported', 'ayushman', 'ok', {
      cardCategory: 'ayushman',
      cardsCount: built.layout.cardCount,
      sheetsCount: built.layout.pageCount,
      paperSize: req.paperSize,
      exportType: 'pdf',
    });
    return {
      saved: true,
      paths: [res.filePath],
      byteSizes: [built.pdfBytes.byteLength],
      pages: built.layout.pageCount,
      cardCount: built.layout.cardCount,
      dpi: built.dpi,
      warnings: built.warnings,
    };
  });

  ipcMain.handle('card:exportAyushmanJpg', async (event, rawReq: unknown): Promise<AyushmanExportResult> => {
    assertLicenseActiveForNewJob();
    assertTrialAuthorizedForNewJob();
    const req = validateAyushmanSheetRequest(rawReq);
    const settings = getSettings();
    const built = await buildAyushmanIndividualJpgs({ ...req, printQuality: req.printQuality ?? settings.printQuality });
    const win = BrowserWindow.fromWebContents(event.sender);

    if (built.files.length === 1) {
      const saveOpts: Electron.SaveDialogOptions = {
        title: `Save Ayushman Card Image (${built.dpi} DPI)`,
        defaultPath: built.files[0].suggestedName,
        filters: [{ name: 'JPEG Image', extensions: ['jpg', 'jpeg'] }],
      };
      const res = win ? await dialog.showSaveDialog(win, saveOpts) : await dialog.showSaveDialog(saveOpts);
      if (res.canceled || !res.filePath) {
        return { saved: false, cancelled: true, paths: [], byteSizes: [], pages: 0, cardCount: 0 };
      }
      await fs.promises.writeFile(res.filePath, built.files[0].buffer);
      return {
        saved: true,
        paths: [res.filePath],
        byteSizes: [built.files[0].buffer.length],
        pages: 1,
        cardCount: built.cardCount,
        widthPx: built.files[0].widthPx,
        heightPx: built.files[0].heightPx,
        dpi: built.dpi,
        warnings: built.warnings,
      };
    }

    const folderOpts: Electron.OpenDialogOptions = {
      title: `Select Folder for ${built.files.length} Cropped Ayushman Card JPG Images`,
      properties: ['openDirectory', 'createDirectory'],
    };
    const res = win ? await dialog.showOpenDialog(win, folderOpts) : await dialog.showOpenDialog(folderOpts);
    if (res.canceled || res.filePaths.length === 0) {
      return { saved: false, cancelled: true, paths: [], byteSizes: [], pages: 0, cardCount: 0 };
    }

    const outDir = res.filePaths[0];
    const paths: string[] = [];
    const byteSizes: number[] = [];
    for (const f of built.files) {
      const fullPath = path.join(outDir, f.suggestedName);
      await fs.promises.writeFile(fullPath, f.buffer);
      paths.push(fullPath);
      byteSizes.push(f.buffer.length);
    }

    return {
      saved: true,
      paths,
      byteSizes,
      pages: built.files.length,
      cardCount: built.cardCount,
      widthPx: built.files[0].widthPx,
      heightPx: built.files[0].heightPx,
      dpi: built.dpi,
      warnings: built.warnings,
    };
  });

  ipcMain.handle('dialog:pickPanFiles', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.OpenDialogOptions = {
      title: 'Select NSDL e-PAN PDF or Card Images (JPG, PNG)',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'PDF & Images', extensions: ['pdf', 'jpg', 'jpeg', 'png'] },
        { name: 'PDF Documents', extensions: ['pdf'] },
        { name: 'Images (JPG, JPEG, PNG)', extensions: ['jpg', 'jpeg', 'png'] },
      ],
    };
    const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (res.canceled || res.filePaths.length === 0) return [];
    return res.filePaths;
  });

  ipcMain.handle('dialog:pickSinglePanPdf', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.OpenDialogOptions = {
      title: 'Select Replacement PAN PDF',
      properties: ['openFile'],
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    };
    const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('card:exportPanPdf', async (event, rawReq: unknown): Promise<PanExportResult> => {
    assertLicenseActiveForNewJob();
    assertTrialAuthorizedForNewJob();
    const req = validatePanSheetRequest(rawReq);
    const settings = getSettings();
    const win = BrowserWindow.fromWebContents(event.sender);
    const saveOpts: Electron.SaveDialogOptions = {
      title: `Save PAN Card Print PDF (${req.paperSize})`,
      defaultPath: `ePoint-PAN-Cards-${req.paperSize}.pdf`,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    };
    const res = win ? await dialog.showSaveDialog(win, saveOpts) : await dialog.showSaveDialog(saveOpts);
    if (res.canceled || !res.filePath) {
      return { saved: false, cancelled: true, paths: [], byteSizes: [], pages: 0, cardCount: 0 };
    }
    const built = await buildPanSheetPdfBytes({ ...req, printQuality: req.printQuality ?? settings.printQuality });
    await fs.promises.writeFile(res.filePath, built.pdfBytes);
    recordUsageEvent('card_sheet_exported', 'pan', 'ok', {
      cardCategory: 'pan',
      cardsCount: built.layout.cardCount,
      sheetsCount: built.layout.pageCount,
      paperSize: req.paperSize,
      exportType: 'pdf',
    });
    return {
      saved: true,
      paths: [res.filePath],
      byteSizes: [built.pdfBytes.byteLength],
      pages: built.layout.pageCount,
      cardCount: built.layout.cardCount,
      dpi: built.dpi,
      warnings: built.warnings,
    };
  });

  ipcMain.handle('card:exportPanJpg', async (event, rawReq: unknown): Promise<PanExportResult> => {
    assertLicenseActiveForNewJob();
    assertTrialAuthorizedForNewJob();
    const req = validatePanSheetRequest(rawReq);
    const settings = getSettings();
    const built = await buildPanIndividualJpgs({ ...req, printQuality: req.printQuality ?? settings.printQuality });
    const win = BrowserWindow.fromWebContents(event.sender);

    if (built.files.length === 1) {
      const saveOpts: Electron.SaveDialogOptions = {
        title: `Save PAN Card Image (${built.dpi} DPI)`,
        defaultPath: built.files[0].suggestedName,
        filters: [{ name: 'JPEG Image', extensions: ['jpg', 'jpeg'] }],
      };
      const res = win ? await dialog.showSaveDialog(win, saveOpts) : await dialog.showSaveDialog(saveOpts);
      if (res.canceled || !res.filePath) {
        return { saved: false, cancelled: true, paths: [], byteSizes: [], pages: 0, cardCount: 0 };
      }
      await fs.promises.writeFile(res.filePath, built.files[0].buffer);
      return {
        saved: true,
        paths: [res.filePath],
        byteSizes: [built.files[0].buffer.length],
        pages: 1,
        cardCount: built.cardCount,
        widthPx: built.files[0].widthPx,
        heightPx: built.files[0].heightPx,
        dpi: built.dpi,
        warnings: built.warnings,
      };
    }

    const folderOpts: Electron.OpenDialogOptions = {
      title: `Select Folder for ${built.files.length} Cropped PAN Card JPG Images`,
      properties: ['openDirectory', 'createDirectory'],
    };
    const res = win ? await dialog.showOpenDialog(win, folderOpts) : await dialog.showOpenDialog(folderOpts);
    if (res.canceled || res.filePaths.length === 0) {
      return { saved: false, cancelled: true, paths: [], byteSizes: [], pages: 0, cardCount: 0 };
    }

    const outDir = res.filePaths[0];
    const paths: string[] = [];
    const byteSizes: number[] = [];
    for (const f of built.files) {
      const fullPath = path.join(outDir, f.suggestedName);
      await fs.promises.writeFile(fullPath, f.buffer);
      paths.push(fullPath);
      byteSizes.push(f.buffer.length);
    }

    return {
      saved: true,
      paths,
      byteSizes,
      pages: built.files.length,
      cardCount: built.cardCount,
      widthPx: built.files[0].widthPx,
      heightPx: built.files[0].heightPx,
      dpi: built.dpi,
      warnings: built.warnings,
    };
  });

  ipcMain.handle('print:submitVoterIdJob', async (_event, rawReq: unknown) => {
    assertLicenseActiveForNewJob();
    assertTrialAuthorizedForNewJob();
    const req = validateVoterPrintJobRequest(rawReq);
    return printQueueManager.submitVoterIdJob(req);
  });

  ipcMain.handle('dialog:pickVoterFiles', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.OpenDialogOptions = {
      title: 'Select e-EPIC Voter ID PDF or Card Images (JPG, PNG)',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'PDF & Images', extensions: ['pdf', 'jpg', 'jpeg', 'png'] },
        { name: 'PDF Documents', extensions: ['pdf'] },
        { name: 'Images (JPG, JPEG, PNG)', extensions: ['jpg', 'jpeg', 'png'] },
      ],
    };
    const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (res.canceled || res.filePaths.length === 0) return [];
    return res.filePaths;
  });

  ipcMain.handle('dialog:pickSingleVoterPdf', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.OpenDialogOptions = {
      title: 'Select Replacement Voter ID PDF',
      properties: ['openFile'],
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    };
    const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('card:exportVoterPdf', async (event, rawReq: unknown): Promise<VoterExportResult> => {
    assertLicenseActiveForNewJob();
    assertTrialAuthorizedForNewJob();
    const req = validateVoterSheetRequest(rawReq);
    const settings = getSettings();
    const win = BrowserWindow.fromWebContents(event.sender);
    const saveOpts: Electron.SaveDialogOptions = {
      title: `Save Voter ID Card Print PDF (${req.paperSize})`,
      defaultPath: `ePoint-Voter-ID-Cards-${req.paperSize}.pdf`,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    };
    const res = win ? await dialog.showSaveDialog(win, saveOpts) : await dialog.showSaveDialog(saveOpts);
    if (res.canceled || !res.filePath) {
      return { saved: false, cancelled: true, paths: [], byteSizes: [], pages: 0, cardCount: 0 };
    }
    const built = await buildVoterSheetPdfBytes({ ...req, printQuality: req.printQuality ?? settings.printQuality });
    await fs.promises.writeFile(res.filePath, built.pdfBytes);
    recordUsageEvent('card_sheet_exported', 'voter', 'ok', {
      cardCategory: 'voter',
      cardsCount: built.layout.cardCount,
      sheetsCount: built.layout.pageCount,
      paperSize: req.paperSize,
      exportType: 'pdf',
    });
    return {
      saved: true,
      paths: [res.filePath],
      byteSizes: [built.pdfBytes.byteLength],
      pages: built.layout.pageCount,
      cardCount: built.layout.cardCount,
      dpi: built.dpi,
      warnings: built.warnings,
    };
  });

  ipcMain.handle('card:exportVoterJpg', async (event, rawReq: unknown): Promise<VoterExportResult> => {
    assertLicenseActiveForNewJob();
    assertTrialAuthorizedForNewJob();
    const req = validateVoterSheetRequest(rawReq);
    const settings = getSettings();
    const built = await buildVoterIndividualJpgs({ ...req, printQuality: req.printQuality ?? settings.printQuality });
    const win = BrowserWindow.fromWebContents(event.sender);

    if (built.files.length === 1) {
      const saveOpts: Electron.SaveDialogOptions = {
        title: `Save Voter ID Card Image (${built.dpi} DPI)`,
        defaultPath: built.files[0].suggestedName,
        filters: [{ name: 'JPEG Image', extensions: ['jpg', 'jpeg'] }],
      };
      const res = win ? await dialog.showSaveDialog(win, saveOpts) : await dialog.showSaveDialog(saveOpts);
      if (res.canceled || !res.filePath) {
        return { saved: false, cancelled: true, paths: [], byteSizes: [], pages: 0, cardCount: 0 };
      }
      await fs.promises.writeFile(res.filePath, built.files[0].buffer);
      return {
        saved: true,
        paths: [res.filePath],
        byteSizes: [built.files[0].buffer.length],
        pages: 1,
        cardCount: built.cardCount,
        widthPx: built.files[0].widthPx,
        heightPx: built.files[0].heightPx,
        dpi: built.dpi,
        warnings: built.warnings,
      };
    }

    const folderOpts: Electron.OpenDialogOptions = {
      title: `Select Folder for ${built.files.length} Cropped Voter ID Card JPG Images`,
      properties: ['openDirectory', 'createDirectory'],
    };
    const res = win ? await dialog.showOpenDialog(win, folderOpts) : await dialog.showOpenDialog(folderOpts);
    if (res.canceled || res.filePaths.length === 0) {
      return { saved: false, cancelled: true, paths: [], byteSizes: [], pages: 0, cardCount: 0 };
    }

    const outDir = res.filePaths[0];
    const paths: string[] = [];
    const byteSizes: number[] = [];
    for (const f of built.files) {
      const fullPath = path.join(outDir, f.suggestedName);
      await fs.promises.writeFile(fullPath, f.buffer);
      paths.push(fullPath);
      byteSizes.push(f.buffer.length);
    }

    return {
      saved: true,
      paths,
      byteSizes,
      pages: built.files.length,
      cardCount: built.cardCount,
      widthPx: built.files[0].widthPx,
      heightPx: built.files[0].heightPx,
      dpi: built.dpi,
      warnings: built.warnings,
    };
  });

  ipcMain.handle('dialog:pickCardFiles', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.OpenDialogOptions = {
      title: 'Select Aadhaar Card PDF or Images (JPG, PNG)',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'PDF & Images', extensions: ['pdf', 'jpg', 'jpeg', 'png'] },
        { name: 'PDF Documents', extensions: ['pdf'] },
        { name: 'Images (JPG, JPEG, PNG)', extensions: ['jpg', 'jpeg', 'png'] },
      ],
    };
    const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (res.canceled || res.filePaths.length === 0) return [];
    return res.filePaths;
  });

  ipcMain.handle('dialog:pickSingleCardPdf', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.OpenDialogOptions = {
      title: 'Select Replacement Aadhaar PDF',
      properties: ['openFile'],
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    };
    const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('dialog:pickSingleCardImage', async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: Electron.OpenDialogOptions = {
      title: 'Select Card Side Image (JPG, JPEG, PNG)',
      properties: ['openFile'],
      filters: [{ name: 'Images (JPG, JPEG, PNG)', extensions: ['jpg', 'jpeg', 'png'] }],
    };
    const res = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('card:exportAadhaarPdf', async (event, rawReq: unknown): Promise<AadhaarExportResult> => {
    assertLicenseActiveForNewJob();
    assertTrialAuthorizedForNewJob();
    const req = validateAadhaarSheetRequest(rawReq);
    const settings = getSettings();
    const win = BrowserWindow.fromWebContents(event.sender);
    const saveOpts: Electron.SaveDialogOptions = {
      title: `Save Aadhaar Card Print PDF (${req.paperSize})`,
      defaultPath: `ePoint-Aadhaar-Cards-${req.paperSize}.pdf`,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    };
    const res = win ? await dialog.showSaveDialog(win, saveOpts) : await dialog.showSaveDialog(saveOpts);
    if (res.canceled || !res.filePath) {
      return { saved: false, cancelled: true, paths: [], byteSizes: [], pages: 0, cardCount: 0 };
    }
    const built = await buildAadhaarSheetPdfBytes({ ...req, printQuality: req.printQuality ?? settings.printQuality });
    await fs.promises.writeFile(res.filePath, built.pdfBytes);
    recordUsageEvent('card_sheet_exported', 'aadhaar', 'ok', {
      cardCategory: 'aadhaar',
      cardsCount: built.layout.cardCount,
      sheetsCount: built.layout.pageCount,
      paperSize: req.paperSize,
      exportType: 'pdf',
    });
    return {
      saved: true,
      paths: [res.filePath],
      byteSizes: [built.pdfBytes.byteLength],
      pages: built.layout.pageCount,
      cardCount: built.layout.cardCount,
      dpi: built.dpi,
      warnings: built.warnings,
    };
  });

  ipcMain.handle('card:exportAadhaarJpg', async (event, rawReq: unknown): Promise<AadhaarExportResult> => {
    assertLicenseActiveForNewJob();
    assertTrialAuthorizedForNewJob();
    const req = validateAadhaarSheetRequest(rawReq);
    const settings = getSettings();
    const built = await buildAadhaarSheetJpgs({ ...req, printQuality: req.printQuality ?? settings.printQuality });
    const win = BrowserWindow.fromWebContents(event.sender);

    if (built.buffers.length === 1) {
      const saveOpts: Electron.SaveDialogOptions = {
        title: `Save Aadhaar Card Sheet JPG (${req.paperSize} · ${built.dpi} DPI)`,
        defaultPath: `ePoint-Aadhaar-Cards-${req.paperSize}.jpg`,
        filters: [{ name: 'JPEG Image', extensions: ['jpg', 'jpeg'] }],
      };
      const res = win ? await dialog.showSaveDialog(win, saveOpts) : await dialog.showSaveDialog(saveOpts);
      if (res.canceled || !res.filePath) {
        return { saved: false, cancelled: true, paths: [], byteSizes: [], pages: 0, cardCount: 0 };
      }
      await fs.promises.writeFile(res.filePath, built.buffers[0]);
      return {
        saved: true,
        paths: [res.filePath],
        byteSizes: [built.buffers[0].length],
        pages: 1,
        cardCount: built.layout.cardCount,
        widthPx: built.widthPx,
        heightPx: built.heightPx,
        dpi: built.dpi,
        warnings: built.warnings,
      };
    }

    const folderOpts: Electron.OpenDialogOptions = {
      title: `Select Folder for ${built.buffers.length} Aadhaar Card JPG Sheets`,
      properties: ['openDirectory', 'createDirectory'],
    };
    const res = win ? await dialog.showOpenDialog(win, folderOpts) : await dialog.showOpenDialog(folderOpts);
    if (res.canceled || res.filePaths.length === 0) {
      return { saved: false, cancelled: true, paths: [], byteSizes: [], pages: 0, cardCount: 0 };
    }

    const outDir = res.filePaths[0];
    const paths: string[] = [];
    const byteSizes: number[] = [];
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    for (let i = 0; i < built.buffers.length; i++) {
      const fname = `ePoint-Aadhaar-Cards-${req.paperSize}-${stamp}-Sheet-${i + 1}-of-${built.buffers.length}.jpg`;
      const fullPath = path.join(outDir, fname);
      await fs.promises.writeFile(fullPath, built.buffers[i]);
      paths.push(fullPath);
      byteSizes.push(built.buffers[i].length);
    }

    return {
      saved: true,
      paths,
      byteSizes,
      pages: built.layout.pageCount,
      cardCount: built.layout.cardCount,
      widthPx: built.widthPx,
      heightPx: built.heightPx,
      dpi: built.dpi,
      warnings: built.warnings,
    };
  });

  ipcMain.handle('passport:loadPreviewImage', async (_event, rawPath: unknown, rawMaxSide?: unknown) => {
    const filePath = assertNonEmptyString(rawPath, 'filePath', 2000);
    const maxSide =
      rawMaxSide !== undefined && Number.isFinite(Number(rawMaxSide))
        ? Math.max(400, Math.min(2400, Math.round(Number(rawMaxSide))))
        : 1600;
    return loadPassportPreviewImage(filePath, maxSide);
  });

  ipcMain.handle('passport:exportSingleJpg', async (event, rawReq: unknown): Promise<PassportExportResult> => {
    assertLicenseActiveForNewJob();
    assertTrialAuthorizedForNewJob();
    const req = validatePassportSingleExportRequest(rawReq);
    const settings = getSettings();
    const spec = PASSPORT_SIZE_SPECS[req.sizeKey];
    const baseName = path.parse(req.fileName).name.replace(/[^\w.-]+/g, '_');
    const win = BrowserWindow.fromWebContents(event.sender);
    const saveOpts: Electron.SaveDialogOptions = {
      title: `Save Single Passport Photo (${spec.label})`,
      defaultPath: `ePoint-${baseName}-${req.sizeKey}.jpg`,
      filters: [{ name: 'JPEG Image', extensions: ['jpg', 'jpeg'] }],
    };
    const res = win ? await dialog.showSaveDialog(win, saveOpts) : await dialog.showSaveDialog(saveOpts);
    if (res.canceled || !res.filePath) {
      return { saved: false, cancelled: true, paths: [], byteSizes: [], pages: 0, totalPhotos: 0 };
    }
    const rendered = await renderSinglePassportJpg({ ...req, printQuality: req.printQuality ?? settings.printQuality });
    await fs.promises.writeFile(res.filePath, rendered.buffer);
    return {
      saved: true,
      paths: [res.filePath],
      byteSizes: [rendered.buffer.length],
      pages: 1,
      totalPhotos: 1,
      widthPx: rendered.widthPx,
      heightPx: rendered.heightPx,
      dpi: rendered.dpi,
      warnings: rendered.warnings,
    };
  });

  ipcMain.handle('passport:exportSheetPdf', async (event, rawReq: unknown): Promise<PassportExportResult> => {
    assertLicenseActiveForNewJob();
    assertTrialAuthorizedForNewJob();
    const req = validatePassportSheetRequest(rawReq);
    const settings = getSettings();
    const spec = PASSPORT_SIZE_SPECS[req.sizeKey];
    const win = BrowserWindow.fromWebContents(event.sender);
    const saveOpts: Electron.SaveDialogOptions = {
      title: `Save Passport Photo Sheet PDF (${spec.label} · ${req.paperSize})`,
      defaultPath: `ePoint-Passport-${req.sizeKey}-${req.paperSize}.pdf`,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    };
    const res = win ? await dialog.showSaveDialog(win, saveOpts) : await dialog.showSaveDialog(saveOpts);
    if (res.canceled || !res.filePath) {
      return { saved: false, cancelled: true, paths: [], byteSizes: [], pages: 0, totalPhotos: 0 };
    }
    const built = await buildPassportSheetPdfBytes({ ...req, printQuality: req.printQuality ?? settings.printQuality });
    await fs.promises.writeFile(res.filePath, built.pdfBytes);
    recordUsageEvent('passport_sheet_exported', 'passport', 'ok', {
      photoSize: req.sizeKey,
      photoQty: built.layout.totalPhotos,
      sheetsCount: built.layout.pageCount,
      paperSize: req.paperSize,
      exportType: 'pdf',
    });
    return {
      saved: true,
      paths: [res.filePath],
      byteSizes: [built.pdfBytes.byteLength],
      pages: built.layout.pageCount,
      totalPhotos: built.layout.totalPhotos,
      dpi: built.dpi,
      warnings: built.warnings,
    };
  });

  ipcMain.handle('passport:exportSheetJpg', async (event, rawReq: unknown): Promise<PassportExportResult> => {
    assertLicenseActiveForNewJob();
    assertTrialAuthorizedForNewJob();
    const req = validatePassportSheetRequest(rawReq);
    const settings = getSettings();
    const built = await buildPassportSheetJpgs({ ...req, printQuality: req.printQuality ?? settings.printQuality });
    const win = BrowserWindow.fromWebContents(event.sender);

    if (built.buffers.length === 1) {
      const saveOpts: Electron.SaveDialogOptions = {
        title: `Save Passport Photo JPG Sheet (${req.paperSize} · ${built.dpi} DPI)`,
        defaultPath: `ePoint-Passport-${req.sizeKey}-${req.paperSize}-Sheet.jpg`,
        filters: [{ name: 'JPEG Image', extensions: ['jpg', 'jpeg'] }],
      };
      const res = win ? await dialog.showSaveDialog(win, saveOpts) : await dialog.showSaveDialog(saveOpts);
      if (res.canceled || !res.filePath) {
        return { saved: false, cancelled: true, paths: [], byteSizes: [], pages: 0, totalPhotos: 0 };
      }
      await fs.promises.writeFile(res.filePath, built.buffers[0]);
      return {
        saved: true,
        paths: [res.filePath],
        byteSizes: [built.buffers[0].length],
        pages: 1,
        totalPhotos: built.layout.totalPhotos,
        widthPx: built.widthPx,
        heightPx: built.heightPx,
        dpi: built.dpi,
        warnings: built.warnings,
      };
    }

    // Multiple sheets: choose folder and write clearly numbered files
    const folderOpts: Electron.OpenDialogOptions = {
      title: `Select Folder for ${built.buffers.length} Passport JPG Sheets (${req.paperSize} · ${built.dpi} DPI)`,
      properties: ['openDirectory', 'createDirectory'],
    };
    const res = win ? await dialog.showOpenDialog(win, folderOpts) : await dialog.showOpenDialog(folderOpts);
    if (res.canceled || res.filePaths.length === 0) {
      return { saved: false, cancelled: true, paths: [], byteSizes: [], pages: 0, totalPhotos: 0 };
    }

    const outDir = res.filePaths[0];
    const paths: string[] = [];
    const byteSizes: number[] = [];
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    for (let i = 0; i < built.buffers.length; i++) {
      const fname = `ePoint-Passport-${req.sizeKey}-${req.paperSize}-${stamp}-Sheet-${i + 1}-of-${built.buffers.length}.jpg`;
      const fullPath = path.join(outDir, fname);
      await fs.promises.writeFile(fullPath, built.buffers[i]);
      paths.push(fullPath);
      byteSizes.push(built.buffers[i].length);
    }

    return {
      saved: true,
      paths,
      byteSizes,
      pages: built.layout.pageCount,
      totalPhotos: built.layout.totalPhotos,
      widthPx: built.widthPx,
      heightPx: built.heightPx,
      dpi: built.dpi,
      warnings: built.warnings,
    };
  });

  ipcMain.handle('passport:exportPanJpg', async (event, rawReq: unknown): Promise<PassportExportResult> => {
    assertLicenseActiveForNewJob();
    assertTrialAuthorizedForNewJob();
    const req = validatePassportPanExportRequest(rawReq);
    const spec = PAN_SIZE_SPECS[req.panType];
    const compressed = await renderPanCardJpg(req);

    // Strictly warn instead of silently generating an invalid oversized file
    if (!compressed.ok) {
      return makeExportFailure(compressed.warning);
    }

    const win = BrowserWindow.fromWebContents(event.sender);
    const saveOpts: Electron.SaveDialogOptions = {
      title: `Save ${spec.label} (${(compressed.byteSize / 1000).toFixed(1)} KB)`,
      defaultPath:
        req.panType === 'photo' ? 'ePoint-PAN-Photo-2.5x3.5cm.jpg' : 'ePoint-PAN-Signature-4.5x2cm.jpg',
      filters: [{ name: 'JPEG Image', extensions: ['jpg', 'jpeg'] }],
    };
    const res = win ? await dialog.showSaveDialog(win, saveOpts) : await dialog.showSaveDialog(saveOpts);
    if (res.canceled || !res.filePath) {
      return { saved: false, cancelled: true, paths: [], byteSizes: [], pages: 0, totalPhotos: 0 };
    }
    await fs.promises.writeFile(res.filePath, compressed.buffer);
    recordUsageEvent('pan_output_exported', 'passport', 'ok', {
      panOutputType: req.panType,
      exportType: 'jpg',
    });
    return {
      saved: true,
      paths: [res.filePath],
      byteSizes: [compressed.byteSize],
      pages: 1,
      totalPhotos: 1,
      widthPx: compressed.widthPx,
      heightPx: compressed.heightPx,
      dpi: compressed.dpi,
    };
  });

  ipcMain.handle('print:cancelJob', async (_event, rawJobId: unknown) => {
    const jobId = assertNonEmptyString(rawJobId, 'jobId', 120);
    return printQueueManager.cancelJob(jobId);
  });

  ipcMain.handle('print:getQueue', async () => {
    return listQueueJobs(200);
  });

  ipcMain.handle('print:refreshQueue', async () => {
    return printQueueManager.pollSpooler();
  });

  ipcMain.handle('history:list', async (_event, rawFilter: unknown) => {
    const filter = validateHistoryFilter(rawFilter);
    return listHistory(filter);
  });

  ipcMain.handle('history:getById', async (_event, rawId: unknown) => {
    const id = assertNonEmptyString(rawId, 'id', 120);
    return getJobById(id);
  });

  ipcMain.handle('history:clear', async () => {
    const removed = clearHistory(true);
    return { removed };
  });

  ipcMain.handle('history:exportCsv', async (event, rawFilter: unknown) => {
    const filter = validateHistoryFilter(rawFilter);
    const rows = listHistory({ ...filter, limit: 2000 });
    const win = BrowserWindow.fromWebContents(event.sender);
    const saveOpts: Electron.SaveDialogOptions = {
      title: 'Export Print History as CSV',
      defaultPath: `ePoint-Print-History-${new Date().toISOString().slice(0, 10)}.csv`,
      filters: [{ name: 'CSV Spreadsheet', extensions: ['csv'] }],
    };
    const saveRes = win
      ? await dialog.showSaveDialog(win, saveOpts)
      : await dialog.showSaveDialog(saveOpts);
    if (saveRes.canceled || !saveRes.filePath) {
      return { saved: false, path: null, count: 0 };
    }

    const header = [
      'Job ID',
      'Document Name',
      'Type',
      'Files',
      'Pages',
      'Page Range',
      'Printer',
      'Copies',
      'Print Sides',
      'Duplex Binding',
      'Paper Size',
      'Orientation',
      'Status',
      'Spooler Job ID',
      'Spooler Status',
      'Submitted At',
      'Completed At',
      'Error',
    ];
    const lines = [header.join(',')];
    for (const r of rows) {
      lines.push(
        [
          r.shortId,
          r.documentName,
          r.documentType === 'pdf'
            ? 'PDF'
            : r.documentType === 'passport_photo'
              ? 'Passport Photo'
              : r.documentType === 'aadhaar_card'
                ? 'Aadhaar Card Print'
                : r.documentType === 'pan_card'
                  ? 'PAN Card Print'
                  : r.documentType === 'ayushman_card'
                    ? 'Ayushman Card Print'
                    : r.documentType === 'voter_id'
                      ? 'Voter ID Card Print'
                      : 'Image Sequence',
          r.fileCount,
          r.printedPages,
          r.pageRange,
          r.printerName,
          r.copies,
          r.printSides === 'duplex' ? 'Both Sides' : 'Single Side',
          r.duplexBinding,
          r.paperSize,
          r.orientation,
          r.status,
          r.spoolerJobId ?? '',
          r.spoolerStatus,
          r.submittedAt,
          r.completedAt ?? '',
          r.errorMessage ?? '',
        ]
          .map(csvEscape)
          .join(',')
      );
    }
    await fs.promises.writeFile(saveRes.filePath, '\uFEFF' + lines.join('\r\n'), 'utf8');
    return { saved: true, path: saveRes.filePath, count: rows.length };
  });

  ipcMain.handle('dashboard:getStats', async () => {
    return getDashboardStats();
  });

  ipcMain.handle('settings:get', async () => {
    return getSettings();
  });

  ipcMain.handle('settings:update', async (_event, rawPartial: unknown) => {
    const partial = validateSettingsPartial(rawPartial);
    return updateSettings(partial);
  });
}
