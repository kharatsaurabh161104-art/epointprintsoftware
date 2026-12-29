import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import sharp from 'sharp';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { ConversionEngineStatus, DocumentCategory, InspectedDocument } from '../types';
import { cleanupTempPath, createTempJobDir, readMagicBytes, writePrivateTempFile } from './fileService';
import { inspectPdf } from './pdfService';
import { recordUsageEvent } from './trialAuthService';

const execFileAsync = promisify(execFile);

const MM_TO_PT = 72 / 25.4;
const MAX_OFFICE_BYTES = 150 * 1024 * 1024;
const MAX_IMAGE_BYTES = 80 * 1024 * 1024;
const MAX_TEXT_BYTES = 20 * 1024 * 1024;

export const SUPPORTED_DOCUMENT_EXTENSIONS = [
  '.pdf',
  '.doc',
  '.docx',
  '.ppt',
  '.pptx',
  '.xls',
  '.xlsx',
  '.jpg',
  '.jpeg',
  '.png',
  '.bmp',
  '.tif',
  '.tiff',
  '.txt',
] as const;

const PAPER_DIMS_MM: Record<string, { w: number; h: number }> = {
  A4: { w: 210, h: 297 },
  Letter: { w: 215.9, h: 279.4 },
  Legal: { w: 215.9, h: 355.6 },
  A5: { w: 148, h: 210 },
  A3: { w: 297, h: 420 },
  Default: { w: 210, h: 297 },
};

let cachedEngineStatus: { checkedAt: number; status: ConversionEngineStatus } | null = null;
const ENGINE_CACHE_MS = 30_000;

export function classifyDocumentExtension(extLower: string): {
  category: DocumentCategory;
  formatLabel: string;
} | null {
  switch (extLower) {
    case '.pdf':
      return { category: 'pdf', formatLabel: 'PDF' };
    case '.doc':
      return { category: 'word', formatLabel: 'DOC' };
    case '.docx':
      return { category: 'word', formatLabel: 'DOCX' };
    case '.ppt':
      return { category: 'powerpoint', formatLabel: 'PPT' };
    case '.pptx':
      return { category: 'powerpoint', formatLabel: 'PPTX' };
    case '.xls':
      return { category: 'excel', formatLabel: 'XLS' };
    case '.xlsx':
      return { category: 'excel', formatLabel: 'XLSX' };
    case '.jpg':
    case '.jpeg':
      return { category: 'image', formatLabel: 'JPG' };
    case '.png':
      return { category: 'image', formatLabel: 'PNG' };
    case '.bmp':
      return { category: 'image', formatLabel: 'BMP' };
    case '.tif':
    case '.tiff':
      return { category: 'image', formatLabel: 'TIFF' };
    case '.txt':
      return { category: 'text', formatLabel: 'TXT' };
    default:
      return null;
  }
}

function findLibreOfficePath(): string | null {
  const candidates = [
    'C:\\Program Files\\LibreOffice\\program\\soffice.exe',
    'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'LibreOffice', 'program', 'soffice.exe'),
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  const pathEnv = process.env.PATH || '';
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) continue;
    const p = path.join(dir.trim(), 'soffice.exe');
    if (fs.existsSync(p)) return p;
  }
  return null;
}

async function detectMsOfficeCom(): Promise<{ word: boolean; excel: boolean; powerpoint: boolean }> {
  if (process.platform !== 'win32') {
    return { word: false, excel: false, powerpoint: false };
  }
  try {
    const ps = [
      '$w = ($null -ne [Type]::GetTypeFromProgID("Word.Application"))',
      '$e = ($null -ne [Type]::GetTypeFromProgID("Excel.Application"))',
      '$p = ($null -ne [Type]::GetTypeFromProgID("PowerPoint.Application"))',
      'Write-Output "$w,$e,$p"',
    ].join('; ');
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', ps],
      { timeout: 8000, windowsHide: true }
    );
    const parts = stdout.trim().toLowerCase().split(',');
    return {
      word: parts[0] === 'true',
      excel: parts[1] === 'true',
      powerpoint: parts[2] === 'true',
    };
  } catch {
    return { word: false, excel: false, powerpoint: false };
  }
}

export async function getConversionEngineStatus(forceRefresh = false): Promise<ConversionEngineStatus> {
  if (!forceRefresh && cachedEngineStatus && Date.now() - cachedEngineStatus.checkedAt < ENGINE_CACHE_MS) {
    return cachedEngineStatus.status;
  }

  const libreOfficePath = findLibreOfficePath();
  const msOffice = await detectMsOfficeCom();
  const hasAnyMsOffice = msOffice.word || msOffice.excel || msOffice.powerpoint;
  const officeSupported = Boolean(libreOfficePath || hasAnyMsOffice);

  let summary = '';
  if (libreOfficePath) {
    summary = 'LibreOffice Headless ready (DOC/DOCX, PPT/PPTX, XLS/XLSX)';
  } else if (msOffice.word && msOffice.excel && msOffice.powerpoint) {
    summary = 'Microsoft Office native PDF export ready (Word, Excel & PowerPoint)';
  } else if (hasAnyMsOffice) {
    const readyList = [
      msOffice.word ? 'Word' : '',
      msOffice.excel ? 'Excel' : '',
      msOffice.powerpoint ? 'PowerPoint' : '',
    ].filter(Boolean);
    summary = `Partial Microsoft Office ready (${readyList.join(', ')}) — install LibreOffice for all Office formats`;
  } else {
    summary = 'No Office conversion engine detected — install LibreOffice (free) or Microsoft Office to print DOC/PPT/XLS files';
  }

  const status: ConversionEngineStatus = {
    libreOfficeAvailable: Boolean(libreOfficePath),
    libreOfficePath,
    msOffice,
    officeSupported,
    builtInFormats: ['PDF', 'TXT', 'JPG', 'PNG', 'BMP', 'TIFF'],
    summary,
  };
  cachedEngineStatus = { checkedAt: Date.now(), status };
  return status;
}

function resolvePaperDimsMm(paperSize?: string): { w: number; h: number } {
  if (!paperSize) return PAPER_DIMS_MM.A4;
  return PAPER_DIMS_MM[paperSize] ?? PAPER_DIMS_MM.A4;
}

/**
 * Pure-Node decoder for uncompressed Windows BMP files (1, 4, 8, 24, 32-bit BI_RGB / BI_BITFIELDS)
 * because Windows sharp/libvips builds do not include a BMP reader.
 */
function decodeBmpToRgba(buf: Buffer): { data: Buffer; width: number; height: number } {
  if (buf.length < 54 || buf[0] !== 0x42 || buf[1] !== 0x4d) {
    throw new Error('Invalid BMP file signature.');
  }
  const pixelOffset = buf.readUInt32LE(10);
  const dibSize = buf.readUInt32LE(14);
  if (dibSize < 40 || 14 + dibSize > buf.length) {
    throw new Error('Unsupported or corrupted BMP header.');
  }
  const width = buf.readInt32LE(18);
  const rawHeight = buf.readInt32LE(22);
  const planes = buf.readUInt16LE(26);
  const bpp = buf.readUInt16LE(28);
  const compression = buf.readUInt32LE(30);
  const topDown = rawHeight < 0;
  const height = Math.abs(rawHeight);

  if (width <= 0 || height <= 0 || width > 20000 || height > 20000 || planes !== 1) {
    throw new Error('Invalid BMP dimensions.');
  }
  if (compression !== 0 && compression !== 3) {
    throw new Error('Compressed BMP formats (RLE) are not supported. Save as standard BMP or PNG.');
  }
  if (![1, 4, 8, 24, 32].includes(bpp)) {
    throw new Error(`Unsupported BMP bit depth (${bpp}-bit).`);
  }

  const paletteOffset = 14 + dibSize;
  const paletteCount = bpp <= 8 ? buf.readUInt32LE(46) || (1 << bpp) : 0;
  const readPalette = (idx: number): [number, number, number] => {
    if (paletteCount > 0 && idx >= paletteCount) return [0, 0, 0];
    const o = paletteOffset + idx * 4;
    if (o + 3 >= buf.length) return [0, 0, 0];
    return [buf[o + 2], buf[o + 1], buf[o]];
  };

  const rowStride = Math.floor((bpp * width + 31) / 32) * 4;
  if (pixelOffset + rowStride * height > buf.length) {
    throw new Error('BMP file is truncated or corrupted.');
  }

  const out = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    const srcRow = topDown ? y : height - 1 - y;
    const rowStart = pixelOffset + srcRow * rowStride;
    for (let x = 0; x < width; x++) {
      const dst = (y * width + x) * 4;
      if (bpp === 24) {
        const o = rowStart + x * 3;
        out[dst] = buf[o + 2];
        out[dst + 1] = buf[o + 1];
        out[dst + 2] = buf[o];
        out[dst + 3] = 255;
      } else if (bpp === 32) {
        const o = rowStart + x * 4;
        out[dst] = buf[o + 2];
        out[dst + 1] = buf[o + 1];
        out[dst + 2] = buf[o];
        out[dst + 3] = 255; // BMP 32-bit often stores reserved 0 in alpha byte; keep opaque for print
      } else if (bpp === 8) {
        const [r, g, b] = readPalette(buf[rowStart + x]);
        out[dst] = r;
        out[dst + 1] = g;
        out[dst + 2] = b;
        out[dst + 3] = 255;
      } else if (bpp === 4) {
        const byte = buf[rowStart + (x >> 1)];
        const idx = x % 2 === 0 ? byte >> 4 : byte & 0x0f;
        const [r, g, b] = readPalette(idx);
        out[dst] = r;
        out[dst + 1] = g;
        out[dst + 2] = b;
        out[dst + 3] = 255;
      } else {
        const byte = buf[rowStart + (x >> 3)];
        const bit = (byte >> (7 - (x & 7))) & 1;
        const [r, g, b] = readPalette(bit);
        out[dst] = r;
        out[dst + 1] = g;
        out[dst + 2] = b;
        out[dst + 3] = 255;
      }
    }
  }
  return { data: out, width, height };
}

function validateImageMagic(filePath: string, extLower: string): { ok: true } | { ok: false; error: string } {
  const m = readMagicBytes(filePath, 12);
  if (extLower === '.jpg' || extLower === '.jpeg') {
    if (m.length >= 3 && m[0] === 0xff && m[1] === 0xd8 && m[2] === 0xff) return { ok: true };
    return { ok: false, error: 'File content does not match a valid JPEG image.' };
  }
  if (extLower === '.png') {
    if (
      m.length >= 8 &&
      m[0] === 0x89 && m[1] === 0x50 && m[2] === 0x4e && m[3] === 0x47 &&
      m[4] === 0x0d && m[5] === 0x0a && m[6] === 0x1a && m[7] === 0x0a
    ) return { ok: true };
    return { ok: false, error: 'File content does not match a valid PNG image.' };
  }
  if (extLower === '.bmp') {
    if (m.length >= 2 && m[0] === 0x42 && m[1] === 0x4d) return { ok: true };
    return { ok: false, error: 'File content does not match a valid BMP image.' };
  }
  if (extLower === '.tif' || extLower === '.tiff') {
    const le = m.length >= 4 && m[0] === 0x49 && m[1] === 0x49 && m[2] === 0x2a && m[3] === 0x00;
    const be = m.length >= 4 && m[0] === 0x4d && m[1] === 0x4d && m[2] === 0x00 && m[3] === 0x2a;
    if (le || be) return { ok: true };
    return { ok: false, error: 'File content does not match a valid TIFF image.' };
  }
  return { ok: false, error: `Unsupported image extension: ${extLower}` };
}

function validateOfficeMagic(filePath: string, extLower: string): { ok: true } | { ok: false; error: string } {
  const m = readMagicBytes(filePath, 16);
  const isZip = m.length >= 4 && m[0] === 0x50 && m[1] === 0x4b && (m[2] === 0x03 || m[2] === 0x05 || m[2] === 0x07);
  const isOle2 =
    m.length >= 8 &&
    m[0] === 0xd0 && m[1] === 0xcf && m[2] === 0x11 && m[3] === 0xe0 &&
    m[4] === 0xa1 && m[5] === 0xb1 && m[6] === 0x1a && m[7] === 0xe1;
  const asciiHead = m.toString('latin1').trimStart();
  const isRtfOrXml = asciiHead.startsWith('{\\rtf') || asciiHead.startsWith('<?xml');

  if (['.docx', '.pptx', '.xlsx'].includes(extLower)) {
    if (!isZip) {
      return { ok: false, error: `File content is not a valid ${extLower.toUpperCase().slice(1)} document (corrupted or renamed file).` };
    }
    return { ok: true };
  }
  if (extLower === '.doc' || extLower === '.xls') {
    if (isOle2 || isRtfOrXml || isZip) return { ok: true };
    return { ok: false, error: `File content is not a valid ${extLower.toUpperCase().slice(1)} document (corrupted or renamed file).` };
  }
  if (extLower === '.ppt') {
    if (isOle2 || isZip) return { ok: true };
    return { ok: false, error: 'File content is not a valid PPT presentation (corrupted or renamed file).' };
  }
  return { ok: false, error: `Unsupported Office format: ${extLower}` };
}

async function convertImageToPdf(
  filePath: string,
  extLower: string,
  paperSize?: string
): Promise<{ pdfPath: string; tempDir: string }> {
  const tempDir = createTempJobDir();
  try {
    const dims = resolvePaperDimsMm(paperSize);
    const pdfDoc = await PDFDocument.create();
    pdfDoc.setTitle('ePoint Document Print');
    pdfDoc.setCreator('ePoint Smart Print Portal');
    pdfDoc.setProducer('ePoint Smart Print Portal (Lossless Image PDF)');

    const pagePngs: Buffer[] = [];
    if (extLower === '.bmp') {
      const rawBytes = await fs.promises.readFile(filePath);
      const decoded = decodeBmpToRgba(rawBytes);
      const pngBuf = await sharp(decoded.data, {
        raw: { width: decoded.width, height: decoded.height, channels: 4 },
      })
        .flatten({ background: { r: 255, g: 255, b: 255 } })
        .png({ compressionLevel: 4 })
        .toBuffer();
      pagePngs.push(pngBuf);
    } else if (extLower === '.tif' || extLower === '.tiff') {
      const meta = await sharp(filePath, { failOn: 'none' }).metadata();
      const pageCount = Math.max(1, Math.min(200, meta.pages ?? 1));
      for (let p = 0; p < pageCount; p++) {
        const pngBuf = await sharp(filePath, { page: p, failOn: 'none' })
          .rotate()
          .flatten({ background: { r: 255, g: 255, b: 255 } })
          .png({ compressionLevel: 4 })
          .toBuffer();
        pagePngs.push(pngBuf);
      }
    } else {
      // JPG / JPEG / PNG — preserve native resolution losslessly inside PDF (no downscaling / no JPEG recompression)
      const pngBuf = await sharp(filePath, { failOn: 'none' })
        .rotate()
        .flatten({ background: { r: 255, g: 255, b: 255 } })
        .png({ compressionLevel: 4 })
        .toBuffer();
      pagePngs.push(pngBuf);
    }

    const marginPt = 6 * MM_TO_PT;
    for (const pngBuf of pagePngs) {
      const embedded = await pdfDoc.embedPng(pngBuf);
      const landscape = embedded.width > embedded.height;
      const pageWpt = (landscape ? Math.max(dims.w, dims.h) : Math.min(dims.w, dims.h)) * MM_TO_PT;
      const pageHpt = (landscape ? Math.min(dims.w, dims.h) : Math.max(dims.w, dims.h)) * MM_TO_PT;
      const page = pdfDoc.addPage([pageWpt, pageHpt]);
      page.drawRectangle({ x: 0, y: 0, width: pageWpt, height: pageHpt, color: rgb(1, 1, 1) });

      const availW = Math.max(10, pageWpt - marginPt * 2);
      const availH = Math.max(10, pageHpt - marginPt * 2);
      const scale = Math.min(availW / embedded.width, availH / embedded.height);
      const drawW = embedded.width * scale;
      const drawH = embedded.height * scale;
      page.drawImage(embedded, {
        x: (pageWpt - drawW) / 2,
        y: (pageHpt - drawH) / 2,
        width: drawW,
        height: drawH,
      });
    }

    const pdfBytes = await pdfDoc.save({ useObjectStreams: false });
    const pdfPath = path.join(tempDir, 'document.pdf');
    writePrivateTempFile(pdfPath, pdfBytes);
    return { pdfPath, tempDir };
  } catch (err) {
    cleanupTempPath(tempDir);
    throw err;
  }
}

function decodeTextBuffer(buf: Buffer): string {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return buf.subarray(2).toString('utf16le');
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    // Swap bytes for UTF-16BE
    const swapped = Buffer.alloc(buf.length - 2);
    for (let i = 2; i + 1 < buf.length; i += 2) {
      swapped[i - 2] = buf[i + 1];
      swapped[i - 1] = buf[i];
    }
    return swapped.toString('utf16le');
  }
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return buf.subarray(3).toString('utf8');
  }
  // Reject clearly binary files renamed to .txt
  const sampleLen = Math.min(buf.length, 4096);
  let nulCount = 0;
  for (let i = 0; i < sampleLen; i++) {
    if (buf[i] === 0) nulCount++;
  }
  if (sampleLen > 0 && nulCount > sampleLen * 0.05) {
    throw new Error('File appears to contain binary data rather than plain text (.txt).');
  }
  return buf.toString('utf8');
}

function sanitizeForWinAnsi(line: string): string {
  return line
    .replace(/\t/g, '    ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2022/g, '*')
    .replace(/\u00A0/g, ' ')
    .replace(/\u20B9/g, 'Rs.')
    .replace(/[^\x20-\x7E\xA1-\xFF]/g, '?');
}

async function convertTextToPdf(filePath: string, paperSize?: string): Promise<{ pdfPath: string; tempDir: string }> {
  const tempDir = createTempJobDir();
  try {
    const rawBuf = await fs.promises.readFile(filePath);
    const decoded = decodeTextBuffer(rawBuf).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const dims = resolvePaperDimsMm(paperSize);
    const pageWpt = dims.w * MM_TO_PT;
    const pageHpt = dims.h * MM_TO_PT;
    const marginPt = 15 * MM_TO_PT;
    const maxWidthPt = Math.max(80, pageWpt - marginPt * 2);

    const pdfDoc = await PDFDocument.create();
    pdfDoc.setTitle('ePoint Text Document Print');
    pdfDoc.setCreator('ePoint Smart Print Portal');
    pdfDoc.setProducer('ePoint Smart Print Portal (TXT Pagination)');

    const font = await pdfDoc.embedFont(StandardFonts.Courier);
    const fontSize = 10;
    const lineHeight = 14;
    const linesPerPage = Math.max(1, Math.floor((pageHpt - marginPt * 2) / lineHeight));

    const wrappedLines: string[] = [];
    for (const rawLine of decoded.split('\n')) {
      const clean = sanitizeForWinAnsi(rawLine);
      if (clean.length === 0) {
        wrappedLines.push('');
        continue;
      }
      if (font.widthOfTextAtSize(clean, fontSize) <= maxWidthPt) {
        wrappedLines.push(clean);
        continue;
      }
      // Word-wrap with hard-split fallback for very long unbroken tokens
      let current = '';
      const words = clean.split(/( +)/);
      for (const piece of words) {
        const candidate = current + piece;
        if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidthPt) {
          current = candidate;
        } else {
          if (current.length > 0) {
            wrappedLines.push(current.trimEnd());
            current = piece.trimStart();
          } else {
            current = piece;
          }
          while (current.length > 0 && font.widthOfTextAtSize(current, fontSize) > maxWidthPt) {
            let cut = Math.max(1, Math.floor((current.length * maxWidthPt) / font.widthOfTextAtSize(current, fontSize)));
            while (cut > 1 && font.widthOfTextAtSize(current.slice(0, cut), fontSize) > maxWidthPt) cut--;
            wrappedLines.push(current.slice(0, cut));
            current = current.slice(cut);
          }
        }
      }
      if (current.length > 0) wrappedLines.push(current.trimEnd());
    }

    if (wrappedLines.length === 0) wrappedLines.push('');

    for (let i = 0; i < wrappedLines.length; i += linesPerPage) {
      const chunk = wrappedLines.slice(i, i + linesPerPage);
      const page = pdfDoc.addPage([pageWpt, pageHpt]);
      page.drawRectangle({ x: 0, y: 0, width: pageWpt, height: pageHpt, color: rgb(1, 1, 1) });
      chunk.forEach((line, lineIdx) => {
        if (!line) return;
        const y = pageHpt - marginPt - fontSize - lineIdx * lineHeight;
        page.drawText(line, {
          x: marginPt,
          y,
          size: fontSize,
          font,
          color: rgb(0.08, 0.09, 0.12),
        });
      });
    }

    const pdfBytes = await pdfDoc.save({ useObjectStreams: false });
    const pdfPath = path.join(tempDir, 'document.pdf');
    writePrivateTempFile(pdfPath, pdfBytes);
    return { pdfPath, tempDir };
  } catch (err) {
    cleanupTempPath(tempDir);
    throw err;
  }
}

async function convertViaLibreOffice(
  sofficePath: string,
  srcPath: string
): Promise<{ pdfPath: string; tempDir: string }> {
  const tempDir = createTempJobDir();
  const profileDir = path.join(tempDir, 'lo-profile');
  fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });
  const profileUri = 'file:///' + profileDir.replace(/\\/g, '/');

  try {
    await execFileAsync(
      sofficePath,
      [
        '--headless',
        '--norestore',
        '--nolockcheck',
        `-env:UserInstallation=${profileUri}`,
        '--convert-to',
        'pdf',
        '--outdir',
        tempDir,
        srcPath,
      ],
      { timeout: 120_000, windowsHide: true }
    );

    const baseName = path.parse(srcPath).name;
    const expectedPdf = path.join(tempDir, `${baseName}.pdf`);
    let found = fs.existsSync(expectedPdf) ? expectedPdf : '';
    if (!found) {
      const pdfs = fs.readdirSync(tempDir).filter((f) => f.toLowerCase().endsWith('.pdf'));
      if (pdfs.length > 0) found = path.join(tempDir, pdfs[0]);
    }
    if (!found || fs.statSync(found).size === 0) {
      throw new Error('LibreOffice did not produce a valid PDF output.');
    }
    return { pdfPath: found, tempDir };
  } catch (err) {
    cleanupTempPath(tempDir);
    throw err;
  }
}

async function convertViaMsOffice(
  kind: 'word' | 'excel' | 'powerpoint',
  srcPath: string
): Promise<{ pdfPath: string; tempDir: string }> {
  const tempDir = createTempJobDir();
  const outPdf = path.join(tempDir, 'converted.pdf');
  const scriptPath = path.join(tempDir, 'convert.ps1');

  let body = '';
  if (kind === 'word') {
    body = `
$app = $null
$doc = $null
try {
  $app = New-Object -ComObject Word.Application
  $app.Visible = $false
  $app.DisplayAlerts = 0
  $app.AutomationSecurity = 3
  $doc = $app.Documents.Open($Src, $false, $true, $false)
  $doc.ExportAsFixedFormat($Out, 17, $false, 0)
} finally {
  if ($doc -ne $null) { try { $doc.Close($false) } catch {}; [void][Runtime.InteropServices.Marshal]::ReleaseComObject($doc) }
  if ($app -ne $null) { try { $app.Quit() } catch {}; [void][Runtime.InteropServices.Marshal]::ReleaseComObject($app) }
  [GC]::Collect(); [GC]::WaitForPendingFinalizers()
}`;
  } else if (kind === 'excel') {
    body = `
$app = $null
$wb = $null
try {
  $app = New-Object -ComObject Excel.Application
  $app.Visible = $false
  $app.DisplayAlerts = $false
  $app.AskToUpdateLinks = $false
  $app.AutomationSecurity = 3
  $wb = $app.Workbooks.Open($Src, 0, $true)
  $wb.ExportAsFixedFormat(0, $Out, 0, $true, $false)
} finally {
  if ($wb -ne $null) { try { $wb.Close($false) } catch {}; [void][Runtime.InteropServices.Marshal]::ReleaseComObject($wb) }
  if ($app -ne $null) { try { $app.Quit() } catch {}; [void][Runtime.InteropServices.Marshal]::ReleaseComObject($app) }
  [GC]::Collect(); [GC]::WaitForPendingFinalizers()
}`;
  } else {
    body = `
$app = $null
$pres = $null
try {
  $app = New-Object -ComObject PowerPoint.Application
  $app.DisplayAlerts = 1
  $pres = $app.Presentations.Open($Src, -1, 0, 0)
  $pres.SaveAs($Out, 32)
} finally {
  if ($pres -ne $null) { try { $pres.Close() } catch {}; [void][Runtime.InteropServices.Marshal]::ReleaseComObject($pres) }
  if ($app -ne $null) { try { $app.Quit() } catch {}; [void][Runtime.InteropServices.Marshal]::ReleaseComObject($app) }
  [GC]::Collect(); [GC]::WaitForPendingFinalizers()
}`;
  }

  const psScript = `param([string]$Src, [string]$Out)\n$ErrorActionPreference = 'Stop'\n${body}\n`;
  writePrivateTempFile(scriptPath, Buffer.from(psScript, 'utf8'));

  try {
    await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-Src', srcPath, '-Out', outPdf],
      { timeout: 120_000, windowsHide: true }
    );
    if (!fs.existsSync(outPdf) || fs.statSync(outPdf).size === 0) {
      throw new Error(`Microsoft ${kind} did not produce a valid PDF output.`);
    }
    return { pdfPath: outPdf, tempDir };
  } catch (err) {
    cleanupTempPath(tempDir);
    throw err;
  } finally {
    try {
      if (fs.existsSync(scriptPath)) fs.unlinkSync(scriptPath);
    } catch {
      // ignore
    }
  }
}

export async function inspectAndConvertDocument(
  filePath: string,
  paperSize?: string
): Promise<InspectedDocument> {
  const resolved = path.resolve(filePath);
  const fileName = path.basename(resolved);
  const extLower = path.extname(resolved).toLowerCase();
  const classified = classifyDocumentExtension(extLower);

  const fail = (error: string, fileSize = 0, conversionMissingEngine = false): InspectedDocument => {
    recordUsageEvent('conversion_failed', 'document', 'failed', {
      fileFormat: classified?.formatLabel || 'UNKNOWN',
      errorCode: conversionMissingEngine ? 'MISSING_ENGINE' : 'CONVERSION_FAILED',
    });
    return {
      path: resolved,
      printablePath: '',
      tempDir: null,
      fileName,
      fileSize,
      ext: extLower.replace(/^\./, '').toUpperCase() || 'FILE',
      formatLabel: classified?.formatLabel || extLower.replace(/^\./, '').toUpperCase() || 'UNKNOWN',
      category: classified?.category || 'pdf',
      pageCount: 0,
      isEncrypted: false,
      converterUsed: 'none',
      conversionMissingEngine,
      error,
    };
  };

  if (!classified) {
    return fail(`Unsupported format "${extLower || 'none'}". Supported: PDF, DOC, DOCX, PPT, PPTX, XLS, XLSX, JPG, PNG, BMP, TIFF, TXT.`);
  }

  let stat: fs.Stats;
  try {
    if (!fs.existsSync(resolved)) return fail('File does not exist.');
    stat = fs.statSync(resolved);
    if (!stat.isFile()) return fail('Selected path is not a file.');
    if (stat.size === 0) return fail('File is empty (0 bytes).');
  } catch (err) {
    return fail(err instanceof Error ? err.message : 'Unable to read file.');
  }

  // 1. Native PDF — preserve existing pipeline untouched (vector quality!)
  if (classified.category === 'pdf') {
    const pdf = await inspectPdf(resolved);
    return {
      path: pdf.path,
      printablePath: pdf.error ? '' : pdf.path,
      tempDir: null,
      fileName: pdf.fileName,
      fileSize: pdf.fileSize,
      ext: 'PDF',
      formatLabel: 'PDF',
      category: 'pdf',
      pageCount: pdf.pageCount,
      isEncrypted: pdf.isEncrypted,
      converterUsed: 'native_pdf',
      error: pdf.error,
    };
  }

  // 2. Images (JPG, PNG, BMP, TIFF) — built-in lossless PNG-in-PDF conversion
  if (classified.category === 'image') {
    if (stat.size > MAX_IMAGE_BYTES) return fail('Image exceeds the 80 MB safety limit.', stat.size);
    const magic = validateImageMagic(resolved, extLower);
    if (!magic.ok) return fail(magic.error, stat.size);
    try {
      const converted = await convertImageToPdf(resolved, extLower, paperSize);
      const pdfInfo = await inspectPdf(converted.pdfPath);
      if (pdfInfo.error || pdfInfo.pageCount <= 0) {
        cleanupTempPath(converted.tempDir);
        return fail(pdfInfo.error || 'Converted image PDF has no pages.', stat.size);
      }
      return {
        path: resolved,
        printablePath: converted.pdfPath,
        tempDir: converted.tempDir,
        fileName,
        fileSize: stat.size,
        ext: extLower.slice(1).toUpperCase(),
        formatLabel: classified.formatLabel,
        category: 'image',
        pageCount: pdfInfo.pageCount,
        isEncrypted: false,
        converterUsed: 'builtin_image',
      };
    } catch (err) {
      return fail(`Image conversion failed: ${err instanceof Error ? err.message : 'Invalid or corrupted image.'}`, stat.size);
    }
  }

  // 3. Plain Text (TXT) — built-in wrapped & paginated PDF conversion
  if (classified.category === 'text') {
    if (stat.size > MAX_TEXT_BYTES) return fail('Text file exceeds the 20 MB safety limit.', stat.size);
    try {
      const converted = await convertTextToPdf(resolved, paperSize);
      const pdfInfo = await inspectPdf(converted.pdfPath);
      if (pdfInfo.error || pdfInfo.pageCount <= 0) {
        cleanupTempPath(converted.tempDir);
        return fail(pdfInfo.error || 'Converted text PDF has no pages.', stat.size);
      }
      return {
        path: resolved,
        printablePath: converted.pdfPath,
        tempDir: converted.tempDir,
        fileName,
        fileSize: stat.size,
        ext: 'TXT',
        formatLabel: 'TXT',
        category: 'text',
        pageCount: pdfInfo.pageCount,
        isEncrypted: false,
        converterUsed: 'builtin_text',
      };
    } catch (err) {
      return fail(`Text conversion failed: ${err instanceof Error ? err.message : 'Unable to read text file.'}`, stat.size);
    }
  }

  // 4. Microsoft Office (DOC/DOCX, PPT/PPTX, XLS/XLSX)
  if (stat.size > MAX_OFFICE_BYTES) return fail('Office document exceeds the 150 MB safety limit.', stat.size);
  const officeCheck = validateOfficeMagic(resolved, extLower);
  if (!officeCheck.ok) return fail(officeCheck.error, stat.size);

  const engine = await getConversionEngineStatus();
  const officeKind = classified.category as 'word' | 'powerpoint' | 'excel';
  const hasMsApp = engine.msOffice[officeKind];

  if (!engine.libreOfficePath && !hasMsApp) {
    return fail(
      `Office conversion engine missing for ${classified.formatLabel}. Install LibreOffice (free, headless) or Microsoft ${officeKind === 'word' ? 'Word' : officeKind === 'excel' ? 'Excel' : 'PowerPoint'} to convert locally without internet.`,
      stat.size,
      true
    );
  }

  try {
    const converted = engine.libreOfficePath
      ? await convertViaLibreOffice(engine.libreOfficePath, resolved)
      : await convertViaMsOffice(officeKind, resolved);

    const pdfInfo = await inspectPdf(converted.pdfPath);
    if (pdfInfo.error || pdfInfo.pageCount <= 0) {
      cleanupTempPath(converted.tempDir);
      return fail(pdfInfo.error || 'Converted Office PDF is empty or unreadable.', stat.size);
    }

    return {
      path: resolved,
      printablePath: converted.pdfPath,
      tempDir: converted.tempDir,
      fileName,
      fileSize: stat.size,
      ext: extLower.slice(1).toUpperCase(),
      formatLabel: classified.formatLabel,
      category: classified.category,
      pageCount: pdfInfo.pageCount,
      isEncrypted: pdfInfo.isEncrypted,
      converterUsed: engine.libreOfficePath ? 'libreoffice' : 'ms_office',
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Office conversion failed.';
    return fail(`Could not convert ${fileName} to PDF: ${msg}`, stat.size);
  }
}

export async function inspectAndConvertDocuments(
  filePaths: string[],
  paperSize?: string
): Promise<InspectedDocument[]> {
  const results: InspectedDocument[] = [];
  for (const fp of filePaths) {
    results.push(await inspectAndConvertDocument(fp, paperSize));
  }
  return results;
}
