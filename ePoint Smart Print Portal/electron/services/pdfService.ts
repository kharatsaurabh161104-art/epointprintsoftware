import fs from 'fs';
import path from 'path';
import { PDFDocument } from 'pdf-lib';
import { InspectedPdf } from '../types';
import { validatePdfFile } from './fileService';

function estimatePageCountFallback(filePath: string): number {
  try {
    // Read file chunks cautiously to scan /Type /Page tokens without allocating huge strings
    const size = fs.statSync(filePath).size;
    if (size > 60 * 1024 * 1024) return 0;
    const buf = fs.readFileSync(filePath);
    const text = buf.toString('latin1');
    const matches = text.match(/\/Type\s*\/Page\b/g);
    return matches ? matches.length : 0;
  } catch {
    return 0;
  }
}

export async function inspectPdf(filePath: string): Promise<InspectedPdf> {
  const fileName = path.basename(filePath);
  const validation = validatePdfFile(filePath);
  if (!validation.ok) {
    return {
      path: filePath,
      fileName,
      fileSize: 0,
      pageCount: 0,
      isEncrypted: false,
      error: validation.error,
    };
  }

  try {
    const bytes = await fs.promises.readFile(filePath);
    const doc = await PDFDocument.load(bytes, {
      ignoreEncryption: true,
      updateMetadata: false,
    });
    const isEncrypted = doc.isEncrypted;
    const pageCount = doc.getPageCount();
    return {
      path: path.resolve(filePath),
      fileName,
      fileSize: validation.size,
      pageCount,
      isEncrypted,
    };
  } catch (err) {
    const fallback = estimatePageCountFallback(filePath);
    const msg = err instanceof Error ? err.message : 'Unable to parse PDF metadata.';
    if (fallback > 0) {
      return {
        path: path.resolve(filePath),
        fileName,
        fileSize: validation.size,
        pageCount: fallback,
        isEncrypted: /encrypt/i.test(msg),
      };
    }
    return {
      path: path.resolve(filePath),
      fileName,
      fileSize: validation.size,
      pageCount: 0,
      isEncrypted: /encrypt/i.test(msg),
      error: msg,
    };
  }
}

export async function inspectPdfs(filePaths: string[]): Promise<InspectedPdf[]> {
  const results: InspectedPdf[] = [];
  for (const fp of filePaths) {
    results.push(await inspectPdf(fp));
  }
  return results;
}

export function parsePageRange(
  pageRange: string,
  totalPages: number
): { ok: true; pages: number[]; normalized: string } | { ok: false; error: string } {
  const raw = (pageRange ?? '').trim();
  if (!raw || raw.toLowerCase() === 'all') {
    const pages = Array.from({ length: totalPages }, (_, i) => i + 1);
    return { ok: true, pages, normalized: 'all' };
  }

  const set = new Set<number>();
  const tokens = raw.split(',').map((t) => t.trim()).filter(Boolean);
  if (tokens.length === 0) {
    return { ok: false, error: 'Page range is empty.' };
  }

  for (const token of tokens) {
    if (/^\d+$/.test(token)) {
      const n = Number.parseInt(token, 10);
      if (n < 1 || n > totalPages) {
        return { ok: false, error: `Page ${n} is out of range (1–${totalPages}).` };
      }
      set.add(n);
      continue;
    }
    const m = token.match(/^(\d+)\s*-\s*(\d+)$/);
    if (!m) {
      return { ok: false, error: `Invalid page range entry "${token}". Use format like 1-3, 5, 8-10.` };
    }
    const start = Number.parseInt(m[1], 10);
    const end = Number.parseInt(m[2], 10);
    if (start < 1 || end > totalPages || start > end) {
      return { ok: false, error: `Range "${token}" is invalid for a ${totalPages}-page PDF.` };
    }
    for (let p = start; p <= end; p++) set.add(p);
  }

  const pages = Array.from(set).sort((a, b) => a - b);
  if (pages.length === 0) {
    return { ok: false, error: 'No pages selected.' };
  }
  return { ok: true, pages, normalized: raw };
}
