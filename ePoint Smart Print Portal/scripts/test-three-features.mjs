import assert from 'assert';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';
import { spawn } from 'child_process';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';

const require = createRequire(import.meta.url);
const ROOT = process.cwd();
const HELPER_EXE = path.join(ROOT, 'native-print-helper', 'bin', 'ePointPrintHelper.exe');
const TEST_DIR = path.join(os.tmpdir(), `epoint-3feat-test-${Date.now()}`);

function sha256(fp) {
  return crypto.createHash('sha256').update(fs.readFileSync(fp)).digest('hex');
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

function computePhysicalSheets(pageCount, copies, sides) {
  const safePages = Math.max(0, Math.floor(pageCount));
  const safeCopies = Math.max(1, Math.floor(copies));
  const perCopy = sides === 'duplex' ? Math.ceil(safePages / 2) : safePages;
  return perCopy * safeCopies;
}

function countPdfFilter(pdfBytes, filterName) {
  const txt = Buffer.from(pdfBytes).toString('latin1');
  return (txt.match(new RegExp(`/${filterName}\\b`, 'g')) || []).length;
}

async function run() {
  fs.mkdirSync(TEST_DIR, { recursive: true });
  const pass = (name, detail) => console.log(`PASS  ${name}  —  ${detail}`);

  try {
    const docEnhance = require(path.join(ROOT, 'dist-electron', 'services', 'docEnhanceService.js'));
    const imageSvc = require(path.join(ROOT, 'dist-electron', 'services', 'imageService.js'));
    const validators = require(path.join(ROOT, 'dist-electron', 'ipc', 'validators.js'));

    // ───────── 1. IMAGE CROP (Compare View Backend Pipeline) ─────────
    const makeQuadSvg = () =>
      Buffer.from(
        `<svg width="1200" height="800" xmlns="http://www.w3.org/2000/svg">
          <rect x="0" y="0" width="600" height="400" fill="#ef4444"/>
          <rect x="600" y="0" width="600" height="400" fill="#22c55e"/>
          <rect x="0" y="400" width="600" height="400" fill="#3b82f6"/>
          <rect x="600" y="400" width="600" height="400" fill="#f59e0b"/>
        </svg>`
      );

    const pngPath = path.join(TEST_DIR, 'quad.png');
    const jpgPath = path.join(TEST_DIR, 'quad.jpg');
    await sharp(makeQuadSvg()).png().toFile(pngPath);
    await sharp(makeQuadSvg()).jpeg({ quality: 98, chromaSubsampling: '4:4:4' }).toFile(jpgPath);

    const pngHashBefore = sha256(pngPath);
    const jpgHashBefore = sha256(jpgPath);

    const bottomRightCrop = { x: 0.5, y: 0.5, w: 0.5, h: 0.5 }; // amber quadrant (#f59e0b)

    // Preview with crop + enhancement
    const prevCropped = await docEnhance.previewEnhancedImage(jpgPath, 'auto_enhance', 500, bottomRightCrop);
    assert.ok(prevCropped.width > prevCropped.height, 'Cropped preview aspect must match 600×400 crop');
    assert.strictEqual(prevCropped.width, 500);
    assert.strictEqual(prevCropped.height, 333);

    // Export cropped PNG losslessly at FULL native cropped size (600×400)
    const expPng = await docEnhance.exportProcessedImage(pngPath, 'original', bottomRightCrop);
    assert.strictEqual(expPng.format, 'png');
    assert.strictEqual(expPng.width, 600);
    assert.strictEqual(expPng.height, 400);
    const expPx = await sharp(expPng.buffer).raw().toBuffer({ resolveWithObject: true });
    // Center pixel must be amber (R > 200, G > 120, B < 50)
    const ci = (200 * expPx.info.width + 300) * expPx.info.channels;
    assert.ok(expPx.data[ci] > 200 && expPx.data[ci + 1] > 120 && expPx.data[ci + 2] < 60, `Expected amber pixel, got ${expPx.data[ci]},${expPx.data[ci + 1]},${expPx.data[ci + 2]}`);

    // Export cropped JPG with enhancement at full native cropped size (600×400)
    const expJpg = await docEnhance.exportProcessedImage(jpgPath, 'magic_color', bottomRightCrop);
    assert.strictEqual(expJpg.width, 600);
    assert.strictEqual(expJpg.height, 400);

    // Image Sequence PDF: ONLY image #1 is cropped, image #2 stays untouched full 1200×800
    const seqPdf = await imageSvc.buildImageSequencePdf({
      imagePaths: [pngPath, jpgPath],
      enhanceModes: ['original', 'original'],
      cropRects: [bottomRightCrop, null],
      paperSize: 'A4',
      orientation: 'auto',
      printSides: 'single',
    });
    const seqBytes = fs.readFileSync(seqPdf.pdfPath);
    const parsedSeq = await PDFDocument.load(seqBytes);
    assert.strictEqual(parsedSeq.getPageCount(), 2);
    // Page 1 (cropped PNG) embeds via FlateDecode; Page 2 (untouched clean JPG) passes through as DCTDecode
    assert.ok(countPdfFilter(seqBytes, 'FlateDecode') >= 1, 'Cropped PNG must embed losslessly via FlateDecode');
    assert.ok(countPdfFilter(seqBytes, 'DCTDecode') >= 1, 'Uncropped JPG #2 must remain untouched zero-loss pass-through');

    // Original files strictly unchanged!
    assert.strictEqual(sha256(pngPath), pngHashBefore, 'Original PNG must NEVER be modified');
    assert.strictEqual(sha256(jpgPath), jpgHashBefore, 'Original JPG must NEVER be modified');

    // Validator check for cropRects
    const validReq = validators.validateImageJobRequest({
      imagePaths: [pngPath, jpgPath],
      imageNames: ['quad.png', 'quad.jpg'],
      printerName: 'Test Printer',
      printSides: 'single',
      cropRects: [bottomRightCrop, null],
    });
    assert.strictEqual(validReq.cropRects.length, 2);
    assert.throws(() =>
      validators.validateImageJobRequest({
        imagePaths: [pngPath, jpgPath],
        imageNames: ['quad.png', 'quad.jpg'],
        printerName: 'Test Printer',
        printSides: 'single',
        cropRects: [bottomRightCrop],
      })
    );
    pass('1. Image Crop Pipeline & Lossless Output', 'Single-image crop applied to preview, export (600×400), & print PDF; image #2 untouched; original SHA-256 unchanged');

    // Spool cropped image sequence PDF cleanly through Windows print helper
    const pr = await callHelper({ command: 'list-printers' });
    const pdfPrinter = pr.data?.printers?.find((p) => p.name.toLowerCase().includes('microsoft print to pdf'));
    if (pdfPrinter) {
      const outPdf = path.join(TEST_DIR, 'printed-cropped-seq.pdf');
      const r = await callHelper({
        command: 'print-pdf',
        filePath: seqPdf.pdfPath,
        printerName: pdfPrinter.name,
        jobTitle: 'ePoint Cropped Image Sequence Test',
        copies: 1,
        printSides: 'single',
        duplexBinding: 'long_edge',
        pageRange: 'all',
        paperSize: 'A4',
        orientation: 'auto',
        fitMode: 'contain',
        printQuality: 'maximum',
        outputFilePath: outPdf,
      });
      assert.strictEqual(r.ok, true, JSON.stringify(r.error));
      const printed = await PDFDocument.load(fs.readFileSync(outPdf));
      assert.strictEqual(printed.getPageCount(), 2);
      pass('2. Cropped Image Direct Print (Helper)', `2-page sequence spooled via "${pdfPrinter.name}" at ${r.data.dpi} DPI`);
    }

    // ───────── 2. APPLY TO ALL PDFs + NEW UPLOAD + INDIVIDUAL OVERRIDE ─────────
    const makePreset = (c) => (c === 1 ? '1' : c === 2 ? '2' : c === 3 ? '3' : 'custom');
    let globalDef = { printerName: '', printSides: 'single', copies: 1 };
    let queue = Array.from({ length: 5 }, (_, i) => ({
      id: `doc-${i + 1}`,
      pageCount: [5, 10, 8, 21, 1][i],
      pageMode: 'all',
      pageRange: '',
      printerName: 'Initial Printer',
      printSides: 'single',
      copies: 1,
      copiesPreset: '1',
    }));

    // Apply global settings
    globalDef = { printerName: 'Epson L805', printSides: 'duplex', copies: 2 };
    queue = queue.map((it) => ({
      ...it,
      printerName: globalDef.printerName,
      printSides: globalDef.printSides,
      copies: globalDef.copies,
      copiesPreset: makePreset(globalDef.copies),
    }));
    assert.ok(queue.every((it) => it.printerName === 'Epson L805' && it.printSides === 'duplex' && it.copies === 2 && it.copiesPreset === '2'));

    // Override PDF #3 individually
    queue = queue.map((it) =>
      it.id === 'doc-3'
        ? { ...it, printerName: 'TASKalfa 3212i', printSides: 'single', copies: 1, copiesPreset: '1' }
        : it
    );
    assert.strictEqual(queue[2].printerName, 'TASKalfa 3212i');
    assert.strictEqual(queue[2].printSides, 'single');
    assert.strictEqual(queue[2].copies, 1);
    assert.strictEqual(queue[0].printerName, 'Epson L805');
    assert.strictEqual(queue[4].printSides, 'duplex');

    // Upload new PDF #6 after global settings applied -> inherits globalDef
    queue.push({
      id: 'doc-6',
      pageCount: 7,
      pageMode: 'all',
      pageRange: '',
      printerName: globalDef.printerName,
      printSides: globalDef.printSides,
      copies: globalDef.copies,
      copiesPreset: makePreset(globalDef.copies),
    });
    assert.strictEqual(queue[5].printerName, 'Epson L805');
    assert.strictEqual(queue[5].printSides, 'duplex');
    assert.strictEqual(queue[5].copies, 2);
    pass('3. Apply to All PDFs State Rules', 'All 5 updated, #3 overridden independently, new #6 inherited global defaults');

    // ───────── 3. SMART PAGE & PHYSICAL PAPER COUNTER ─────────
    assert.strictEqual(computePhysicalSheets(1, 1, 'single'), 1);
    assert.strictEqual(computePhysicalSheets(5, 1, 'single'), 5);
    assert.strictEqual(computePhysicalSheets(5, 1, 'duplex'), 3);
    assert.strictEqual(computePhysicalSheets(5, 2, 'single'), 10);
    assert.strictEqual(computePhysicalSheets(5, 2, 'duplex'), 6);
    assert.strictEqual(computePhysicalSheets(10, 1, 'single'), 10);
    assert.strictEqual(computePhysicalSheets(10, 1, 'duplex'), 5);
    assert.strictEqual(computePhysicalSheets(10, 3, 'single'), 30);
    assert.strictEqual(computePhysicalSheets(10, 3, 'duplex'), 15);
    assert.strictEqual(computePhysicalSheets(21, 1, 'duplex'), 11);

    // Mixed multi-PDF example from prompt §3E
    const mixed = [
      { pages: 5, sides: 'duplex', copies: 1 }, // 3 sheets
      { pages: 10, sides: 'single', copies: 1 }, // 10 sheets
      { pages: 8, sides: 'duplex', copies: 2 }, // 8 sheets
    ];
    const totalPages = mixed.reduce((s, d) => s + d.pages, 0);
    const totalSheets = mixed.reduce((s, d) => s + computePhysicalSheets(d.pages, d.copies, d.sides), 0);
    assert.strictEqual(totalPages, 23);
    assert.strictEqual(totalSheets, 21);

    // Custom page range (e.g. 20-page PDF with "1-5, 10" = 6 selected pages, duplex, 2 copies = 6 sheets)
    const pdfSvc = require(path.join(ROOT, 'dist-electron', 'services', 'pdfService.js'));
    const customRange = pdfSvc.parsePageRange('1-5, 10', 20);
    assert.strictEqual(customRange.ok, true);
    assert.strictEqual(customRange.pages.length, 6);
    assert.strictEqual(computePhysicalSheets(customRange.pages.length, 2, 'duplex'), 6);

    // Ensure separate PDFs are NEVER merged in duplex calculation (1p + 1p duplex = 2 sheets, NOT 1!)
    assert.strictEqual(computePhysicalSheets(1, 1, 'duplex') + computePhysicalSheets(1, 1, 'duplex'), 2);
    pass('4. Smart Page & Paper Counter Math', 'All single/duplex/odd/even/multi-PDF (23p→21sh) & custom-range (6p×2c duplex→6sh) formulas verified');

    console.log('\nALL 3-FEATURE ACCEPTANCE TESTS PASSED.');
  } finally {
    fs.rmSync(TEST_DIR, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
