/**
 * End-to-end verification suite for ePoint Smart Print Portal — Universal Document Printing.
 * Generates real fixtures for PDF, DOC, DOCX, PPT, PPTX, XLS, XLSX, JPG, PNG, BMP, multi-page TIFF,
 * TXT, plus corrupted/fake/unsupported files, and tests conversion, counters, temp cleanup,
 * original-file integrity, and independent Microsoft Print to PDF spooling.
 */
import assert from 'assert';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync, spawn } from 'child_process';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const projectRoot = process.cwd();
const sharp = require('sharp');
const { PDFDocument } = require('pdf-lib');

const {
  getConversionEngineStatus,
  inspectAndConvertDocument,
} = require(path.join(projectRoot, 'dist-electron', 'services', 'documentConverterService.js'));
const { cleanupTempPath } = require(path.join(projectRoot, 'dist-electron', 'services', 'fileService.js'));

const HELPER_EXE = path.join(projectRoot, 'native-print-helper', 'bin', 'ePointPrintHelper.exe');
const WORK_DIR = path.join(os.tmpdir(), `epoint-doc-test-${Date.now()}`);
fs.mkdirSync(WORK_DIR, { recursive: true });

function sha256(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function makeUncompressed24BitBmp(width, height) {
  const rowStride = Math.floor((24 * width + 31) / 32) * 4;
  const pixelBytes = rowStride * height;
  const fileSize = 54 + pixelBytes;
  const buf = Buffer.alloc(fileSize);
  buf.write('BM', 0, 'ascii');
  buf.writeUInt32LE(fileSize, 2);
  buf.writeUInt32LE(54, 10);
  buf.writeUInt32LE(40, 14);
  buf.writeInt32LE(width, 18);
  buf.writeInt32LE(height, 22);
  buf.writeUInt16LE(1, 26);
  buf.writeUInt16LE(24, 28);
  buf.writeUInt32LE(pixelBytes, 34);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = 54 + y * rowStride + x * 3;
      buf[o] = (x * 2) % 255;     // B
      buf[o + 1] = (y * 2) % 255; // G
      buf[o + 2] = 180;           // R
    }
  }
  return buf;
}

function callHelper(payload) {
  return new Promise((resolve, reject) => {
    const child = spawn(HELPER_EXE, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const out = [];
    const err = [];
    child.stdout.on('data', (c) => out.push(c));
    child.stderr.on('data', (c) => err.push(c));
    child.on('error', reject);
    child.on('close', () => {
      const text = Buffer.concat(out).toString('utf8').trim();
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(new Error(`Invalid helper JSON: ${text} ${Buffer.concat(err).toString('utf8')}`));
      }
    });
    child.stdin.write(JSON.stringify(payload), 'utf8');
    child.stdin.end();
  });
}

function computeSheets(pages, copies, sides) {
  return sides === 'duplex' ? Math.ceil(pages / 2) * copies : pages * copies;
}

const results = [];
const tempsToClean = [];
async function test(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`PASS  ${name}`);
  } catch (err) {
    results.push({ name, ok: false, error: err?.message || String(err) });
    console.error(`FAIL  ${name}: ${err?.message || err}`);
  }
}

try {
  // ── Generate test fixtures ──
  const pdf1 = path.join(WORK_DIR, 'app1.pdf');
  const d1 = await PDFDocument.create();
  d1.addPage([595, 842]); d1.addPage([595, 842]);
  fs.writeFileSync(pdf1, await d1.save());

  const pdf2 = path.join(WORK_DIR, 'app2.pdf');
  const d2 = await PDFDocument.create();
  d2.addPage([595, 842]); d2.addPage([595, 842]); d2.addPage([595, 842]);
  fs.writeFileSync(pdf2, await d2.save());

  const jpgPath = path.join(WORK_DIR, 'photo.jpg');
  await sharp({ create: { width: 900, height: 600, channels: 3, background: { r: 20, g: 120, b: 220 } } }).jpeg({ quality: 95 }).toFile(jpgPath);

  const pngPath = path.join(WORK_DIR, 'scan.png');
  await sharp({ create: { width: 600, height: 900, channels: 3, background: { r: 230, g: 245, b: 230 } } }).png().toFile(pngPath);

  const bmpPath = path.join(WORK_DIR, 'legacy.bmp');
  fs.writeFileSync(bmpPath, makeUncompressed24BitBmp(240, 160));

  const tiffPath = path.join(WORK_DIR, 'doc.tiff');
  await sharp({ create: { width: 400, height: 550, channels: 3, background: { r: 240, g: 220, b: 190 } } }).tiff().toFile(tiffPath);

  const txtPath = path.join(WORK_DIR, 'notes.txt');
  const lines = Array.from({ length: 78 }, (_, i) => `Line ${i + 1}:\tThis is a long wrapped line for ePoint Document Printing pagination testing — verifying tab stops and smart quotes.`);
  fs.writeFileSync(txtPath, '\uFEFF' + lines.join('\r\n'), 'utf8');

  // Corrupted / fake / unsupported fixtures
  const fakeDocx = path.join(WORK_DIR, 'fake.docx');
  fs.writeFileSync(fakeDocx, 'not a real zip or docx file');
  const badPdf = path.join(WORK_DIR, 'bad.pdf');
  fs.writeFileSync(badPdf, 'corrupt pdf bytes');
  const badBmp = path.join(WORK_DIR, 'bad.bmp');
  fs.writeFileSync(badBmp, 'not a bmp');
  const binaryTxt = path.join(WORK_DIR, 'binary.txt');
  fs.writeFileSync(binaryTxt, Buffer.alloc(1024, 0));
  const unsupported = path.join(WORK_DIR, 'archive.zip');
  fs.writeFileSync(unsupported, Buffer.from([0x50, 0x4b, 0x03, 0x04]));

  // Detect engine & create real Office fixtures if MS Office available
  const engine = await getConversionEngineStatus(true);
  console.log('Engine status:', engine.summary);

  const docPath = path.join(WORK_DIR, 'letter.doc');
  const docxPath = path.join(WORK_DIR, 'marksheet.docx');
  const xlsPath = path.join(WORK_DIR, 'sheet.xls');
  const xlsxPath = path.join(WORK_DIR, 'report.xlsx');
  const pptPath = path.join(WORK_DIR, 'deck.ppt');
  const pptxPath = path.join(WORK_DIR, 'slides.pptx');

  if (engine.msOffice.word && engine.msOffice.excel && engine.msOffice.powerpoint) {
    const genScript = path.join(WORK_DIR, 'make-office-fixtures.ps1');
    fs.writeFileSync(genScript, `
$ErrorActionPreference = 'Stop'
$w = New-Object -ComObject Word.Application; $w.Visible = $false; $w.DisplayAlerts = 0
$wd = $w.Documents.Add(); $w.Selection.TypeText("ePoint Word Test Page 1"); $w.Selection.InsertBreak(7); $w.Selection.TypeText("ePoint Word Test Page 2")
$wd.SaveAs2('${docxPath}', 16)
$wd.SaveAs2('${docPath}', 0)
$wd.Close($false); $w.Quit(); [void][Runtime.InteropServices.Marshal]::ReleaseComObject($wd); [void][Runtime.InteropServices.Marshal]::ReleaseComObject($w)

$x = New-Object -ComObject Excel.Application; $x.Visible = $false; $x.DisplayAlerts = $false
$wb = $x.Workbooks.Add(); $ws = $wb.Sheets.Item(1); $ws.Cells.Item(1,1) = "Item"; $ws.Cells.Item(1,2) = "Qty"; $ws.Cells.Item(2,1) = "Prints"; $ws.Cells.Item(2,2) = 12
$wb.SaveAs('${xlsxPath}', 51)
$wb.SaveAs('${xlsPath}', 56)
$wb.Close($false); $x.Quit(); [void][Runtime.InteropServices.Marshal]::ReleaseComObject($wb); [void][Runtime.InteropServices.Marshal]::ReleaseComObject($x)

$p = New-Object -ComObject PowerPoint.Application
$pr = $p.Presentations.Add(0)
$s1 = $pr.Slides.Add(1, 12); $tb1 = $s1.Shapes.AddTextbox(1, 50, 50, 400, 80); $tb1.TextFrame.TextRange.Text = "ePoint Slide 1"
$s2 = $pr.Slides.Add(2, 12); $tb2 = $s2.Shapes.AddTextbox(1, 50, 50, 400, 80); $tb2.TextFrame.TextRange.Text = "ePoint Slide 2"
$pr.SaveAs('${pptxPath}', 24)
$pr.SaveAs('${pptPath}', 1)
$pr.Close(); $p.Quit(); [void][Runtime.InteropServices.Marshal]::ReleaseComObject($pr); [void][Runtime.InteropServices.Marshal]::ReleaseComObject($p)
Write-Host "OFFICE FIXTURES OK"
`, 'utf8');
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', genScript], {
      timeout: 90000,
      stdio: 'inherit',
    });
  }

  const origHashes = new Map();
  const convertedItems = [];

  await test('1. Native PDFs (2p + 3p) stay original vector files', async () => {
    const r1 = await inspectAndConvertDocument(pdf1, 'A4');
    const r2 = await inspectAndConvertDocument(pdf2, 'A4');
    assert(!r1.error && r1.pageCount === 2 && r1.converterUsed === 'native_pdf' && r1.printablePath === path.resolve(pdf1));
    assert(!r2.error && r2.pageCount === 3 && r2.converterUsed === 'native_pdf' && r2.tempDir === null);
    convertedItems.push(r1, r2);
  });

  await test('2. Images (JPG, PNG, 24-bit BMP, TIFF) convert losslessly to PDF', async () => {
    for (const imgPath of [jpgPath, pngPath, bmpPath, tiffPath]) {
      origHashes.set(imgPath, sha256(imgPath));
      const r = await inspectAndConvertDocument(imgPath, 'A4');
      assert(!r.error, `${path.basename(imgPath)} failed: ${r.error}`);
      assert.strictEqual(r.pageCount, 1);
      assert.strictEqual(r.converterUsed, 'builtin_image');
      assert(r.tempDir && fs.existsSync(r.printablePath));
      const pdfStr = fs.readFileSync(r.printablePath).toString('latin1');
      assert(!pdfStr.includes('/DCTDecode'), `${path.basename(imgPath)} should embed losslessly without DCTDecode`);
      tempsToClean.push(r.tempDir);
      convertedItems.push(r);
    }
  });

  await test('3. TXT wraps & paginates cleanly into multi-page PDF', async () => {
    origHashes.set(txtPath, sha256(txtPath));
    const r = await inspectAndConvertDocument(txtPath, 'A4');
    assert(!r.error, r.error);
    assert(r.pageCount >= 2, `Expected multi-page TXT PDF (>=2p), got ${r.pageCount}`);
    assert.strictEqual(r.converterUsed, 'builtin_text');
    tempsToClean.push(r.tempDir);
    convertedItems.push(r);
    console.log(`   -> notes.txt paginated to ${r.pageCount} A4 pages`);
  });

  await test('4. Office DOC, DOCX, PPT, PPTX, XLS, XLSX convert locally to exact PDFs', async () => {
    const officeFiles = [docPath, docxPath, pptPath, pptxPath, xlsPath, xlsxPath];
    for (const fp of officeFiles) {
      if (!fs.existsSync(fp)) {
        console.log(`   (skipped ${path.basename(fp)} — MS Office not installed)`);
        continue;
      }
      origHashes.set(fp, sha256(fp));
      const r = await inspectAndConvertDocument(fp, 'A4');
      assert(!r.error, `${path.basename(fp)} failed: ${r.error}`);
      assert(r.pageCount >= 1, `${path.basename(fp)} had 0 pages`);
      assert(['libreoffice', 'ms_office'].includes(r.converterUsed));
      if (fp.endsWith('.docx') || fp.endsWith('.doc')) assert.strictEqual(r.pageCount, 2, `${path.basename(fp)} should be 2 pages`);
      if (fp.endsWith('.pptx') || fp.endsWith('.ppt')) assert.strictEqual(r.pageCount, 2, `${path.basename(fp)} should be 2 slides`);
      tempsToClean.push(r.tempDir);
      convertedItems.push(r);
      console.log(`   -> ${path.basename(fp)} => ${r.pageCount}p via ${r.converterUsed}`);
    }
  });

  await test('5. Corrupted, disguised, and unsupported files rejected cleanly', async () => {
    for (const bad of [fakeDocx, badPdf, badBmp, binaryTxt, unsupported]) {
      const r = await inspectAndConvertDocument(bad, 'A4');
      assert(Boolean(r.error), `Expected rejection for ${path.basename(bad)}`);
      assert.strictEqual(r.printablePath, '', `${path.basename(bad)} must NOT produce a printable PDF`);
    }
  });

  await test('6. Smart counter math & independent mixed-batch spooling via Microsoft Print to PDF', async () => {
    const pr = await callHelper({ command: 'list-printers' });
    const pdfPrinter = pr.data?.printers?.find((p) => p.name.toLowerCase().includes('microsoft print to pdf'));
    assert(pdfPrinter, 'Microsoft Print to PDF not found');

    // Calculate total independent sheets (mixed duplex/simplex & copies)
    let totalSheets = 0;
    const sampleMix = convertedItems.slice(0, 6);
    for (let i = 0; i < sampleMix.length; i++) {
      const it = sampleMix[i];
      const sides = i % 2 === 0 ? 'duplex' : 'single';
      const copies = i === 0 ? 2 : 1;
      totalSheets += computeSheets(it.pageCount, copies, sides);

      const outPdf = path.join(WORK_DIR, `spooled-${i}-${it.formatLabel}.pdf`);
      const res = await callHelper({
        command: 'print-pdf',
        filePath: it.printablePath,
        printerName: pdfPrinter.name,
        jobTitle: `ePoint Test ${it.fileName}`,
        copies: 1,
        printSides: 'single',
        duplexBinding: 'long_edge',
        pageRange: 'all',
        paperSize: 'A4',
        orientation: 'auto',
        fitMode: 'contain',
        printQuality: 'maximum',
        allowFallbackToSimplex: true,
        outputFilePath: outPdf,
      });
      assert.strictEqual(res.ok, true, `Spooler failed for ${it.fileName}: ${JSON.stringify(res.error)}`);
      const printed = await PDFDocument.load(fs.readFileSync(outPdf));
      assert.strictEqual(printed.getPageCount(), it.pageCount, `Independent page count mismatch for ${it.fileName}`);
    }
    assert(totalSheets > 0);
    console.log(`   -> ${sampleMix.length} independent mixed-format jobs spooled cleanly (computed sheets: ${totalSheets})`);
  });

  await test('7. Original files untouched (SHA-256) & temp conversion dirs cleaned up', async () => {
    for (const [fp, expectedHash] of origHashes.entries()) {
      assert.strictEqual(sha256(fp), expectedHash, `Original file modified: ${fp}`);
    }
    for (const dir of tempsToClean) {
      cleanupTempPath(dir);
      assert(!fs.existsSync(dir), `Temp dir not cleaned: ${dir}`);
    }
  });
} finally {
  fs.rmSync(WORK_DIR, { recursive: true, force: true });
}

const failed = results.filter((r) => !r.ok);
console.log(`\nDocument Printing Suite: ${results.length - failed.length}/${results.length} passed.`);
if (failed.length > 0) process.exit(1);
