import { z } from 'zod';
import type { PrintModuleId, JobReportStatus } from './types';

const MODULE_ENUM = z.enum([
  'document',
  'image',
  'passport',
  'aadhaar',
  'pan',
  'ayushman',
  'voter',
  'general',
]);

const JOB_STATUS_ENUM = z.enum([
  'waiting',
  'processing',
  'submitted',
  'completed',
  'failed',
  'cancelled',
]);

// Strip any potential PII patterns accidentally passed in free-text fields (Aadhaar 12-digit, PAN, EPIC, paths)
function sanitizeSafeToken(raw: string | undefined, maxLen = 48): string {
  if (!raw) return '';
  let clean = raw.replace(/[A-Za-z]:\\[^\s]+/g, '').replace(/\/[^\s]+\/[^\s]+/g, '');
  // Redact potential 12-digit Aadhaar or 10-char PAN numbers
  clean = clean.replace(/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g, '[redacted]');
  clean = clean.replace(/\b[A-Z]{5}\d{4}[A-Z]\b/g, '[redacted]');
  clean = clean.replace(/[^\w .+\-×/()]/g, '').trim();
  return clean.slice(0, maxLen);
}

const safeMetadataSchema = z
  .object({
    fileFormat: z.string().max(16).optional(),
    documentsCount: z.number().int().min(0).max(1000).optional(),
    imagesCount: z.number().int().min(0).max(1000).optional(),
    pagesCount: z.number().int().min(0).max(50000).optional(),
    sheetsCount: z.number().int().min(0).max(50000).optional(),
    copies: z.number().int().min(0).max(1000).optional(),
    printSides: z.enum(['single', 'duplex']).optional(),
    paperSize: z.string().max(32).optional(),
    printerModel: z.string().max(64).optional(),
    scanMode: z.string().max(32).optional(),
    enhancementUsed: z.boolean().optional(),
    photoSize: z.string().max(32).optional(),
    photoQty: z.number().int().min(0).max(5000).optional(),
    panOutputType: z.enum(['photo', 'signature']).optional(),
    cardCategory: z.enum(['aadhaar', 'pan', 'ayushman', 'voter']).optional(),
    cardsCount: z.number().int().min(0).max(500).optional(),
    sidesCount: z.number().int().min(0).max(1000).optional(),
    exportType: z.enum(['direct_print', 'pdf', 'jpg', 'png']).optional(),
    errorCode: z.string().max(48).optional(),
    appVersion: z.string().max(32).optional(),
  })
  .strict();

export const incomingUsageEventSchema = z.object({
  eventType: z
    .string()
    .min(2)
    .max(48)
    .regex(/^[a-z0-9_]+$/),
  module: MODULE_ENUM,
  timestamp: z.string().datetime().optional(),
  status: z.string().max(24).default('ok'),
  metadata: safeMetadataSchema.optional(),
});

export const incomingJobSummarySchema = z.object({
  jobShortId: z
    .string()
    .min(3)
    .max(24)
    .regex(/^[A-Z0-9-]+$/),
  module: MODULE_ENUM,
  fileFormat: z.string().max(16).optional().default(''),
  documentsCount: z.number().int().min(0).max(1000).default(1),
  pagesCount: z.number().int().min(0).max(50000).default(0),
  sheetsCount: z.number().int().min(0).max(50000).default(0),
  copies: z.number().int().min(1).max(1000).default(1),
  printSides: z.enum(['single', 'duplex']).default('single'),
  paperSize: z.string().max(32).default('A4'),
  printerModel: z.string().max(64).default(''),
  scanMode: z.string().max(32).optional().default(''),
  photoSize: z.string().max(32).optional().default(''),
  photoQty: z.number().int().min(0).max(5000).optional().default(0),
  cardCategory: z.enum(['', 'aadhaar', 'pan', 'ayushman', 'voter']).optional().default(''),
  cardsCount: z.number().int().min(0).max(500).optional().default(0),
  status: JOB_STATUS_ENUM,
  errorCode: z.string().max(48).optional().default(''),
  spoolerConfirmed: z.boolean().optional().default(false),
  submittedAt: z.string().datetime().optional(),
  completedAt: z.string().datetime().nullable().optional(),
});

export const desktopEventsBatchSchema = z.object({
  events: z.array(incomingUsageEventSchema).max(100).optional().default([]),
  jobs: z.array(incomingJobSummarySchema).max(50).optional().default([]),
  appVersion: z.string().max(32).optional(),
});

export function sanitizeUsageMetadata(raw: z.infer<typeof safeMetadataSchema> | undefined) {
  if (!raw) return {};
  return {
    ...(raw.fileFormat ? { fileFormat: sanitizeSafeToken(raw.fileFormat.toUpperCase(), 12) } : {}),
    ...(raw.documentsCount !== undefined ? { documentsCount: raw.documentsCount } : {}),
    ...(raw.imagesCount !== undefined ? { imagesCount: raw.imagesCount } : {}),
    ...(raw.pagesCount !== undefined ? { pagesCount: raw.pagesCount } : {}),
    ...(raw.sheetsCount !== undefined ? { sheetsCount: raw.sheetsCount } : {}),
    ...(raw.copies !== undefined ? { copies: raw.copies } : {}),
    ...(raw.printSides ? { printSides: raw.printSides } : {}),
    ...(raw.paperSize ? { paperSize: sanitizeSafeToken(raw.paperSize, 24) } : {}),
    ...(raw.printerModel ? { printerModel: sanitizeSafeToken(raw.printerModel, 56) } : {}),
    ...(raw.scanMode ? { scanMode: sanitizeSafeToken(raw.scanMode, 24) } : {}),
    ...(raw.enhancementUsed !== undefined ? { enhancementUsed: raw.enhancementUsed } : {}),
    ...(raw.photoSize ? { photoSize: sanitizeSafeToken(raw.photoSize, 24) } : {}),
    ...(raw.photoQty !== undefined ? { photoQty: raw.photoQty } : {}),
    ...(raw.panOutputType ? { panOutputType: raw.panOutputType } : {}),
    ...(raw.cardCategory ? { cardCategory: raw.cardCategory } : {}),
    ...(raw.cardsCount !== undefined ? { cardsCount: raw.cardsCount } : {}),
    ...(raw.sidesCount !== undefined ? { sidesCount: raw.sidesCount } : {}),
    ...(raw.exportType ? { exportType: raw.exportType } : {}),
    ...(raw.errorCode ? { errorCode: sanitizeSafeToken(raw.errorCode, 32) } : {}),
    ...(raw.appVersion ? { appVersion: sanitizeSafeToken(raw.appVersion, 24) } : {}),
  };
}

export function sanitizeJobFields(raw: z.infer<typeof incomingJobSummarySchema>): {
  jobShortId: string;
  module: PrintModuleId;
  fileFormat: string;
  documentsCount: number;
  pagesCount: number;
  sheetsCount: number;
  copies: number;
  printSides: 'single' | 'duplex';
  paperSize: string;
  printerModel: string;
  scanMode: string;
  photoSize: string;
  photoQty: number;
  cardCategory: string;
  cardsCount: number;
  status: JobReportStatus;
  errorCode: string;
  spoolerConfirmed: boolean;
  submittedAt: Date;
  completedAt: Date | null;
} {
  return {
    jobShortId: raw.jobShortId,
    module: raw.module,
    fileFormat: sanitizeSafeToken(raw.fileFormat.toUpperCase(), 12),
    documentsCount: raw.documentsCount,
    pagesCount: raw.pagesCount,
    sheetsCount: raw.sheetsCount,
    copies: raw.copies,
    printSides: raw.printSides,
    paperSize: sanitizeSafeToken(raw.paperSize, 24),
    printerModel: sanitizeSafeToken(raw.printerModel, 56),
    scanMode: sanitizeSafeToken(raw.scanMode, 24),
    photoSize: sanitizeSafeToken(raw.photoSize, 24),
    photoQty: raw.photoQty,
    cardCategory: raw.cardCategory,
    cardsCount: raw.cardsCount,
    status: raw.status,
    errorCode: sanitizeSafeToken(raw.errorCode, 32),
    spoolerConfirmed: raw.spoolerConfirmed,
    submittedAt: raw.submittedAt ? new Date(raw.submittedAt) : new Date(),
    completedAt: raw.completedAt ? new Date(raw.completedAt) : null,
  };
}

export function sanitizeDeviceName(raw: string | undefined): string {
  return sanitizeSafeToken(raw || 'Windows PC', 48) || 'Windows PC';
}
