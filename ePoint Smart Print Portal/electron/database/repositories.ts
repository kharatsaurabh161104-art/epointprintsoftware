import {
  AppSettings,
  DashboardStats,
  HistoryFilter,
  JobStatus,
  PrintJobRecord,
} from '../types';
import { queryAll, queryOne, runSql, persistDatabase } from './db';

export const DEFAULT_SETTINGS: AppSettings = {
  defaultPdfPrinter: '',
  defaultImagePrinter: '',
  defaultImagePaperSize: 'A4',
  printQuality: 'maximum',
  pdfRenderDpi: 600,
  duplicateGuardEnabled: true,
  duplicateGuardWindowSec: 60,
  confirmBeforeClearQueue: true,
  autoCleanTempFiles: true,
  allowOfflineSpooling: false,
};

function rowToJob(row: Record<string, unknown>): PrintJobRecord {
  return {
    id: String(row.id ?? ''),
    shortId: String(row.short_id ?? ''),
    documentName: String(row.document_name ?? ''),
    documentType:
      row.document_type === 'image_sequence'
        ? 'image_sequence'
        : row.document_type === 'passport_photo'
          ? 'passport_photo'
          : row.document_type === 'aadhaar_card'
            ? 'aadhaar_card'
            : row.document_type === 'pan_card'
              ? 'pan_card'
              : row.document_type === 'ayushman_card'
                ? 'ayushman_card'
                : row.document_type === 'voter_id'
                  ? 'voter_id'
                  : 'pdf',
    filePathsJson: String(row.file_paths_json ?? '[]'),
    fileCount: Number(row.file_count ?? 1),
    totalPages: Number(row.total_pages ?? 1),
    printedPages: Number(row.printed_pages ?? 1),
    pageRange: String(row.page_range ?? 'all'),
    printerName: String(row.printer_name ?? ''),
    copies: Number(row.copies ?? 1),
    printSides: (row.print_sides === 'duplex' ? 'duplex' : 'single'),
    duplexBinding: (row.duplex_binding === 'long_edge' || row.duplex_binding === 'short_edge'
      ? row.duplex_binding
      : 'none'),
    paperSize: String(row.paper_size ?? 'Default'),
    orientation: (row.orientation === 'portrait' || row.orientation === 'landscape'
      ? row.orientation
      : 'auto'),
    status: (row.status as JobStatus) ?? 'waiting',
    spoolerJobId: row.spooler_job_id === null || row.spooler_job_id === undefined
      ? null
      : Number(row.spooler_job_id),
    spoolerStatus: String(row.spooler_status ?? ''),
    physicalVerificationNote: String(row.physical_verification_note ?? ''),
    errorCode: row.error_code === null || row.error_code === undefined ? null : String(row.error_code),
    errorMessage: row.error_message === null || row.error_message === undefined ? null : String(row.error_message),
    warningsJson: String(row.warnings_json ?? '[]'),
    fingerprint: String(row.fingerprint ?? ''),
    submittedAt: String(row.submitted_at ?? ''),
    updatedAt: String(row.updated_at ?? ''),
    completedAt: row.completed_at === null || row.completed_at === undefined ? null : String(row.completed_at),
  };
}

export function insertJob(job: PrintJobRecord): void {
  runSql(
    `INSERT INTO print_jobs (
      id, short_id, document_name, document_type, file_paths_json, file_count,
      total_pages, printed_pages, page_range, printer_name, copies, print_sides,
      duplex_binding, paper_size, orientation, status, spooler_job_id,
      spooler_status, physical_verification_note, error_code, error_message,
      warnings_json, fingerprint, submitted_at, updated_at, completed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      job.id,
      job.shortId,
      job.documentName,
      job.documentType,
      job.filePathsJson,
      job.fileCount,
      job.totalPages,
      job.printedPages,
      job.pageRange,
      job.printerName,
      job.copies,
      job.printSides,
      job.duplexBinding,
      job.paperSize,
      job.orientation,
      job.status,
      job.spoolerJobId,
      job.spoolerStatus,
      job.physicalVerificationNote,
      job.errorCode,
      job.errorMessage,
      job.warningsJson,
      job.fingerprint,
      job.submittedAt,
      job.updatedAt,
      job.completedAt,
    ]
  );
}

export function updateJob(job: PrintJobRecord): void {
  runSql(
    `UPDATE print_jobs SET
      status = ?,
      spooler_job_id = ?,
      spooler_status = ?,
      physical_verification_note = ?,
      error_code = ?,
      error_message = ?,
      warnings_json = ?,
      printed_pages = ?,
      updated_at = ?,
      completed_at = ?
     WHERE id = ?`,
    [
      job.status,
      job.spoolerJobId,
      job.spoolerStatus,
      job.physicalVerificationNote,
      job.errorCode,
      job.errorMessage,
      job.warningsJson,
      job.printedPages,
      job.updatedAt,
      job.completedAt,
      job.id,
    ]
  );
}

export function getJobById(id: string): PrintJobRecord | null {
  const row = queryOne<Record<string, unknown>>(
    'SELECT * FROM print_jobs WHERE id = ?',
    [id]
  );
  return row ? rowToJob(row) : null;
}

export function listQueueJobs(limit = 200): PrintJobRecord[] {
  const rows = queryAll<Record<string, unknown>>(
    'SELECT * FROM print_jobs ORDER BY submitted_at DESC LIMIT ?',
    [limit]
  );
  return rows.map(rowToJob);
}

export function listActiveJobs(): PrintJobRecord[] {
  const rows = queryAll<Record<string, unknown>>(
    `SELECT * FROM print_jobs WHERE status IN ('waiting', 'processing', 'submitted') ORDER BY submitted_at ASC`
  );
  return rows.map(rowToJob);
}

export function findRecentDuplicateJob(fingerprint: string, windowSec: number): PrintJobRecord | null {
  const cutoffIso = new Date(Date.now() - windowSec * 1000).toISOString();
  const row = queryOne<Record<string, unknown>>(
    `SELECT * FROM print_jobs
     WHERE fingerprint = ?
       AND status IN ('waiting', 'processing', 'submitted', 'completed')
       AND submitted_at >= ?
     ORDER BY submitted_at DESC
     LIMIT 1`,
    [fingerprint, cutoffIso]
  );
  return row ? rowToJob(row) : null;
}

export function listHistory(filter: HistoryFilter = {}): PrintJobRecord[] {
  const clauses: string[] = [];
  const params: (string | number)[] = [];

  if (filter.search && filter.search.trim().length > 0) {
    clauses.push('(LOWER(document_name) LIKE ? OR LOWER(short_id) LIKE ? OR LOWER(printer_name) LIKE ?)');
    const like = `%${filter.search.trim().toLowerCase()}%`;
    params.push(like, like, like);
  }
  if (filter.status && filter.status !== 'all') {
    clauses.push('status = ?');
    params.push(filter.status);
  }
  if (filter.dateFrom) {
    clauses.push('submitted_at >= ?');
    params.push(`${filter.dateFrom}T00:00:00.000Z`);
  }
  if (filter.dateTo) {
    clauses.push('submitted_at <= ?');
    params.push(`${filter.dateTo}T23:59:59.999Z`);
  }

  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const limit = Math.max(1, Math.min(2000, filter.limit ?? 500));
  params.push(limit);

  const rows = queryAll<Record<string, unknown>>(
    `SELECT * FROM print_jobs ${where} ORDER BY submitted_at DESC LIMIT ?`,
    params
  );
  return rows.map(rowToJob);
}

export function clearHistory(keepActive = true): number {
  const countRow = queryOne<{ cnt: number }>(
    keepActive
      ? `SELECT COUNT(*) AS cnt FROM print_jobs WHERE status IN ('completed', 'failed', 'cancelled')`
      : `SELECT COUNT(*) AS cnt FROM print_jobs`
  );
  const removed = Number(countRow?.cnt ?? 0);
  if (keepActive) {
    runSql(`DELETE FROM print_jobs WHERE status IN ('completed', 'failed', 'cancelled')`);
  } else {
    runSql(`DELETE FROM print_jobs`);
  }
  return removed;
}

export function getDashboardStats(): DashboardStats {
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const todayIso = startOfToday.toISOString();

  const todayRow = queryOne<{
    total: number;
    completed: number;
    failed: number;
    pages: number;
  }>(
    `SELECT
      COUNT(*) AS total,
      SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed,
      SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed,
      SUM(CASE WHEN status IN ('submitted', 'completed') THEN (printed_pages * copies) ELSE 0 END) AS pages
     FROM print_jobs WHERE submitted_at >= ?`,
    [todayIso]
  );

  const activeRow = queryOne<{ cnt: number }>(
    `SELECT COUNT(*) AS cnt FROM print_jobs WHERE status IN ('waiting', 'processing', 'submitted')`
  );
  const totalFailedRow = queryOne<{ cnt: number }>(
    `SELECT COUNT(*) AS cnt FROM print_jobs WHERE status = 'failed'`
  );
  const totalRow = queryOne<{ cnt: number }>('SELECT COUNT(*) AS cnt FROM print_jobs');

  const recent = queryAll<Record<string, unknown>>(
    'SELECT * FROM print_jobs ORDER BY submitted_at DESC LIMIT 8'
  ).map(rowToJob);

  return {
    todayTotal: Number(todayRow?.total ?? 0),
    todayCompleted: Number(todayRow?.completed ?? 0),
    activeQueueCount: Number(activeRow?.cnt ?? 0),
    failedCount: Number(totalFailedRow?.cnt ?? 0),
    totalHistoryCount: Number(totalRow?.cnt ?? 0),
    totalPagesToday: Number(todayRow?.pages ?? 0),
    recentJobs: recent,
  };
}

export function getSettings(): AppSettings {
  const rows = queryAll<{ key: string; value: string }>('SELECT key, value FROM app_settings');
  const merged: AppSettings = { ...DEFAULT_SETTINGS };
  for (const row of rows) {
    try {
      const parsed = JSON.parse(row.value);
      switch (row.key) {
        case 'defaultPdfPrinter':
          if (typeof parsed === 'string') merged.defaultPdfPrinter = parsed;
          break;
        case 'defaultImagePrinter':
          if (typeof parsed === 'string') merged.defaultImagePrinter = parsed;
          break;
        case 'defaultImagePaperSize':
          if (typeof parsed === 'string') merged.defaultImagePaperSize = parsed;
          break;
        case 'printQuality':
          if (parsed === 'maximum' || parsed === 'high' || parsed === 'standard') {
            merged.printQuality = parsed;
          }
          break;
        case 'pdfRenderDpi':
          if (typeof parsed === 'number' && parsed >= 72 && parsed <= 4800) merged.pdfRenderDpi = parsed;
          break;
        case 'duplicateGuardEnabled':
          if (typeof parsed === 'boolean') merged.duplicateGuardEnabled = parsed;
          break;
        case 'duplicateGuardWindowSec':
          if (typeof parsed === 'number' && parsed >= 5 && parsed <= 3600) merged.duplicateGuardWindowSec = parsed;
          break;
        case 'confirmBeforeClearQueue':
          if (typeof parsed === 'boolean') merged.confirmBeforeClearQueue = parsed;
          break;
        case 'autoCleanTempFiles':
          if (typeof parsed === 'boolean') merged.autoCleanTempFiles = parsed;
          break;
        case 'allowOfflineSpooling':
          if (typeof parsed === 'boolean') merged.allowOfflineSpooling = parsed;
          break;
      }
    } catch {
      // ignore invalid setting entry
    }
  }
  return merged;
}

export function updateSettings(partial: Partial<AppSettings>): AppSettings {
  const now = new Date().toISOString();
  const entries = Object.entries(partial) as Array<[keyof AppSettings, unknown]>;
  for (const [key, value] of entries) {
    if (value === undefined) continue;
    runSql(
      `INSERT INTO app_settings (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [key, JSON.stringify(value), now],
      false
    );
  }
  persistDatabase();
  return getSettings();
}
