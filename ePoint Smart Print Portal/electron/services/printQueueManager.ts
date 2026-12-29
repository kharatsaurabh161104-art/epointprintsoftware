import crypto from 'crypto';
import path from 'path';
import { BrowserWindow } from 'electron';
import {
  AadhaarPrintJobRequest,
  AyushmanPrintJobRequest,
  BatchSubmitResult,
  ImagePrintJobRequest,
  PanPrintJobRequest,
  PassportPrintJobRequest,
  PdfPrintJobRequest,
  PrintJobRecord,
  SpoolerJobInfo,
  SubmitResult,
  VoterPrintJobRequest,
} from '../types';
import {
  findRecentDuplicateJob,
  getJobById,
  getSettings,
  insertJob,
  listActiveJobs,
  listQueueJobs,
  updateJob,
} from '../database/repositories';
import { buildAadhaarLayout } from './aadhaarLayout';
import { buildAadhaarTempPdf, formatAadhaarJobName } from './aadhaarService';
import { buildAyushmanLayout } from './ayushmanLayout';
import { buildAyushmanTempPdf, formatAyushmanJobName } from './ayushmanService';
import { buildVoterLayout } from './voterLayout';
import { buildVoterTempPdf, formatVoterJobName } from './voterService';
import { buildPanLayout } from './panLayout';
import { buildPanTempPdf, formatPanJobName } from './panService';
import { cleanupTempPath, validatePdfFile, validateImageFile } from './fileService';
import { buildImageSequencePdf } from './imageService';
import { buildPassportLayout } from './passportLayout';
import { buildPassportTempPdf, formatPassportJobName } from './passportService';
import { formatPrintQualityLabel } from './printQuality';
import {
  buildAutoDuplexImposedPdf,
  buildManualDuplexPassPdf,
  buildMixedSheetPlan,
  normalizePageSideMap,
} from './mixedDuplexLayout';
import { parsePageRange } from './pdfService';
import {
  cancelSpoolerJob,
  getSpoolerJobs,
  HelperError,
  nativePrintPdf,
} from './printHelperService';
import {
  recordPrintJobSummary,
  recordUsageEvent,
  type TrialModuleId,
} from './trialAuthService';

interface TelemetryMeta {
  fileFormat?: string;
  sheetsOverride?: number;
  scanMode?: string;
  enhancementUsed?: boolean;
  photoSize?: string;
  photoQty?: number;
  cardCategory?: '' | 'aadhaar' | 'pan' | 'ayushman' | 'voter';
  cardsCount?: number;
}

type QueueListener = (jobs: PrintJobRecord[]) => void;

class PrintQueueManager {
  private submissionChain: Promise<void> = Promise.resolve();
  private pollTimer: NodeJS.Timeout | null = null;
  private isPolling = false;
  private listeners = new Set<QueueListener>();
  private telemetryMetaMap = new Map<string, TelemetryMeta>();

  private mapDocTypeToModule(docType: PrintJobRecord['documentType']): TrialModuleId {
    switch (docType) {
      case 'pdf': return 'document';
      case 'image_sequence': return 'image';
      case 'passport_photo': return 'passport';
      case 'aadhaar_card': return 'aadhaar';
      case 'pan_card': return 'pan';
      case 'ayushman_card': return 'ayushman';
      case 'voter_id': return 'voter';
      default: return 'general';
    }
  }

  private reportJobTelemetry(job: PrintJobRecord, eventType?: string): void {
    const mod = this.mapDocTypeToModule(job.documentType);
    const meta = this.telemetryMetaMap.get(job.id) ?? {};
    const printedPages = Math.max(0, job.printedPages || 0);
    const copies = Math.max(1, job.copies || 1);
    const sheetsCount =
      meta.sheetsOverride !== undefined
        ? meta.sheetsOverride
        : job.printSides === 'duplex'
          ? Math.ceil(printedPages / 2) * copies
          : printedPages * copies;

    recordPrintJobSummary({
      jobShortId: job.shortId,
      module: mod,
      fileFormat: meta.fileFormat || (mod === 'document' ? 'PDF' : mod.toUpperCase()),
      documentsCount: Math.max(1, job.fileCount || 1),
      pagesCount: printedPages,
      sheetsCount,
      copies,
      printSides: job.printSides,
      paperSize: job.paperSize,
      printerModel: job.printerName,
      scanMode: meta.scanMode,
      photoSize: meta.photoSize,
      photoQty: meta.photoQty,
      cardCategory: meta.cardCategory,
      cardsCount: meta.cardsCount,
      status: job.status,
      errorCode: job.errorCode || undefined,
      // Honest spooler confirmation — NEVER claim physical ink-on-paper completion
      spoolerConfirmed: job.status === 'completed',
      submittedAt: job.submittedAt,
      completedAt: job.completedAt,
    });

    if (eventType) {
      recordUsageEvent(eventType, mod, job.status, {
        fileFormat: meta.fileFormat,
        documentsCount: job.fileCount,
        pagesCount: printedPages,
        sheetsCount,
        copies,
        printSides: job.printSides,
        paperSize: job.paperSize,
        printerModel: job.printerName,
        scanMode: meta.scanMode,
        enhancementUsed: meta.enhancementUsed,
        photoSize: meta.photoSize,
        photoQty: meta.photoQty,
        cardCategory: meta.cardCategory || undefined,
        cardsCount: meta.cardsCount,
        exportType: 'direct_print',
        errorCode: job.errorCode || undefined,
      });
    }

    if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
      this.telemetryMetaMap.delete(job.id);
    }
  }

  onUpdate(listener: QueueListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emitUpdate(): void {
    const jobs = listQueueJobs(200);
    for (const listener of this.listeners) {
      try {
        listener(jobs);
      } catch {
        // ignore listener errors
      }
    }
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send('queue:updated', jobs);
      }
    }
  }

  start(): void {
    // Reconcile any leftover active jobs from a prior app session
    const active = listActiveJobs();
    if (active.length > 0) {
      this.ensurePolling();
      void this.pollSpooler();
    }
  }

  stop(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private ensurePolling(): void {
    if (this.pollTimer) return;
    this.pollTimer = setInterval(() => {
      void this.pollSpooler();
    }, 1500);
  }

  private maybeStopPolling(): void {
    const active = listActiveJobs().filter((j) => j.status === 'submitted');
    if (active.length === 0 && this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private computeFingerprint(parts: unknown[]): string {
    return crypto.createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32);
  }

  private makeJobId(): { id: string; shortId: string } {
    const id = crypto.randomUUID();
    const shortId = `EP-${id.slice(0, 6).toUpperCase()}`;
    return { id, shortId };
  }

  async submitPdfJob(req: PdfPrintJobRequest): Promise<SubmitResult> {
    const settings = getSettings();
    const validation = validatePdfFile(req.filePath);
    if (!validation.ok) {
      throw new Error(validation.error);
    }

    const effectiveBinding = req.printSides === 'duplex' ? req.duplexBinding : 'none';
    const rangeCheck = parsePageRange(req.pageRange || 'all', Math.max(1, req.pageCount));
    if (!rangeCheck.ok) {
      throw new Error(rangeCheck.error);
    }

    const sideMap = normalizePageSideMap(req.pageSideMap);
    const hasSideMap = Object.keys(sideMap).length > 0;
    const mixedPlan =
      hasSideMap || req.manualDuplexPass
        ? buildMixedSheetPlan(rangeCheck.pages, req.printSides, sideMap)
        : null;
    const isMixedActive = Boolean(mixedPlan && mixedPlan.isMixed);
    const sortedSideKey = hasSideMap
      ? Object.keys(sideMap)
          .sort((a, b) => Number(a) - Number(b))
          .map((k) => `${k}:${sideMap[Number(k)]}`)
          .join(',')
      : '';

    const fingerprint = this.computeFingerprint([
      'pdf',
      path.resolve(req.filePath).toLowerCase(),
      req.printerName.toLowerCase(),
      req.copies,
      req.printSides,
      effectiveBinding,
      rangeCheck.pages.join(','),
      req.paperSize ?? '',
      req.orientation ?? 'auto',
      sortedSideKey,
      req.manualDuplexPass ?? '',
      Boolean(req.reverseOrderForPass2),
      Boolean(req.rotateBack180ForShortEdge),
    ]);

    if (settings.duplicateGuardEnabled && !req.forceDuplicate && !req.manualDuplexPass) {
      const dup = findRecentDuplicateJob(fingerprint, settings.duplicateGuardWindowSec);
      if (dup) {
        return {
          job: dup,
          duplicateWarning: true,
          message: `Duplicate submission prevented: "${req.fileName}" was already queued (${dup.shortId}) with identical settings within the last ${settings.duplicateGuardWindowSec}s.`,
        };
      }
    }

    const passSuffix =
      req.manualDuplexPass === 'front'
        ? ' [Manual Pass 1/2 — Fronts]'
        : req.manualDuplexPass === 'back'
          ? ' [Manual Pass 2/2 — Backs]'
          : '';
    const pageRangeLabel = mixedPlan
      ? `${isMixedActive ? 'Mixed ' : ''}${rangeCheck.normalized} (${mixedPlan.physicalSheetsPerCopy} sh/copy · ${mixedPlan.blankBackingSides} blank)`
      : rangeCheck.normalized;
    const jobPrintSides =
      req.manualDuplexPass
        ? 'single'
        : mixedPlan
          ? mixedPlan.hasDuplex
            ? 'duplex'
            : 'single'
          : req.printSides;
    const jobBinding = jobPrintSides === 'duplex' ? req.duplexBinding : 'none';

    const now = new Date().toISOString();
    const { id, shortId } = this.makeJobId();
    const job: PrintJobRecord = {
      id,
      shortId,
      documentName: `${req.fileName}${passSuffix}`,
      documentType: 'pdf',
      filePathsJson: JSON.stringify([path.resolve(req.filePath)]),
      fileCount: 1,
      totalPages: req.pageCount,
      printedPages: rangeCheck.pages.length,
      pageRange: pageRangeLabel,
      printerName: req.printerName,
      copies: req.copies,
      printSides: jobPrintSides,
      duplexBinding: jobBinding,
      paperSize: req.paperSize || 'Default',
      orientation: req.orientation || 'auto',
      status: 'waiting',
      spoolerJobId: null,
      spoolerStatus: 'Waiting in ePoint queue',
      physicalVerificationNote: 'Awaiting submission to Windows Print Spooler.',
      errorCode: null,
      errorMessage: null,
      warningsJson: '[]',
      fingerprint,
      submittedAt: now,
      updatedAt: now,
      completedAt: null,
    };

    insertJob(job);
    const docExt = path.extname(req.fileName || req.filePath).replace(/^\./, '').toUpperCase() || 'PDF';
    const exactSheets = mixedPlan
      ? mixedPlan.physicalSheetsPerCopy * Math.max(1, req.copies)
      : undefined;
    this.telemetryMetaMap.set(job.id, {
      fileFormat: docExt.slice(0, 12),
      // Only count sheets on Pass 1 for manual duplex so Pass 2 never double-counts physical sheets!
      sheetsOverride: req.manualDuplexPass === 'back' ? 0 : exactSheets,
    });
    this.emitUpdate();
    const runPromise = this.submissionChain.then(async () => {
      await this.executePdfJob(job, req);
    });
    this.submissionChain = runPromise.catch(() => {
      // keep chain alive even if one job fails
    });
    await runPromise;

    const latest = getJobById(job.id) ?? job;
    return { job: latest };
  }

  /**
   * Submits multiple PDFs strictly one-by-one as completely independent print jobs.
   * NEVER merges PDFs or combines pages across documents.
   */
  async submitPdfBatch(requests: PdfPrintJobRequest[]): Promise<BatchSubmitResult> {
    const result: BatchSubmitResult = {
      submitted: [],
      duplicates: [],
      failed: [],
    };

    for (const req of requests) {
      try {
        const res = await this.submitPdfJob(req);
        if (res.duplicateWarning) {
          result.duplicates.push({
            fileName: req.fileName,
            existingJobId: res.job.shortId,
            message: res.message || 'Duplicate job prevented.',
          });
        } else if (res.job.status === 'failed') {
          result.failed.push({
            fileName: req.fileName,
            code: res.job.errorCode || 'PRINT_FAILED',
            message: res.job.errorMessage || 'Print job failed.',
          });
          result.submitted.push(res.job);
        } else {
          result.submitted.push(res.job);
        }
      } catch (err) {
        result.failed.push({
          fileName: req.fileName,
          code: 'VALIDATION_ERROR',
          message: err instanceof Error ? err.message : 'Unable to submit PDF job.',
        });
      }
    }

    return result;
  }

  private async executePdfJob(job: PrintJobRecord, req: PdfPrintJobRequest): Promise<void> {
    // Respect cancellation if cancelled while waiting in ePoint queue
    const fresh = getJobById(job.id);
    if (!fresh || fresh.status === 'cancelled') return;

    const settings = getSettings();
    fresh.status = 'processing';
    fresh.spoolerStatus = 'Rendering & sending to driver...';
    fresh.updatedAt = new Date().toISOString();
    updateJob(fresh);
    this.emitUpdate();

    let tempDirToClean = '';
    try {
      const resolvedSrc = path.resolve(req.filePath);
      const rangeCheck = parsePageRange(req.pageRange || 'all', Math.max(1, req.pageCount));
      if (!rangeCheck.ok) {
        throw new Error(rangeCheck.error);
      }

      const sideMap = normalizePageSideMap(req.pageSideMap);
      const hasSideMap = Object.keys(sideMap).length > 0;
      let targetFilePath = resolvedSrc;
      let targetPageRange = req.pageRange || 'all';
      let targetSides = req.printSides;
      let targetCopies = req.copies;

      if (req.manualDuplexPass) {
        const plan = buildMixedSheetPlan(rangeCheck.pages, req.printSides, sideMap);
        fresh.spoolerStatus = `Imposing manual duplex ${req.manualDuplexPass === 'front' ? 'front sides' : 'back sides'}...`;
        fresh.updatedAt = new Date().toISOString();
        updateJob(fresh);
        this.emitUpdate();

        const imposed = await buildManualDuplexPassPdf({
          sourcePdfPath: resolvedSrc,
          plan,
          pass: req.manualDuplexPass,
          copies: req.copies,
          duplexBinding: req.duplexBinding,
          reverseOrderForPass2: req.reverseOrderForPass2 !== false,
          rotateBack180ForShortEdge: Boolean(req.rotateBack180ForShortEdge),
          orientation: req.orientation,
        });
        tempDirToClean = imposed.tempDir;
        targetFilePath = imposed.pdfPath;
        targetPageRange = 'all';
        targetSides = 'single';
        // Copies already flattened into the manual stack so the user flips the stack ONCE
        targetCopies = 1;
      } else if (hasSideMap) {
        const plan = buildMixedSheetPlan(rangeCheck.pages, req.printSides, sideMap);
        if (plan.hasDuplex) {
          fresh.spoolerStatus = `Imposing mixed simplex/duplex PDF (${plan.physicalSheetsPerCopy} sheets, ${plan.blankBackingSides} blank)...`;
          fresh.updatedAt = new Date().toISOString();
          updateJob(fresh);
          this.emitUpdate();

          const imposed = await buildAutoDuplexImposedPdf(resolvedSrc, plan);
          tempDirToClean = imposed.tempDir;
          targetFilePath = imposed.pdfPath;
          targetPageRange = 'all';
          targetSides = 'duplex';
        } else {
          // Every selected page resolved to single-sided — print directly without blank pages
          targetSides = 'single';
        }
      }

      const helperRes = await nativePrintPdf({
        filePath: targetFilePath,
        printerName: req.printerName,
        jobTitle: `ePoint [${fresh.shortId}] ${fresh.documentName}`,
        copies: targetCopies,
        printSides: targetSides,
        duplexBinding: req.duplexBinding,
        pageRange: targetPageRange,
        paperSize: req.paperSize,
        orientation: req.orientation || 'auto',
        fitMode: req.fitMode || 'contain',
        printQuality: settings.printQuality,
        allowFallbackToSimplex: Boolean(req.allowFallbackToSimplex),
        allowOfflineQueue: req.allowOfflineQueue ?? settings.allowOfflineSpooling,
        outputFilePath: req.outputFilePath,
      });

      const now = new Date().toISOString();
      fresh.spoolerJobId = helperRes.spoolerJobId;
      fresh.printedPages = rangeCheck.pages.length;
      fresh.warningsJson = JSON.stringify(helperRes.warnings ?? []);
      fresh.updatedAt = now;

      if (helperRes.spoolerCompletedFast && !helperRes.spoolerJobId) {
        fresh.status = 'completed';
        fresh.completedAt = now;
        fresh.spoolerStatus = 'Spooler finished immediately';
        fresh.physicalVerificationNote =
          'Job was accepted and processed rapidly by the Windows Print Spooler without error. Physical paper output is not sensor-verified by standard Windows drivers.';
      } else {
        fresh.status = 'submitted';
        fresh.spoolerStatus = helperRes.spoolerStatus || 'Submitted to spooler';
        fresh.physicalVerificationNote =
          'Accepted by Windows Print Spooler — monitoring spooler status. Physical printing is not independently verified by Windows drivers.';
      }

      updateJob(fresh);
      this.reportJobTelemetry(fresh, fresh.status === 'completed' ? 'job_completed' : 'job_submitted');
      this.emitUpdate();
      if (fresh.status === 'submitted') {
        this.ensurePolling();
      }
    } catch (err) {
      const now = new Date().toISOString();
      fresh.status = 'failed';
      fresh.errorCode = err instanceof HelperError ? err.code : 'PRINT_FAILED';
      fresh.errorMessage = err instanceof Error ? err.message : 'Unexpected printing failure.';
      fresh.spoolerStatus = 'Failed';
      fresh.physicalVerificationNote = 'Job did not complete in the Windows Print Spooler.';
      fresh.updatedAt = now;
      fresh.completedAt = now;
      updateJob(fresh);
      this.reportJobTelemetry(fresh, 'job_failed');
      this.emitUpdate();
    } finally {
      if (tempDirToClean && settings.autoCleanTempFiles) {
        cleanupTempPath(tempDirToClean);
      }
    }
  }

  async submitImageJob(req: ImagePrintJobRequest): Promise<SubmitResult> {
    const settings = getSettings();
    if (!req.imagePaths || req.imagePaths.length === 0) {
      throw new Error('No images selected for printing.');
    }

    for (const p of req.imagePaths) {
      const val = validateImageFile(p);
      if (!val.ok) {
        throw new Error(`Invalid image "${path.basename(p)}": ${val.error}`);
      }
    }

    const copies = req.copies ?? 1;
    const effectiveBinding = req.printSides === 'duplex' ? req.duplexBinding : 'none';
    const docLabel =
      req.jobLabel?.trim() ||
      (req.imageNames.length === 1
        ? req.imageNames[0]
        : `${req.imageNames.length} Images (${req.imageNames[0]} … ${req.imageNames[req.imageNames.length - 1]})`);

    const enhanceModes = req.imagePaths.map((_, idx) => req.enhanceModes?.[idx] ?? 'original');
    const blackToWhiteThresholds = req.imagePaths.map((_, idx) =>
      req.enhanceModes?.[idx] === 'black_to_white' ? (req.blackToWhiteThresholds?.[idx] ?? 70) : 70
    );
    const cropRects = req.imagePaths.map((_, idx) => req.cropRects?.[idx] ?? null);

    const fingerprint = this.computeFingerprint([
      'image_sequence',
      req.imagePaths.map((p) => path.resolve(p).toLowerCase()), // preserves exact sequence order!
      enhanceModes, // allow intentional re-print after switching enhancement mode
      blackToWhiteThresholds, // allow intentional re-print after adjusting Black to White threshold
      cropRects, // allow intentional re-print after cropping an image
      req.printerName.toLowerCase(),
      copies,
      req.printSides,
      effectiveBinding,
      req.paperSize,
      req.paperWidthMm ?? 0,
      req.paperHeightMm ?? 0,
      req.orientation,
      req.fitMode ?? 'contain',
    ]);

    if (settings.duplicateGuardEnabled && !req.forceDuplicate) {
      const dup = findRecentDuplicateJob(fingerprint, settings.duplicateGuardWindowSec);
      if (dup) {
        return {
          job: dup,
          duplicateWarning: true,
          message: `Duplicate submission prevented: this exact image sequence was already submitted (${dup.shortId}) within the last ${settings.duplicateGuardWindowSec}s.`,
        };
      }
    }

    const now = new Date().toISOString();
    const { id, shortId } = this.makeJobId();
    const job: PrintJobRecord = {
      id,
      shortId,
      documentName: docLabel,
      documentType: 'image_sequence',
      filePathsJson: JSON.stringify(req.imagePaths.map((p) => path.resolve(p))),
      fileCount: req.imagePaths.length,
      totalPages: req.imagePaths.length,
      printedPages: req.imagePaths.length,
      pageRange: `1-${req.imagePaths.length}`,
      printerName: req.printerName,
      copies,
      printSides: req.printSides,
      duplexBinding: effectiveBinding,
      paperSize: req.paperSize,
      orientation: req.orientation,
      status: 'waiting',
      spoolerJobId: null,
      spoolerStatus: 'Waiting in ePoint queue',
      physicalVerificationNote: 'Awaiting temporary print-ready layout generation.',
      errorCode: null,
      errorMessage: null,
      warningsJson: '[]',
      fingerprint,
      submittedAt: now,
      updatedAt: now,
      completedAt: null,
    };

    insertJob(job);
    this.telemetryMetaMap.set(job.id, {
      fileFormat: 'IMAGE',
      scanMode: enhanceModes[0] || 'original',
      enhancementUsed: enhanceModes.some((m) => m !== 'original') || cropRects.some(Boolean),
    });
    this.emitUpdate();

    const runPromise = this.submissionChain.then(async () => {
      await this.executeImageJob(job, req, copies);
    });
    this.submissionChain = runPromise.catch(() => {
      // keep chain alive
    });
    await runPromise;

    const latest = getJobById(job.id) ?? job;
    return { job: latest };
  }

  private async executeImageJob(
    job: PrintJobRecord,
    req: ImagePrintJobRequest,
    copies: number
  ): Promise<void> {
    const fresh = getJobById(job.id);
    if (!fresh || fresh.status === 'cancelled') return;

    const settings = getSettings();
    fresh.status = 'processing';
    fresh.spoolerStatus = 'Preparing image sequence layout...';
    fresh.updatedAt = new Date().toISOString();
    updateJob(fresh);
    this.emitUpdate();

    let tempDirToClean = '';
    try {
      const built = await buildImageSequencePdf({
        imagePaths: req.imagePaths,
        enhanceModes: req.enhanceModes,
        blackToWhiteThresholds: req.blackToWhiteThresholds,
        cropRects: req.cropRects,
        paperSize: req.paperSize,
        paperWidthMm: req.paperWidthMm,
        paperHeightMm: req.paperHeightMm,
        orientation: req.orientation,
        printSides: req.printSides,
        fitMode: req.fitMode ?? 'contain',
      });
      tempDirToClean = built.tempDir;

      fresh.spoolerStatus = 'Sending image pages to Windows driver...';
      fresh.updatedAt = new Date().toISOString();
      updateJob(fresh);
      this.emitUpdate();

      const helperRes = await nativePrintPdf({
        filePath: built.pdfPath,
        printerName: req.printerName,
        jobTitle: `ePoint [${fresh.shortId}] ${req.imageNames.length} Images`,
        copies,
        printSides: req.printSides,
        duplexBinding: req.duplexBinding,
        pageRange: 'all',
        paperSize: req.paperSize,
        paperWidthMm: built.paperWidthMm,
        paperHeightMm: built.paperHeightMm,
        orientation: built.sheetOrientation,
        fitMode: req.fitMode ?? 'contain',
        printQuality: settings.printQuality,
        allowFallbackToSimplex: Boolean(req.allowFallbackToSimplex),
        allowOfflineQueue: req.allowOfflineQueue ?? settings.allowOfflineSpooling,
        outputFilePath: req.outputFilePath,
      });

      const now = new Date().toISOString();
      fresh.spoolerJobId = helperRes.spoolerJobId;
      fresh.printedPages = helperRes.printedPageCount;
      fresh.warningsJson = JSON.stringify(helperRes.warnings ?? []);
      fresh.updatedAt = now;

      if (helperRes.spoolerCompletedFast && !helperRes.spoolerJobId) {
        fresh.status = 'completed';
        fresh.completedAt = now;
        fresh.spoolerStatus = 'Spooler finished immediately';
        fresh.physicalVerificationNote =
          'Image sequence was accepted and finished by the Windows Print Spooler without error. Physical paper output is not sensor-verified by standard Windows drivers.';
      } else {
        fresh.status = 'submitted';
        fresh.spoolerStatus = helperRes.spoolerStatus || 'Submitted to spooler';
        fresh.physicalVerificationNote =
          'Accepted by Windows Print Spooler — monitoring spooler status. Physical printing is not independently verified by Windows drivers.';
      }

      updateJob(fresh);
      this.reportJobTelemetry(fresh, fresh.status === 'completed' ? 'job_completed' : 'job_submitted');
      this.emitUpdate();
      if (fresh.status === 'submitted') {
        this.ensurePolling();
      }
    } catch (err) {
      const now = new Date().toISOString();
      fresh.status = 'failed';
      fresh.errorCode = err instanceof HelperError ? err.code : 'IMAGE_PRINT_FAILED';
      fresh.errorMessage = err instanceof Error ? err.message : 'Unexpected image printing failure.';
      fresh.spoolerStatus = 'Failed';
      fresh.physicalVerificationNote = 'Image sequence job did not complete in the Windows Print Spooler.';
      fresh.updatedAt = now;
      fresh.completedAt = now;
      updateJob(fresh);
      this.reportJobTelemetry(fresh, 'job_failed');
      this.emitUpdate();
    } finally {
      if (tempDirToClean && settings.autoCleanTempFiles) {
        cleanupTempPath(tempDirToClean);
      }
    }
  }

  async submitPassportJob(req: PassportPrintJobRequest): Promise<SubmitResult> {
    const settings = getSettings();
    if (!req.photos || req.photos.length === 0) {
      throw new Error('No passport photos added for printing.');
    }

    for (const p of req.photos) {
      const val = validateImageFile(p.filePath);
      if (!val.ok) {
        throw new Error(`Invalid photo "${path.basename(p.filePath)}": ${val.error}`);
      }
    }

    const activePhotos = req.photos.filter((p) => Math.max(0, Math.floor(p.quantity)) > 0);
    if (activePhotos.length === 0) {
      throw new Error('All passport photo quantities are zero.');
    }

    const layout = buildPassportLayout(req.sizeKey, req.paperSize, activePhotos, req.marginMm, req.gapMm);
    const copies = req.copies ?? 1;
    const docLabel = formatPassportJobName(req.sizeKey, req.paperSize, layout.totalPhotos);

    const effectiveQuality = req.printQuality ?? settings.printQuality;
    const qualityLabel = formatPrintQualityLabel(effectiveQuality);
    const fingerprint = this.computeFingerprint([
      'passport_photo',
      req.sizeKey,
      req.paperSize,
      req.marginMm ?? layout.marginMm,
      req.gapMm ?? layout.gapMm,
      effectiveQuality,
      req.dpi ?? 0,
      req.printerName.toLowerCase(),
      copies,
      activePhotos.map((p) => ({
        path: path.resolve(p.filePath).toLowerCase(),
        qty: p.quantity,
        edit: p.edit,
      })),
    ]);

    if (settings.duplicateGuardEnabled && !req.forceDuplicate) {
      const dup = findRecentDuplicateJob(fingerprint, settings.duplicateGuardWindowSec);
      if (dup) {
        return {
          job: dup,
          duplicateWarning: true,
          message: `Duplicate submission prevented: this exact passport photo sheet was already submitted (${dup.shortId}) within the last ${settings.duplicateGuardWindowSec}s.`,
        };
      }
    }

    const now = new Date().toISOString();
    const { id, shortId } = this.makeJobId();
    const uniquePaths = Array.from(new Set(activePhotos.map((p) => path.resolve(p.filePath))));

    const job: PrintJobRecord = {
      id,
      shortId,
      documentName: docLabel,
      documentType: 'passport_photo',
      filePathsJson: JSON.stringify(uniquePaths),
      fileCount: activePhotos.length,
      totalPages: layout.pageCount,
      printedPages: layout.pageCount,
      pageRange: `Sheet 1-${layout.pageCount} · ${layout.totalPhotos} photos`,
      printerName: req.printerName,
      copies,
      printSides: 'single',
      duplexBinding: 'none',
      paperSize: req.paperSize === '4R' ? '4R (4×6 in)' : 'A4',
      orientation: 'portrait',
      status: 'waiting',
      spoolerJobId: null,
      spoolerStatus: 'Waiting in ePoint queue',
      physicalVerificationNote: `Awaiting ${qualityLabel.toLowerCase()} passport sheet generation.`,
      errorCode: null,
      errorMessage: null,
      warningsJson: '[]',
      fingerprint,
      submittedAt: now,
      updatedAt: now,
      completedAt: null,
    };

    insertJob(job);
    this.telemetryMetaMap.set(job.id, {
      fileFormat: 'PASSPORT',
      photoSize: req.sizeKey,
      photoQty: layout.totalPhotos,
    });
    this.emitUpdate();

    const runPromise = this.submissionChain.then(async () => {
      await this.executePassportJob(job, req, copies);
    });
    this.submissionChain = runPromise.catch(() => {
      // keep chain alive
    });
    await runPromise;

    const latest = getJobById(job.id) ?? job;
    return { job: latest };
  }

  private async executePassportJob(
    job: PrintJobRecord,
    req: PassportPrintJobRequest,
    copies: number
  ): Promise<void> {
    const fresh = getJobById(job.id);
    if (!fresh || fresh.status === 'cancelled') return;

    const settings = getSettings();
    const effectiveQuality = req.printQuality ?? settings.printQuality;
    fresh.status = 'processing';
    fresh.spoolerStatus = `Generating ${formatPrintQualityLabel(effectiveQuality).toLowerCase()} passport sheet...`;
    fresh.updatedAt = new Date().toISOString();
    updateJob(fresh);
    this.emitUpdate();

    let tempDirToClean = '';
    try {
      const built = await buildPassportTempPdf({
        sizeKey: req.sizeKey,
        paperSize: req.paperSize,
        photos: req.photos,
        marginMm: req.marginMm,
        gapMm: req.gapMm,
        printQuality: effectiveQuality,
        dpi: req.dpi,
        drawBorder: req.drawBorder !== false,
      });
      tempDirToClean = built.tempDir;

      fresh.spoolerStatus = 'Sending passport sheet to Windows driver...';
      fresh.updatedAt = new Date().toISOString();
      updateJob(fresh);
      this.emitUpdate();

      const helperRes = await nativePrintPdf({
        filePath: built.pdfPath,
        printerName: req.printerName,
        jobTitle: `ePoint [${fresh.shortId}] Passport Photo (${built.layout.totalPhotos} copies)`,
        copies,
        printSides: 'single',
        duplexBinding: 'long_edge',
        pageRange: 'all',
        paperSize: req.paperSize === '4R' ? '4x6' : 'A4',
        paperWidthMm: built.layout.paperWidthMm,
        paperHeightMm: built.layout.paperHeightMm,
        orientation: 'portrait',
        fitMode: 'actual',
        printQuality: effectiveQuality,
        dpi: req.dpi,
        allowFallbackToSimplex: true,
        allowOfflineQueue: req.allowOfflineQueue ?? settings.allowOfflineSpooling,
        outputFilePath: req.outputFilePath,
      });

      const now = new Date().toISOString();
      fresh.spoolerJobId = helperRes.spoolerJobId;
      fresh.printedPages = helperRes.printedPageCount;
      fresh.warningsJson = JSON.stringify([...(built.warnings ?? []), ...(helperRes.warnings ?? [])]);
      fresh.updatedAt = now;

      if (helperRes.spoolerCompletedFast && !helperRes.spoolerJobId) {
        fresh.status = 'completed';
        fresh.completedAt = now;
        fresh.spoolerStatus = 'Spooler finished immediately';
        fresh.physicalVerificationNote =
          'Passport photo sheet was accepted and finished by the Windows Print Spooler without error. Physical paper output is not sensor-verified by standard Windows drivers.';
      } else {
        fresh.status = 'submitted';
        fresh.spoolerStatus = helperRes.spoolerStatus || 'Submitted to spooler';
        fresh.physicalVerificationNote =
          'Accepted by Windows Print Spooler — monitoring spooler status. Physical printing is not independently verified by Windows drivers.';
      }

      updateJob(fresh);
      this.reportJobTelemetry(fresh, fresh.status === 'completed' ? 'job_completed' : 'job_submitted');
      this.emitUpdate();
      if (fresh.status === 'submitted') {
        this.ensurePolling();
      }
    } catch (err) {
      const now = new Date().toISOString();
      fresh.status = 'failed';
      fresh.errorCode = err instanceof HelperError ? err.code : 'PASSPORT_PRINT_FAILED';
      fresh.errorMessage = err instanceof Error ? err.message : 'Unexpected passport photo printing failure.';
      fresh.spoolerStatus = 'Failed';
      fresh.physicalVerificationNote = 'Passport photo print job did not complete in the Windows Print Spooler.';
      fresh.updatedAt = now;
      fresh.completedAt = now;
      updateJob(fresh);
      this.reportJobTelemetry(fresh, 'job_failed');
      this.emitUpdate();
    } finally {
      if (tempDirToClean && settings.autoCleanTempFiles) {
        cleanupTempPath(tempDirToClean);
      }
    }
  }

  async submitAadhaarCardJob(req: AadhaarPrintJobRequest): Promise<SubmitResult> {
    const settings = getSettings();
    const usable = req.cards.filter((c) => Boolean(c.frontDataUrl || c.backDataUrl));
    if (usable.length === 0) {
      throw new Error('No unlocked Aadhaar card front/back images ready to print.');
    }

    const layout = buildAadhaarLayout(req.paperSize, req.printSides, usable);
    const copies = req.copies ?? 1;
    const effectiveBinding = req.printSides === 'duplex' ? 'long_edge' : 'none';
    const docLabel = formatAadhaarJobName(layout.cardCount, req.paperSize, req.printSides);

    // Privacy-safe fingerprint: hash ephemeral image bytes without persisting PII or passwords
    const sideHashes = usable.map((c) => ({
      f: c.frontDataUrl ? crypto.createHash('sha256').update(c.frontDataUrl).digest('hex').slice(0, 16) : '',
      b: c.backDataUrl ? crypto.createHash('sha256').update(c.backDataUrl).digest('hex').slice(0, 16) : '',
    }));

    const effectiveQuality = req.printQuality ?? settings.printQuality;
    const qualityLabel = formatPrintQualityLabel(effectiveQuality);
    const fingerprint = this.computeFingerprint([
      'aadhaar_card',
      req.paperSize,
      req.printSides,
      req.fitMode,
      effectiveQuality,
      req.dpi ?? 0,
      req.printerName.toLowerCase(),
      copies,
      sideHashes,
    ]);

    if (settings.duplicateGuardEnabled && !req.forceDuplicate) {
      const dup = findRecentDuplicateJob(fingerprint, settings.duplicateGuardWindowSec);
      if (dup) {
        return {
          job: dup,
          duplicateWarning: true,
          message: `Duplicate submission prevented: this exact Aadhaar Card Print job was already submitted (${dup.shortId}) within the last ${settings.duplicateGuardWindowSec}s.`,
        };
      }
    }

    const now = new Date().toISOString();
    const { id, shortId } = this.makeJobId();

    // Privacy: NEVER store passwords, Aadhaar numbers, personal filenames, or card image contents in SQLite
    const job: PrintJobRecord = {
      id,
      shortId,
      documentName: docLabel,
      documentType: 'aadhaar_card',
      filePathsJson: '[]',
      fileCount: layout.cardCount,
      totalPages: layout.pageCount,
      printedPages: layout.pageCount,
      pageRange: `Sheet 1-${layout.pageCount} · ${layout.cardCount} card${layout.cardCount === 1 ? '' : 's'}`,
      printerName: req.printerName,
      copies,
      printSides: req.printSides,
      duplexBinding: effectiveBinding,
      paperSize: req.paperSize === '4R' ? '4R (4×6 in)' : 'A4',
      orientation: 'portrait',
      status: 'waiting',
      spoolerJobId: null,
      spoolerStatus: 'Waiting in ePoint queue',
      physicalVerificationNote: `Awaiting temporary ${qualityLabel.toLowerCase()} Aadhaar card sheet generation (auto-deleted after spooling).`,
      errorCode: null,
      errorMessage: null,
      warningsJson: '[]',
      fingerprint,
      submittedAt: now,
      updatedAt: now,
      completedAt: null,
    };

    insertJob(job);
    this.telemetryMetaMap.set(job.id, {
      fileFormat: 'AADHAAR',
      cardCategory: 'aadhaar',
      cardsCount: layout.cardCount,
    });
    this.emitUpdate();

    const runPromise = this.submissionChain.then(async () => {
      await this.executeAadhaarCardJob(job, req, copies);
    });
    this.submissionChain = runPromise.catch(() => {
      // keep chain alive
    });
    await runPromise;

    const latest = getJobById(job.id) ?? job;
    return { job: latest };
  }

  private async executeAadhaarCardJob(
    job: PrintJobRecord,
    req: AadhaarPrintJobRequest,
    copies: number
  ): Promise<void> {
    const fresh = getJobById(job.id);
    if (!fresh || fresh.status === 'cancelled') return;

    const settings = getSettings();
    const effectiveQuality = req.printQuality ?? settings.printQuality;
    fresh.status = 'processing';
    fresh.spoolerStatus = `Preparing ${formatPrintQualityLabel(effectiveQuality).toLowerCase()} Aadhaar card sheet...`;
    fresh.updatedAt = new Date().toISOString();
    updateJob(fresh);
    this.emitUpdate();

    let tempDirToClean = '';
    try {
      const built = await buildAadhaarTempPdf({
        paperSize: req.paperSize,
        printSides: req.printSides,
        fitMode: req.fitMode,
        cards: req.cards,
        printQuality: effectiveQuality,
        dpi: req.dpi,
        drawBorder: req.drawBorder !== false,
      });
      tempDirToClean = built.tempDir;

      fresh.spoolerStatus = 'Sending Aadhaar card sheet to Windows driver...';
      fresh.updatedAt = new Date().toISOString();
      updateJob(fresh);
      this.emitUpdate();

      const helperRes = await nativePrintPdf({
        filePath: built.pdfPath,
        printerName: req.printerName,
        jobTitle: `ePoint [${fresh.shortId}] Aadhaar Card Print`,
        copies,
        printSides: req.printSides,
        duplexBinding: 'long_edge',
        pageRange: 'all',
        paperSize: req.paperSize === '4R' ? '4x6' : 'A4',
        paperWidthMm: built.layout.paperWidthMm,
        paperHeightMm: built.layout.paperHeightMm,
        orientation: 'portrait',
        fitMode: 'actual',
        printQuality: effectiveQuality,
        dpi: req.dpi,
        allowFallbackToSimplex: Boolean(req.allowFallbackToSimplex),
        allowOfflineQueue: req.allowOfflineQueue ?? settings.allowOfflineSpooling,
        outputFilePath: req.outputFilePath,
      });

      const now = new Date().toISOString();
      fresh.spoolerJobId = helperRes.spoolerJobId;
      fresh.printedPages = helperRes.printedPageCount;
      fresh.warningsJson = JSON.stringify([...(built.warnings ?? []), ...(helperRes.warnings ?? [])]);
      fresh.updatedAt = now;

      if (helperRes.spoolerCompletedFast && !helperRes.spoolerJobId) {
        fresh.status = 'completed';
        fresh.completedAt = now;
        fresh.spoolerStatus = 'Spooler finished immediately';
        fresh.physicalVerificationNote =
          'Aadhaar card sheet accepted and finished by Windows Print Spooler without error. Temporary files deleted immediately.';
      } else {
        fresh.status = 'submitted';
        fresh.spoolerStatus = helperRes.spoolerStatus || 'Submitted to spooler';
        fresh.physicalVerificationNote =
          'Accepted by Windows Print Spooler — monitoring spooler status. Temporary files deleted immediately.';
      }

      updateJob(fresh);
      this.reportJobTelemetry(fresh, fresh.status === 'completed' ? 'job_completed' : 'job_submitted');
      this.emitUpdate();
      if (fresh.status === 'submitted') {
        this.ensurePolling();
      }
    } catch (err) {
      const now = new Date().toISOString();
      fresh.status = 'failed';
      fresh.errorCode = err instanceof HelperError ? err.code : 'AADHAAR_PRINT_FAILED';
      fresh.errorMessage = err instanceof Error ? err.message : 'Unexpected Aadhaar card print failure.';
      fresh.spoolerStatus = 'Failed';
      fresh.physicalVerificationNote = 'Aadhaar card job did not complete in the Windows Print Spooler.';
      fresh.updatedAt = now;
      fresh.completedAt = now;
      updateJob(fresh);
      this.reportJobTelemetry(fresh, 'job_failed');
      this.emitUpdate();
    } finally {
      // ALWAYS delete temporary Aadhaar print files immediately for privacy!
      if (tempDirToClean) {
        cleanupTempPath(tempDirToClean);
      }
    }
  }

  async submitPanCardJob(req: PanPrintJobRequest): Promise<SubmitResult> {
    const settings = getSettings();
    const usable = req.cards.filter((c) => Boolean(c.frontDataUrl || c.backDataUrl));
    if (usable.length === 0) {
      throw new Error('No unlocked PAN card front/back images ready to print.');
    }

    const layout = buildPanLayout(
      req.paperSize,
      req.printSides,
      req.cardSizeMode,
      usable,
      req.marginMm,
      req.gapMm
    );
    const copies = req.copies ?? 1;
    const effectiveBinding = req.printSides === 'duplex' ? 'long_edge' : 'none';
    const docLabel = formatPanJobName(layout.cardCount, req.paperSize, req.printSides);

    // Privacy-safe fingerprint: hash ephemeral image bytes without persisting PII or passwords
    const sideHashes = usable.map((c) => ({
      f: c.frontDataUrl ? crypto.createHash('sha256').update(c.frontDataUrl).digest('hex').slice(0, 16) : '',
      b: c.backDataUrl ? crypto.createHash('sha256').update(c.backDataUrl).digest('hex').slice(0, 16) : '',
    }));

    const effectiveQuality = req.printQuality ?? settings.printQuality;
    const qualityLabel = formatPrintQualityLabel(effectiveQuality);
    const fingerprint = this.computeFingerprint([
      'pan_card',
      req.paperSize,
      req.printSides,
      req.fitMode,
      req.cardSizeMode,
      req.marginMm ?? layout.marginMm,
      req.gapMm ?? layout.gapMm,
      effectiveQuality,
      req.dpi ?? 0,
      req.printerName.toLowerCase(),
      copies,
      sideHashes,
    ]);

    if (settings.duplicateGuardEnabled && !req.forceDuplicate) {
      const dup = findRecentDuplicateJob(fingerprint, settings.duplicateGuardWindowSec);
      if (dup) {
        return {
          job: dup,
          duplicateWarning: true,
          message: `Duplicate submission prevented: this exact PAN Card Print job was already submitted (${dup.shortId}) within the last ${settings.duplicateGuardWindowSec}s.`,
        };
      }
    }

    const now = new Date().toISOString();
    const { id, shortId } = this.makeJobId();

    // Privacy: NEVER store passwords, PAN numbers, personal filenames, or card image contents in SQLite
    const job: PrintJobRecord = {
      id,
      shortId,
      documentName: docLabel,
      documentType: 'pan_card',
      filePathsJson: '[]',
      fileCount: layout.cardCount,
      totalPages: layout.pageCount,
      printedPages: layout.pageCount,
      pageRange: `Sheet 1-${layout.pageCount} · ${layout.cardCount} card${layout.cardCount === 1 ? '' : 's'}`,
      printerName: req.printerName,
      copies,
      printSides: req.printSides,
      duplexBinding: effectiveBinding,
      paperSize: req.paperSize === '4R' ? '4R (4×6 in)' : 'A4',
      orientation: 'portrait',
      status: 'waiting',
      spoolerJobId: null,
      spoolerStatus: 'Waiting in ePoint queue',
      physicalVerificationNote: `Awaiting temporary ${qualityLabel.toLowerCase()} PAN card sheet generation (auto-deleted after spooling).`,
      errorCode: null,
      errorMessage: null,
      warningsJson: '[]',
      fingerprint,
      submittedAt: now,
      updatedAt: now,
      completedAt: null,
    };

    insertJob(job);
    this.telemetryMetaMap.set(job.id, {
      fileFormat: 'PAN',
      cardCategory: 'pan',
      cardsCount: layout.cardCount,
    });
    this.emitUpdate();

    const runPromise = this.submissionChain.then(async () => {
      await this.executePanCardJob(job, req, copies);
    });
    this.submissionChain = runPromise.catch(() => {
      // keep chain alive
    });
    await runPromise;

    const latest = getJobById(job.id) ?? job;
    return { job: latest };
  }

  private async executePanCardJob(
    job: PrintJobRecord,
    req: PanPrintJobRequest,
    copies: number
  ): Promise<void> {
    const fresh = getJobById(job.id);
    if (!fresh || fresh.status === 'cancelled') return;

    const settings = getSettings();
    const effectiveQuality = req.printQuality ?? settings.printQuality;
    fresh.status = 'processing';
    fresh.spoolerStatus = `Preparing ${formatPrintQualityLabel(effectiveQuality).toLowerCase()} PAN card sheet...`;
    fresh.updatedAt = new Date().toISOString();
    updateJob(fresh);
    this.emitUpdate();

    let tempDirToClean = '';
    try {
      const built = await buildPanTempPdf({
        paperSize: req.paperSize,
        printSides: req.printSides,
        fitMode: req.fitMode,
        cardSizeMode: req.cardSizeMode,
        marginMm: req.marginMm,
        gapMm: req.gapMm,
        cards: req.cards,
        printQuality: effectiveQuality,
        dpi: req.dpi,
        drawBorder: req.drawBorder !== false,
      });
      tempDirToClean = built.tempDir;

      fresh.spoolerStatus = 'Sending PAN card sheet to Windows driver...';
      fresh.updatedAt = new Date().toISOString();
      updateJob(fresh);
      this.emitUpdate();

      const helperRes = await nativePrintPdf({
        filePath: built.pdfPath,
        printerName: req.printerName,
        jobTitle: `ePoint [${fresh.shortId}] PAN Card Print`,
        copies,
        printSides: req.printSides,
        duplexBinding: 'long_edge',
        pageRange: 'all',
        paperSize: req.paperSize === '4R' ? '4x6' : 'A4',
        paperWidthMm: built.layout.paperWidthMm,
        paperHeightMm: built.layout.paperHeightMm,
        orientation: 'portrait',
        fitMode: 'actual',
        printQuality: effectiveQuality,
        dpi: req.dpi,
        allowFallbackToSimplex: Boolean(req.allowFallbackToSimplex),
        allowOfflineQueue: req.allowOfflineQueue ?? settings.allowOfflineSpooling,
        outputFilePath: req.outputFilePath,
      });

      const now = new Date().toISOString();
      fresh.spoolerJobId = helperRes.spoolerJobId;
      fresh.printedPages = helperRes.printedPageCount;
      fresh.warningsJson = JSON.stringify([...(built.warnings ?? []), ...(helperRes.warnings ?? [])]);
      fresh.updatedAt = now;

      if (helperRes.spoolerCompletedFast && !helperRes.spoolerJobId) {
        fresh.status = 'completed';
        fresh.completedAt = now;
        fresh.spoolerStatus = 'Spooler finished immediately';
        fresh.physicalVerificationNote =
          'PAN card sheet accepted and finished by Windows Print Spooler without error. Temporary files deleted immediately.';
      } else {
        fresh.status = 'submitted';
        fresh.spoolerStatus = helperRes.spoolerStatus || 'Submitted to spooler';
        fresh.physicalVerificationNote =
          'Accepted by Windows Print Spooler — monitoring spooler status. Temporary files deleted immediately.';
      }

      updateJob(fresh);
      this.reportJobTelemetry(fresh, fresh.status === 'completed' ? 'job_completed' : 'job_submitted');
      this.emitUpdate();
      if (fresh.status === 'submitted') {
        this.ensurePolling();
      }
    } catch (err) {
      const now = new Date().toISOString();
      fresh.status = 'failed';
      fresh.errorCode = err instanceof HelperError ? err.code : 'PAN_PRINT_FAILED';
      fresh.errorMessage = err instanceof Error ? err.message : 'Unexpected PAN card print failure.';
      fresh.spoolerStatus = 'Failed';
      fresh.physicalVerificationNote = 'PAN card job did not complete in the Windows Print Spooler.';
      fresh.updatedAt = now;
      fresh.completedAt = now;
      updateJob(fresh);
      this.reportJobTelemetry(fresh, 'job_failed');
      this.emitUpdate();
    } finally {
      // ALWAYS delete temporary PAN print files immediately for privacy!
      if (tempDirToClean) {
        cleanupTempPath(tempDirToClean);
      }
    }
  }

  async submitAyushmanCardJob(req: AyushmanPrintJobRequest): Promise<SubmitResult> {
    const settings = getSettings();
    const usable = req.cards.filter((c) => Boolean(c.frontDataUrl || c.backDataUrl));
    if (usable.length === 0) {
      throw new Error('No Ayushman card front/reverse images ready to print.');
    }

    const layout = buildAyushmanLayout(
      req.paperSize,
      req.printSides,
      req.cardSizeMode,
      usable,
      req.marginMm,
      req.gapMm
    );
    const copies = req.copies ?? 1;
    const effectiveBinding = req.printSides === 'duplex' ? 'long_edge' : 'none';
    const docLabel = formatAyushmanJobName(layout.cardCount, req.paperSize, req.printSides);

    // Privacy-safe fingerprint: hash ephemeral image bytes without persisting PII
    const sideHashes = usable.map((c) => ({
      f: c.frontDataUrl ? crypto.createHash('sha256').update(c.frontDataUrl).digest('hex').slice(0, 16) : '',
      b: c.backDataUrl ? crypto.createHash('sha256').update(c.backDataUrl).digest('hex').slice(0, 16) : '',
    }));

    const effectiveQuality = req.printQuality ?? settings.printQuality;
    const qualityLabel = formatPrintQualityLabel(effectiveQuality);
    const fingerprint = this.computeFingerprint([
      'ayushman_card',
      req.paperSize,
      req.printSides,
      req.fitMode,
      req.cardSizeMode,
      req.marginMm ?? layout.marginMm,
      req.gapMm ?? layout.gapMm,
      effectiveQuality,
      req.dpi ?? 0,
      req.printerName.toLowerCase(),
      copies,
      sideHashes,
    ]);

    if (settings.duplicateGuardEnabled && !req.forceDuplicate) {
      const dup = findRecentDuplicateJob(fingerprint, settings.duplicateGuardWindowSec);
      if (dup) {
        return {
          job: dup,
          duplicateWarning: true,
          message: `Duplicate submission prevented: this exact Ayushman Card Print job was already submitted (${dup.shortId}) within the last ${settings.duplicateGuardWindowSec}s.`,
        };
      }
    }

    const now = new Date().toISOString();
    const { id, shortId } = this.makeJobId();

    // Privacy: NEVER store personal filenames, beneficiary IDs, or card image contents in SQLite
    const job: PrintJobRecord = {
      id,
      shortId,
      documentName: docLabel,
      documentType: 'ayushman_card',
      filePathsJson: '[]',
      fileCount: layout.cardCount,
      totalPages: layout.pageCount,
      printedPages: layout.pageCount,
      pageRange: `Sheet 1-${layout.pageCount} · ${layout.cardCount} card${layout.cardCount === 1 ? '' : 's'}`,
      printerName: req.printerName,
      copies,
      printSides: req.printSides,
      duplexBinding: effectiveBinding,
      paperSize: req.paperSize === '4R' ? '4R (4×6 in)' : 'A4',
      orientation: 'portrait',
      status: 'waiting',
      spoolerJobId: null,
      spoolerStatus: 'Waiting in ePoint queue',
      physicalVerificationNote: `Awaiting temporary ${qualityLabel.toLowerCase()} Ayushman card sheet generation (auto-deleted after spooling).`,
      errorCode: null,
      errorMessage: null,
      warningsJson: '[]',
      fingerprint,
      submittedAt: now,
      updatedAt: now,
      completedAt: null,
    };

    insertJob(job);
    this.telemetryMetaMap.set(job.id, {
      fileFormat: 'AYUSHMAN',
      cardCategory: 'ayushman',
      cardsCount: layout.cardCount,
    });
    this.emitUpdate();

    const runPromise = this.submissionChain.then(async () => {
      await this.executeAyushmanCardJob(job, req, copies);
    });
    this.submissionChain = runPromise.catch(() => {
      // keep chain alive
    });
    await runPromise;

    const latest = getJobById(job.id) ?? job;
    return { job: latest };
  }

  private async executeAyushmanCardJob(
    job: PrintJobRecord,
    req: AyushmanPrintJobRequest,
    copies: number
  ): Promise<void> {
    const fresh = getJobById(job.id);
    if (!fresh || fresh.status === 'cancelled') return;

    const settings = getSettings();
    const effectiveQuality = req.printQuality ?? settings.printQuality;
    fresh.status = 'processing';
    fresh.spoolerStatus = `Preparing ${formatPrintQualityLabel(effectiveQuality).toLowerCase()} Ayushman card sheet...`;
    fresh.updatedAt = new Date().toISOString();
    updateJob(fresh);
    this.emitUpdate();

    let tempDirToClean = '';
    try {
      const built = await buildAyushmanTempPdf({
        paperSize: req.paperSize,
        printSides: req.printSides,
        fitMode: req.fitMode,
        cardSizeMode: req.cardSizeMode,
        marginMm: req.marginMm,
        gapMm: req.gapMm,
        cards: req.cards,
        printQuality: effectiveQuality,
        dpi: req.dpi,
        drawBorder: req.drawBorder !== false,
      });
      tempDirToClean = built.tempDir;

      fresh.spoolerStatus = 'Sending Ayushman card sheet to Windows driver...';
      fresh.updatedAt = new Date().toISOString();
      updateJob(fresh);
      this.emitUpdate();

      const helperRes = await nativePrintPdf({
        filePath: built.pdfPath,
        printerName: req.printerName,
        jobTitle: `ePoint [${fresh.shortId}] Ayushman Card Print`,
        copies,
        printSides: req.printSides,
        duplexBinding: 'long_edge',
        pageRange: 'all',
        paperSize: req.paperSize === '4R' ? '4x6' : 'A4',
        paperWidthMm: built.layout.paperWidthMm,
        paperHeightMm: built.layout.paperHeightMm,
        orientation: 'portrait',
        fitMode: 'actual',
        printQuality: effectiveQuality,
        dpi: req.dpi,
        allowFallbackToSimplex: Boolean(req.allowFallbackToSimplex),
        allowOfflineQueue: req.allowOfflineQueue ?? settings.allowOfflineSpooling,
        outputFilePath: req.outputFilePath,
      });

      const now = new Date().toISOString();
      fresh.spoolerJobId = helperRes.spoolerJobId;
      fresh.printedPages = helperRes.printedPageCount;
      fresh.warningsJson = JSON.stringify([...(built.warnings ?? []), ...(helperRes.warnings ?? [])]);
      fresh.updatedAt = now;

      if (helperRes.spoolerCompletedFast && !helperRes.spoolerJobId) {
        fresh.status = 'completed';
        fresh.completedAt = now;
        fresh.spoolerStatus = 'Spooler finished immediately';
        fresh.physicalVerificationNote =
          'Ayushman card sheet accepted and finished by Windows Print Spooler without error. Temporary files deleted immediately.';
      } else {
        fresh.status = 'submitted';
        fresh.spoolerStatus = helperRes.spoolerStatus || 'Submitted to spooler';
        fresh.physicalVerificationNote =
          'Accepted by Windows Print Spooler — monitoring spooler status. Temporary files deleted immediately.';
      }

      updateJob(fresh);
      this.reportJobTelemetry(fresh, fresh.status === 'completed' ? 'job_completed' : 'job_submitted');
      this.emitUpdate();
      if (fresh.status === 'submitted') {
        this.ensurePolling();
      }
    } catch (err) {
      const now = new Date().toISOString();
      fresh.status = 'failed';
      fresh.errorCode = err instanceof HelperError ? err.code : 'AYUSHMAN_PRINT_FAILED';
      fresh.errorMessage = err instanceof Error ? err.message : 'Unexpected Ayushman card print failure.';
      fresh.spoolerStatus = 'Failed';
      fresh.physicalVerificationNote = 'Ayushman card job did not complete in the Windows Print Spooler.';
      fresh.updatedAt = now;
      fresh.completedAt = now;
      updateJob(fresh);
      this.reportJobTelemetry(fresh, 'job_failed');
      this.emitUpdate();
    } finally {
      // ALWAYS delete temporary Ayushman print files immediately for privacy!
      if (tempDirToClean) {
        cleanupTempPath(tempDirToClean);
      }
    }
  }

  async submitVoterIdJob(req: VoterPrintJobRequest): Promise<SubmitResult> {
    const settings = getSettings();
    const usable = req.cards.filter((c) => Boolean(c.frontDataUrl || c.backDataUrl));
    if (usable.length === 0) {
      throw new Error('No Voter ID card front/back images ready to print.');
    }

    const layout = buildVoterLayout(
      req.paperSize,
      req.printSides,
      req.cardSizeMode,
      usable,
      req.marginMm,
      req.gapMm
    );
    const copies = req.copies ?? 1;
    const effectiveBinding = req.printSides === 'duplex' ? 'long_edge' : 'none';
    const docLabel = formatVoterJobName(layout.cardCount, req.paperSize, req.printSides);

    const sideHashes = usable.map((c) => ({
      f: c.frontDataUrl ? crypto.createHash('sha256').update(c.frontDataUrl).digest('hex').slice(0, 16) : '',
      b: c.backDataUrl ? crypto.createHash('sha256').update(c.backDataUrl).digest('hex').slice(0, 16) : '',
    }));

    const effectiveQuality = req.printQuality ?? settings.printQuality;
    const qualityLabel = formatPrintQualityLabel(effectiveQuality);
    const fingerprint = this.computeFingerprint([
      'voter_id',
      req.paperSize,
      req.printSides,
      req.fitMode,
      req.cardSizeMode,
      req.marginMm ?? layout.marginMm,
      req.gapMm ?? layout.gapMm,
      effectiveQuality,
      req.dpi ?? 0,
      req.printerName.toLowerCase(),
      copies,
      sideHashes,
    ]);

    if (settings.duplicateGuardEnabled && !req.forceDuplicate) {
      const dup = findRecentDuplicateJob(fingerprint, settings.duplicateGuardWindowSec);
      if (dup) {
        return {
          job: dup,
          duplicateWarning: true,
          message: `Duplicate submission prevented: this exact Voter ID Card Print job was already submitted (${dup.shortId}) within the last ${settings.duplicateGuardWindowSec}s.`,
        };
      }
    }

    const now = new Date().toISOString();
    const { id, shortId } = this.makeJobId();

    // Privacy: NEVER store passwords, EPIC numbers, names, addresses, or filenames in SQLite
    const job: PrintJobRecord = {
      id,
      shortId,
      documentName: docLabel,
      documentType: 'voter_id',
      filePathsJson: '[]',
      fileCount: layout.cardCount,
      totalPages: layout.pageCount,
      printedPages: layout.pageCount,
      pageRange: `Sheet 1-${layout.pageCount} · ${layout.cardCount} card${layout.cardCount === 1 ? '' : 's'}`,
      printerName: req.printerName,
      copies,
      printSides: req.printSides,
      duplexBinding: effectiveBinding,
      paperSize: req.paperSize === '4R' ? '4R (4×6 in)' : 'A4',
      orientation: 'portrait',
      status: 'waiting',
      spoolerJobId: null,
      spoolerStatus: 'Waiting in ePoint queue',
      physicalVerificationNote: `Awaiting temporary ${qualityLabel.toLowerCase()} Voter ID card sheet generation (auto-deleted after spooling).`,
      errorCode: null,
      errorMessage: null,
      warningsJson: '[]',
      fingerprint,
      submittedAt: now,
      updatedAt: now,
      completedAt: null,
    };

    insertJob(job);
    this.telemetryMetaMap.set(job.id, {
      fileFormat: 'VOTER_ID',
      cardCategory: 'voter',
      cardsCount: layout.cardCount,
    });
    this.emitUpdate();

    const runPromise = this.submissionChain.then(async () => {
      await this.executeVoterIdJob(job, req, copies);
    });
    this.submissionChain = runPromise.catch(() => {
      // keep chain alive
    });
    await runPromise;

    const latest = getJobById(job.id) ?? job;
    return { job: latest };
  }

  private async executeVoterIdJob(
    job: PrintJobRecord,
    req: VoterPrintJobRequest,
    copies: number
  ): Promise<void> {
    const fresh = getJobById(job.id);
    if (!fresh || fresh.status === 'cancelled') return;

    const settings = getSettings();
    const effectiveQuality = req.printQuality ?? settings.printQuality;
    fresh.status = 'processing';
    fresh.spoolerStatus = `Preparing ${formatPrintQualityLabel(effectiveQuality).toLowerCase()} Voter ID card sheet...`;
    fresh.updatedAt = new Date().toISOString();
    updateJob(fresh);
    this.emitUpdate();

    let tempDirToClean = '';
    try {
      const built = await buildVoterTempPdf({
        paperSize: req.paperSize,
        printSides: req.printSides,
        fitMode: req.fitMode,
        cardSizeMode: req.cardSizeMode,
        marginMm: req.marginMm,
        gapMm: req.gapMm,
        cards: req.cards,
        printQuality: effectiveQuality,
        dpi: req.dpi,
        drawBorder: req.drawBorder !== false,
      });
      tempDirToClean = built.tempDir;

      fresh.spoolerStatus = 'Sending Voter ID card sheet to Windows driver...';
      fresh.updatedAt = new Date().toISOString();
      updateJob(fresh);
      this.emitUpdate();

      const helperRes = await nativePrintPdf({
        filePath: built.pdfPath,
        printerName: req.printerName,
        jobTitle: `ePoint [${fresh.shortId}] Voter ID Card Print`,
        copies,
        printSides: req.printSides,
        duplexBinding: 'long_edge',
        pageRange: 'all',
        paperSize: req.paperSize === '4R' ? '4x6' : 'A4',
        paperWidthMm: built.layout.paperWidthMm,
        paperHeightMm: built.layout.paperHeightMm,
        orientation: 'portrait',
        fitMode: 'actual',
        printQuality: effectiveQuality,
        dpi: req.dpi,
        allowFallbackToSimplex: Boolean(req.allowFallbackToSimplex),
        allowOfflineQueue: req.allowOfflineQueue ?? settings.allowOfflineSpooling,
        outputFilePath: req.outputFilePath,
      });

      const now = new Date().toISOString();
      fresh.spoolerJobId = helperRes.spoolerJobId;
      fresh.printedPages = helperRes.printedPageCount;
      fresh.warningsJson = JSON.stringify([...(built.warnings ?? []), ...(helperRes.warnings ?? [])]);
      fresh.updatedAt = now;

      if (helperRes.spoolerCompletedFast && !helperRes.spoolerJobId) {
        fresh.status = 'completed';
        fresh.completedAt = now;
        fresh.spoolerStatus = 'Spooler finished immediately';
        fresh.physicalVerificationNote =
          'Voter ID card sheet accepted and finished by Windows Print Spooler without error. Temporary files deleted immediately.';
      } else {
        fresh.status = 'submitted';
        fresh.spoolerStatus = helperRes.spoolerStatus || 'Submitted to spooler';
        fresh.physicalVerificationNote =
          'Accepted by Windows Print Spooler — monitoring spooler status. Temporary files deleted immediately.';
      }

      updateJob(fresh);
      this.reportJobTelemetry(fresh, fresh.status === 'completed' ? 'job_completed' : 'job_submitted');
      this.emitUpdate();
      if (fresh.status === 'submitted') {
        this.ensurePolling();
      }
    } catch (err) {
      const now = new Date().toISOString();
      fresh.status = 'failed';
      fresh.errorCode = err instanceof HelperError ? err.code : 'VOTER_PRINT_FAILED';
      fresh.errorMessage = err instanceof Error ? err.message : 'Unexpected Voter ID card print failure.';
      fresh.spoolerStatus = 'Failed';
      fresh.physicalVerificationNote = 'Voter ID card job did not complete in the Windows Print Spooler.';
      fresh.updatedAt = now;
      fresh.completedAt = now;
      updateJob(fresh);
      this.reportJobTelemetry(fresh, 'job_failed');
      this.emitUpdate();
    } finally {
      if (tempDirToClean) {
        cleanupTempPath(tempDirToClean);
      }
    }
  }

  async cancelJob(jobId: string): Promise<{ ok: boolean; message: string; job: PrintJobRecord | null }> {
    const job = getJobById(jobId);
    if (!job) {
      return { ok: false, message: 'Job not found.', job: null };
    }
    if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
      return { ok: false, message: `Job is already ${job.status}.`, job };
    }

    const now = new Date().toISOString();
    if (job.status === 'waiting') {
      job.status = 'cancelled';
      job.spoolerStatus = 'Cancelled before submission';
      job.physicalVerificationNote = 'Removed before sending to Windows Print Spooler.';
      job.updatedAt = now;
      job.completedAt = now;
      updateJob(job);
      this.reportJobTelemetry(job, 'job_cancelled');
      this.emitUpdate();
      return { ok: true, message: 'Job cancelled before submission.', job };
    }

    if (job.spoolerJobId && job.printerName) {
      try {
        const res = await cancelSpoolerJob(job.printerName, job.spoolerJobId);
        if (res.cancelled) {
          job.status = 'cancelled';
          job.spoolerStatus = 'Cancelled in Windows Spooler';
          job.physicalVerificationNote = 'Cancellation requested in Windows Print Spooler.';
          job.updatedAt = now;
          job.completedAt = now;
          updateJob(job);
          this.reportJobTelemetry(job, 'job_cancelled');
          this.emitUpdate();
          return { ok: true, message: res.message, job };
        }
        return { ok: false, message: res.message, job };
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : 'Unable to cancel spooler job.',
          job,
        };
      }
    }

    return {
      ok: false,
      message: 'Job is currently transferring to the Windows driver and has no cancellable spooler ID yet.',
      job,
    };
  }

  async pollSpooler(): Promise<PrintJobRecord[]> {
    if (this.isPolling) return listQueueJobs(200);
    const submitted = listActiveJobs().filter((j) => j.status === 'submitted');
    if (submitted.length === 0) {
      this.maybeStopPolling();
      return listQueueJobs(200);
    }

    this.isPolling = true;
    try {
      const printerNames = Array.from(new Set(submitted.map((j) => j.printerName)));
      const { jobs: spoolerJobs } = await getSpoolerJobs(printerNames);
      const map = new Map<string, SpoolerJobInfo>();
      for (const sj of spoolerJobs) {
        map.set(`${sj.printerName.toLowerCase()}#${sj.spoolerJobId}`, sj);
      }

      let changed = false;
      const now = new Date().toISOString();

      for (const job of submitted) {
        if (!job.spoolerJobId) continue;
        const key = `${job.printerName.toLowerCase()}#${job.spoolerJobId}`;
        const sj = map.get(key);

        if (!sj) {
          // Left spooler without tracked error
          job.status = 'completed';
          job.spoolerStatus = 'Completed (left Windows Spooler)';
          job.physicalVerificationNote =
            'Job finished leaving the Windows Print Spooler without reported error. Physical paper output is not sensor-verified by standard Windows drivers.';
          job.updatedAt = now;
          job.completedAt = now;
          updateJob(job);
          this.reportJobTelemetry(job, 'job_completed');
          changed = true;
          continue;
        }

        if (sj.isDeleted || sj.isDeleting) {
          job.status = 'cancelled';
          job.spoolerStatus = sj.statusText;
          job.physicalVerificationNote = 'Job was cancelled in Windows Print Spooler.';
          job.updatedAt = now;
          job.completedAt = now;
          updateJob(job);
          this.reportJobTelemetry(job, 'job_cancelled');
          changed = true;
        } else if (sj.isInError || sj.isPaperOut || sj.isOffline || sj.isUserInterventionRequired) {
          // Keep monitoring if user fixes paper out, but clearly surface error status
          const errLabel = sj.statusText || 'Spooler error';
          if (job.spoolerStatus !== errLabel || job.status !== 'failed') {
            job.status = 'failed';
            job.errorCode = sj.isPaperOut
              ? 'PAPER_OUT'
              : sj.isOffline
                ? 'PRINTER_OFFLINE'
                : 'SPOOLER_ERROR';
            job.errorMessage = `Windows Print Spooler reported: ${errLabel}`;
            job.spoolerStatus = errLabel;
            job.physicalVerificationNote = 'Check printer power, connection, paper, or toner.';
            job.updatedAt = now;
            updateJob(job);
            this.reportJobTelemetry(job, 'job_failed');
            changed = true;
          }
        } else if (sj.isCompleted || sj.isPrinted) {
          job.status = 'completed';
          job.spoolerStatus = sj.statusText;
          job.physicalVerificationNote =
            'Windows Spooler reports job printed/completed. Physical paper output is not independently verified by standard Windows drivers.';
          job.updatedAt = now;
          job.completedAt = now;
          updateJob(job);
          this.reportJobTelemetry(job, 'job_completed');
          changed = true;
        } else if (job.spoolerStatus !== sj.statusText) {
          job.spoolerStatus = sj.statusText;
          job.updatedAt = now;
          updateJob(job);
          changed = true;
        }
      }

      if (changed) {
        this.emitUpdate();
      }
      this.maybeStopPolling();
    } catch {
      // Transient spooler poll failure — will retry on next interval
    } finally {
      this.isPolling = false;
    }

    return listQueueJobs(200);
  }
}

export const printQueueManager = new PrintQueueManager();
