import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { app } from 'electron';
import { FitMode, OrientationMode, PrinterInfo, PrintColorMode, PrintQualityMode, SpoolerJobInfo } from '../types';

export class HelperError extends Error {
  code: string;
  details: unknown;

  constructor(code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'HelperError';
    this.code = code;
    this.details = details;
  }
}

export function resolveHelperPath(): string {
  const candidates = [
    path.join(process.resourcesPath || '', 'print-helper', 'ePointPrintHelper.exe'),
    path.join(app.getAppPath(), 'native-print-helper', 'bin', 'ePointPrintHelper.exe'),
    path.join(process.cwd(), 'native-print-helper', 'bin', 'ePointPrintHelper.exe'),
  ];
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return candidates[0];
}

export function isHelperAvailable(): boolean {
  const p = resolveHelperPath();
  return Boolean(p && fs.existsSync(p));
}

async function invokeHelper<T>(payload: Record<string, unknown>, timeoutMs = 120000): Promise<T> {
  const exePath = resolveHelperPath();
  if (!fs.existsSync(exePath)) {
    throw new HelperError(
      'HELPER_MISSING',
      `Native Windows Print Helper not found at ${exePath}. Build native-print-helper/ePointPrintHelper.exe first.`
    );
  }

  return new Promise<T>((resolve, reject) => {
    const child = spawn(exePath, [], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child.kill();
      } catch {
        // ignore kill error
      }
      reject(new HelperError('HELPER_TIMEOUT', `Windows Print Helper timed out after ${Math.round(timeoutMs / 1000)}s.`));
    }, timeoutMs);

    child.stdout.on('data', (chunk: Buffer) => stdoutChunks.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => stderrChunks.push(chunk));

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new HelperError('HELPER_SPAWN_ERROR', `Failed to launch Windows Print Helper: ${err.message}`));
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);

      const rawOut = Buffer.concat(stdoutChunks).toString('utf8').trim();
      const rawErr = Buffer.concat(stderrChunks).toString('utf8').trim();

      if (!rawOut) {
        reject(
          new HelperError(
            'HELPER_EMPTY_OUTPUT',
            `Windows Print Helper exited (code ${code}) with no output.${rawErr ? ' ' + rawErr : ''}`
          )
        );
        return;
      }

      try {
        const parsed = JSON.parse(rawOut) as {
          ok: boolean;
          data?: T;
          error?: { code?: string; message?: string; details?: unknown };
        };
        if (parsed.ok) {
          resolve(parsed.data as T);
        } else {
          reject(
            new HelperError(
              parsed.error?.code || 'HELPER_ERROR',
              parsed.error?.message || 'Windows Print Helper reported an error.',
              parsed.error?.details
            )
          );
        }
      } catch {
        reject(
          new HelperError(
            'HELPER_INVALID_JSON',
            `Invalid JSON from Windows Print Helper (exit ${code}): ${rawOut.slice(0, 300)}`
          )
        );
      }
    });

    child.stdin.write(JSON.stringify(payload), 'utf8');
    child.stdin.end();
  });
}

export async function pingHelper(): Promise<Record<string, unknown>> {
  return invokeHelper<Record<string, unknown>>({ command: 'ping' }, 10000);
}

export async function listWindowsPrinters(): Promise<{ printers: PrinterInfo[]; defaultPrinter: string }> {
  return invokeHelper<{ printers: PrinterInfo[]; defaultPrinter: string }>({ command: 'list-printers' }, 30000);
}

export async function getPrinterCapabilities(printerName: string): Promise<Record<string, unknown>> {
  return invokeHelper<Record<string, unknown>>(
    { command: 'printer-capabilities', printerName },
    20000
  );
}

export interface NativePrintPdfArgs {
  filePath: string;
  printerName: string;
  jobTitle: string;
  copies: number;
  printSides: 'single' | 'duplex';
  duplexBinding: 'long_edge' | 'short_edge';
  pageRange: string;
  paperSize?: string;
  paperWidthMm?: number;
  paperHeightMm?: number;
  orientation?: OrientationMode;
  fitMode?: FitMode;
  printQuality?: PrintQualityMode;
  colorMode?: PrintColorMode;
  dpi?: number;
  allowFallbackToSimplex?: boolean;
  allowOfflineQueue?: boolean;
  outputFilePath?: string;
}

export interface NativePrintPdfResult {
  printerName: string;
  jobTitle: string;
  spoolerJobId: number | null;
  spoolerJobIds: number[];
  spoolerCompletedFast: boolean;
  spoolerStatus: string;
  totalPdfPages: number;
  printedPageCount: number;
  printedPages: number[];
  copies: number;
  effectiveSides: 'single' | 'duplex';
  effectiveBinding: 'long_edge' | 'short_edge' | 'none';
  effectiveOrientation: 'portrait' | 'landscape';
  dpi: number;
  targetDpi?: number;
  maxDriverDpi?: number;
  printQuality?: PrintQualityMode;
  outputQuality?: string;
  selectedPrinterResolution?: string;
  renderedBands?: number;
  outputFilePath: string | null;
  warnings: string[];
}

export async function nativePrintPdf(args: NativePrintPdfArgs): Promise<NativePrintPdfResult> {
  return invokeHelper<NativePrintPdfResult>(
    {
      command: 'print-pdf',
      ...args,
    },
    300000 // up to 5 min for very large PDFs / high-DPI batches
  );
}

export async function getSpoolerJobs(printerNames?: string[]): Promise<{ jobs: SpoolerJobInfo[] }> {
  return invokeHelper<{ jobs: SpoolerJobInfo[] }>(
    {
      command: 'get-jobs',
      printerNames: printerNames ?? [],
    },
    15000
  );
}

export async function cancelSpoolerJob(
  printerName: string,
  spoolerJobId: number
): Promise<{ cancelled: boolean; spoolerJobId: number; printerName: string; message: string }> {
  return invokeHelper(
    {
      command: 'cancel-job',
      printerName,
      spoolerJobId,
    },
    15000
  );
}
