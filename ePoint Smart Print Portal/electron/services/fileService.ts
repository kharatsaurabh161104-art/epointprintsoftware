import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';

const TEMP_ROOT = path.join(os.tmpdir(), 'epoint-smart-print-portal');
const MAX_PDF_BYTES = 250 * 1024 * 1024; // 250 MB
const MAX_IMAGE_BYTES = 80 * 1024 * 1024; // 80 MB
const activeSessionTempDirs = new Set<string>();

export function readMagicBytes(filePath: string, length = 12): Buffer {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(length);
    const bytesRead = fs.readSync(fd, buf, 0, length, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    fs.closeSync(fd);
  }
}

export function validatePdfFile(filePath: string): { ok: true; size: number } | { ok: false; error: string } {
  try {
    if (!filePath || typeof filePath !== 'string') {
      return { ok: false, error: 'Invalid file path.' };
    }
    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) {
      return { ok: false, error: 'File does not exist.' };
    }
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) {
      return { ok: false, error: 'Selected path is not a file.' };
    }
    if (stat.size === 0) {
      return { ok: false, error: 'PDF file is empty.' };
    }
    if (stat.size > MAX_PDF_BYTES) {
      return { ok: false, error: 'PDF file exceeds the 250 MB safety limit.' };
    }
    if (path.extname(resolved).toLowerCase() !== '.pdf') {
      return { ok: false, error: 'Only .pdf files are supported in the PDF Printing module.' };
    }
    const header = readMagicBytes(resolved, 1024).toString('latin1');
    if (!header.includes('%PDF-')) {
      return { ok: false, error: 'File header is not a valid PDF document (%PDF- signature missing).' };
    }
    return { ok: true, size: stat.size };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Unable to read PDF file.' };
  }
}

export function validateImageFile(
  filePath: string
): { ok: true; size: number; detectedFormat: 'jpeg' | 'png' } | { ok: false; error: string } {
  try {
    if (!filePath || typeof filePath !== 'string') {
      return { ok: false, error: 'Invalid file path.' };
    }
    const resolved = path.resolve(filePath);
    if (!fs.existsSync(resolved)) {
      return { ok: false, error: 'File does not exist.' };
    }
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) {
      return { ok: false, error: 'Selected path is not a file.' };
    }
    if (stat.size === 0) {
      return { ok: false, error: 'Image file is empty.' };
    }
    if (stat.size > MAX_IMAGE_BYTES) {
      return { ok: false, error: 'Image file exceeds the 80 MB safety limit.' };
    }
    const ext = path.extname(resolved).toLowerCase();
    if (!['.jpg', '.jpeg', '.png'].includes(ext)) {
      return { ok: false, error: 'Only JPG, JPEG, and PNG images are supported.' };
    }
    const magic = readMagicBytes(resolved, 8);
    const isJpeg = magic.length >= 3 && magic[0] === 0xff && magic[1] === 0xd8 && magic[2] === 0xff;
    const isPng =
      magic.length >= 8 &&
      magic[0] === 0x89 &&
      magic[1] === 0x50 &&
      magic[2] === 0x4e &&
      magic[3] === 0x47 &&
      magic[4] === 0x0d &&
      magic[5] === 0x0a &&
      magic[6] === 0x1a &&
      magic[7] === 0x0a;

    if (!isJpeg && !isPng) {
      return { ok: false, error: 'File content does not match a valid JPEG or PNG image.' };
    }
    return { ok: true, size: stat.size, detectedFormat: isPng ? 'png' : 'jpeg' };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Unable to read image file.' };
  }
}

export function createTempJobDir(): string {
  const dir = path.join(TEMP_ROOT, crypto.randomUUID());
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  activeSessionTempDirs.add(dir);
  return dir;
}

export function writePrivateTempFile(filePath: string, data: Buffer | Uint8Array): void {
  fs.writeFileSync(filePath, data, { mode: 0o600 });
}

export function cleanupAllSessionTempDirs(): void {
  for (const dir of Array.from(activeSessionTempDirs)) {
    cleanupTempPath(dir);
    activeSessionTempDirs.delete(dir);
  }
}

export function cleanupTempPath(targetPath: string): void {
  try {
    if (!targetPath) return;
    const resolved = path.resolve(targetPath);
    const rootResolved = path.resolve(TEMP_ROOT);
    // Strict containment check so cleanup can NEVER delete files outside our temp root
    if (!resolved.startsWith(rootResolved + path.sep) && resolved !== rootResolved) {
      return;
    }
    if (fs.existsSync(resolved)) {
      fs.rmSync(resolved, { recursive: true, force: true });
    }
    activeSessionTempDirs.delete(resolved);
  } catch {
    // non-fatal cleanup error
  }
}

export function cleanupStaleTempDirs(maxAgeMs = 60 * 60 * 1000): void {
  try {
    if (!fs.existsSync(TEMP_ROOT)) return;
    const now = Date.now();
    for (const entry of fs.readdirSync(TEMP_ROOT)) {
      const full = path.join(TEMP_ROOT, entry);
      try {
        const st = fs.statSync(full);
        if (now - st.mtimeMs >= maxAgeMs) {
          fs.rmSync(full, { recursive: true, force: true });
        }
      } catch {
        // ignore individual entry error
      }
    }
  } catch {
    // ignore root scan error
  }
}

export function getTempRoot(): string {
  return TEMP_ROOT;
}
