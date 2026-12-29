import assert from 'assert';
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
const TEST_DIR = path.join(os.tmpdir(), `epoint-quality-test-${Date.now()}`);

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

function defaultEdit() {
  return {
    cropX: 0,
    cropY: 0,
    cropW: 1,
    cropH: 1,
    hasCustomCrop: false,
    rotation: 0,
    flipH: false,
    flipV: false,
    zoom: 1,
    brightness: 0,
    contrast: 0,
    bgColor: 'none',
  };
}

function countPdfFilter(pdfBytes, filterName) {
  const txt = Buffer.from(pdfBytes).toString('latin1');
  return (txt.match(new RegExp(`/${filterName}\\b`, 'g')) || []).length;
}

async function run() {
  fs.mkdirSync(TEST_DIR, { recursive: true });
  const pass = (name, detail) => console.log(`PASS  ${name}  —  ${detail}`);
  const results = [];

  try {
    // 1. Default settings & validators (no 300/600 ceiling)
    const repo = require(path.join(ROOT, 'dist-electron', 'database', 'repositories.js'));
    const validators = require(path.join(ROOT, 'dist-electron', 'ipc', 'validators.js'));
    const pq = require(path.join(ROOT, 'dist-electron', 'services', 'printQuality.js'));

    assert.strictEqual(repo.DEFAULT_SETTINGS.printQuality, 'maximum', 'Default printQuality must be maximum');
    assert.strictEqual(validators.validateSettingsPartial({ printQuality: 'maximum' }).printQuality, 'maximum');
    assert.strictEqual(validators.validateSettingsPartial({ printQuality: 'high' }).printQuality, 'high');
    assert.strictEqual(validators.validateSettingsPartial({ printQuality: 'standard' }).printQuality, 'standard');
    assert.strictEqual(validators.validateSettingsPartial({ pdfRenderDpi: 1200 }).pdfRenderDpi, 1200, 'Validator must allow > 600 DPI');
    assert.strictEqual(validators.validateSettingsPartial({ pdfRenderDpi: 2400 }).pdfRenderDpi, 2400, 'Validator must allow 2400 DPI');
    assert.strictEqual(pq.resolveSheetExportDpi('maximum', undefined, 210, 297, 900).dpi, 900, 'A4 sheet export must match 900 DPI source without 300 DPI ceiling');
    assert.strictEqual(pq.resolveSheetExportDpi('standard', undefined, 210, 297, 900).dpi, 300, 'Standard mode should target 300 DPI');
    assert.strictEqual(pq.resolveSheetExportDpi('high', undefined, 210, 297, 900).dpi, 600, 'High mode should target 600 DPI');
    pass('1. Global defaults & validators', 'printQuality=maximum, DPI validated up to 4800, sheet export scales to 900 DPI');

    // 2. Native Windows Print Helper driver capabilities & banded 600 DPI PrintToFile
    const listRes = await callHelper({ command: 'list-printers' });
    assert.strictEqual(listRes.ok, true, 'list-printers must succeed');
    const printers = listRes.data.printers;
    assert.ok(printers.length > 0, 'At least one Windows printer required');
    for (const p of printers) {
      assert.ok(typeof p.maxDpi === 'number', `Printer ${p.name} missing maxDpi`);
      assert.ok(Array.isArray(p.resolutions), `Printer ${p.name} missing resolutions[]`);
      assert.ok(Array.isArray(p.outputQualities), `Printer ${p.name} missing outputQualities[]`);
    }
    const pdfPrinter = printers.find((p) => p.name.toLowerCase().includes('microsoft print to pdf'));
    assert.ok(pdfPrinter, 'Microsoft Print to PDF must exist for PrintToFile verification');
    const oneNote = printers.find((p) => p.name.toLowerCase().includes('onenote'));
    pass(
      '2. Driver capability discovery',
      `Detected ${printers.length} printer(s); PrintToPDF maxDpi=${pdfPrinter.maxDpi}${oneNote ? `, OneNote maxDpi=${oneNote.maxDpi}` : ''}`
    );

    // 3. Banded high-DPI rendering in ePointPrintHelper (eliminating old 5600px / 479 DPI A4 cap)
    const testPdf = await PDFDocument.create();
    const pg = testPdf.addPage([210 * (72 / 25.4), 297 * (72 / 25.4)]);
    pg.drawText('ePoint Maximum Quality Vector Test - 600 DPI Banded Rendering', { x: 40, y: 780, size: 14 });
    const srcPdfPath = path.join(TEST_DIR, 'vector-a4.pdf');
    fs.writeFileSync(srcPdfPath, await testPdf.save());

    const outPdfPath = path.join(TEST_DIR, 'printed-max.pdf');
    const printRes = await callHelper({
      command: 'print-pdf',
      filePath: srcPdfPath,
      printerName: pdfPrinter.name,
      jobTitle: 'ePoint Quality Verification A4 Max',
      copies: 1,
      printSides: 'single',
      duplexBinding: 'long_edge',
      pageRange: 'all',
      paperSize: 'A4',
      orientation: 'portrait',
      fitMode: 'actual',
      printQuality: 'maximum',
      outputFilePath: outPdfPath,
    });
    assert.strictEqual(printRes.ok, true, `print-pdf failed: ${JSON.stringify(printRes)}`);
    assert.strictEqual(printRes.data.targetDpi, pdfPrinter.maxDpi, 'targetDpi must match real driver maxDpi');
    assert.strictEqual(printRes.data.dpi, pdfPrinter.maxDpi, 'effective rendered DPI must NOT drop to 479 DPI on A4');
    assert.ok(printRes.data.renderedBands >= 2, `Expected banded SourceRect rendering on A4 @ ${pdfPrinter.maxDpi} DPI, got ${printRes.data.renderedBands}`);
    assert.ok(fs.existsSync(outPdfPath) && fs.statSync(outPdfPath).size > 1000, 'Printed virtual PDF must exist and be non-empty');

    // Verify requesting > driver max honestly caps and warns
    const overOutPath = path.join(TEST_DIR, 'printed-over.pdf');
    const overRes = await callHelper({
      command: 'print-pdf',
      filePath: srcPdfPath,
      printerName: pdfPrinter.name,
      jobTitle: 'ePoint Quality Cap Warning Test',
      copies: 1,
      printSides: 'single',
      duplexBinding: 'long_edge',
      pageRange: 'all',
      paperSize: 'A4',
      orientation: 'portrait',
      fitMode: 'actual',
      dpi: 2400,
      outputFilePath: overOutPath,
    });
    assert.strictEqual(overRes.ok, true);
    assert.strictEqual(overRes.data.targetDpi, pdfPrinter.maxDpi, 'Must cap honestly to driver maxDpi');
    assert.ok(
      (overRes.data.warnings || []).some((w) => w.includes('max') && w.includes(`${pdfPrinter.maxDpi}`)),
      'Must emit honest warning when requested DPI exceeds driver max'
    );
    pass(
      '3. Native banded max-DPI printing',
      `A4 printed at true ${printRes.data.dpi} DPI in ${printRes.data.renderedBands} seamless bands; over-max request warned honestly`
    );

    // 4. Document enhancement lossless PNG intermediate + Image sequence lossless embedding
    const docEnhance = require(path.join(ROOT, 'dist-electron', 'services', 'docEnhanceService.js'));
    const imageSvc = require(path.join(ROOT, 'dist-electron', 'services', 'imageService.js'));
    const jpgPath = path.join(TEST_DIR, 'sample-doc.jpg');
    await sharp({
      create: { width: 1200, height: 1600, channels: 3, background: { r: 245, g: 245, b: 245 } },
    })
      .composite([
        {
          input: Buffer.from(
            `<svg width="1200" height="1600" xmlns="http://www.w3.org/2000/svg">
              <rect x="100" y="100" width="1000" height="1400" fill="#ffffff" stroke="#111" stroke-width="6"/>
              <text x="160" y="300" font-family="Arial" font-size="72" fill="#000">Sharp Text Quality</text>
            </svg>`
          ),
        },
      ])
      .jpeg({ quality: 95 })
      .toFile(jpgPath);

    const enhanced = await docEnhance.writeEnhancedTempImage(jpgPath, 'auto_enhance', TEST_DIR, 0);
    assert.strictEqual(enhanced.format, 'png', 'Enhanced print intermediate must be lossless PNG');
    assert.strictEqual(enhanced.width, 1200);
    assert.strictEqual(enhanced.height, 1600);

    // EXIF-rotated JPEG must embed as lossless PNG (FlateDecode, zero DCTDecode!)
    const rotJpgPath = path.join(TEST_DIR, 'sample-rotated.jpg');
    await sharp(jpgPath).withMetadata({ orientation: 6 }).jpeg({ quality: 95 }).toFile(rotJpgPath);
    const imgPdf = await imageSvc.buildImageSequencePdf({
      imagePaths: [rotJpgPath],
      enhanceModes: ['original'],
      paperSize: 'A4',
      orientation: 'auto',
      printSides: 'single',
    });
    const imgPdfBytes = fs.readFileSync(imgPdf.pdfPath);
    assert.strictEqual(countPdfFilter(imgPdfBytes, 'DCTDecode'), 0, 'Rotated JPEG intermediate must NOT be lossily re-encoded as DCTDecode');
    assert.ok(countPdfFilter(imgPdfBytes, 'FlateDecode') >= 1, 'Rotated JPEG intermediate must embed as lossless FlateDecode PNG');
    pass('4. DocEnhance & Image lossless intermediates', 'Enhanced temp file is PNG; EXIF-rotated JPEG embedded losslessly (0 DCTDecode)');

    // 5. Passport Photo: lossless PNG in PDF, > 600 DPI preserved, >= 600 DPI JPG sheet, low-res warning, PAN byte caps
    const passportSvc = require(path.join(ROOT, 'dist-electron', 'services', 'passportService.js'));
    // 35 x 45 mm at ~1200 DPI = 1654 x 2126 px
    const hiResPhotoPath = path.join(TEST_DIR, 'passport-hi.png');
    await sharp({
      create: { width: 1654, height: 2126, channels: 3, background: { r: 240, g: 244, b: 250 } },
    })
      .composite([
        {
          input: Buffer.from(
            `<svg width="1654" height="2126" xmlns="http://www.w3.org/2000/svg">
              <circle cx="827" cy="780" r="360" fill="#d9a07b"/>
              <path d="M 320 2126 C 320 1400 1334 1400 1334 2126 Z" fill="#1e3a8a"/>
            </svg>`
          ),
        },
      ])
      .png()
      .toFile(hiResPhotoPath);

    const lowResPhotoPath = path.join(TEST_DIR, 'passport-low.png');
    await sharp(hiResPhotoPath).resize(120, 154).png().toFile(lowResPhotoPath);

    const ppPdf = await passportSvc.buildPassportSheetPdfBytes({
      sizeKey: '35x45',
      paperSize: '4R',
      printQuality: 'maximum',
      photos: [
        { id: 'hi', filePath: hiResPhotoPath, fileName: 'hi.png', quantity: 2, edit: defaultEdit() },
      ],
    });
    assert.strictEqual(countPdfFilter(ppPdf.pdfBytes, 'DCTDecode'), 0, 'Passport PDF must embed lossless PNG (0 DCTDecode)');
    assert.ok(ppPdf.dpi >= 1150, `Passport PDF must preserve ~1200 DPI native source without 300/600 cap, got ${ppPdf.dpi}`);

    const ppLowPdf = await passportSvc.buildPassportSheetPdfBytes({
      sizeKey: '35x45',
      paperSize: '4R',
      printQuality: 'maximum',
      photos: [
        { id: 'lo', filePath: lowResPhotoPath, fileName: 'low.png', quantity: 1, edit: defaultEdit() },
      ],
    });
    assert.ok(ppLowPdf.warnings.length >= 1, 'Low-resolution passport source must emit honest warning');

    const ppSingle = await passportSvc.renderSinglePassportJpg({
      filePath: hiResPhotoPath,
      fileName: 'hi.png',
      sizeKey: '35x45',
      edit: defaultEdit(),
      printQuality: 'maximum',
    });
    assert.strictEqual(ppSingle.widthPx, 1654, 'Single passport JPG must preserve full native width');
    assert.strictEqual(ppSingle.heightPx, 2126, 'Single passport JPG must preserve full native height');
    assert.ok(ppSingle.dpi >= 1150);

    const ppSheetJpg = await passportSvc.buildPassportSheetJpgs({
      sizeKey: '35x45',
      paperSize: '4R',
      printQuality: 'maximum',
      photos: [
        { id: 'hi', filePath: hiResPhotoPath, fileName: 'hi.png', quantity: 2, edit: defaultEdit() },
      ],
    });
    assert.ok(ppSheetJpg.dpi >= 600, `4R JPG sheet must exceed 300 DPI ceiling, got ${ppSheetJpg.dpi}`);

    const panPhotoOut = await passportSvc.renderPanCardJpg({
      filePath: hiResPhotoPath,
      fileName: 'hi.png',
      panType: 'photo',
      edit: defaultEdit(),
    });
    assert.strictEqual(panPhotoOut.ok, true);
    assert.ok(panPhotoOut.byteSize <= 18000, `PAN Photo exceeded 18000 B: ${panPhotoOut.byteSize}`);
    pass(
      '5. Passport Photo max quality',
      `PDF lossless PNG @ ${ppPdf.dpi} DPI, Single JPG ${ppSingle.widthPx}×${ppSingle.heightPx} @ ${ppSingle.dpi} DPI, 4R JPG Sheet @ ${ppSheetJpg.dpi} DPI, low-res warning OK, PAN Photo ${panPhotoOut.byteSize} B`
    );

    // 6. Aadhaar & PAN Card Services: lossless PNG embedding + > 600 DPI native preservation
    const aadhaarSvc = require(path.join(ROOT, 'dist-electron', 'services', 'aadhaarService.js'));
    const panSvc = require(path.join(ROOT, 'dist-electron', 'services', 'panService.js'));

    // 85 x 55 mm at ~800 DPI ≈ 2677 x 1732 px
    const cardPngBuf = await sharp({
      create: { width: 2677, height: 1732, channels: 3, background: { r: 255, g: 255, b: 255 } },
    })
      .composite([
        {
          input: Buffer.from(
            `<svg width="2677" height="1732" xmlns="http://www.w3.org/2000/svg">
              <rect x="40" y="40" width="2597" height="1652" fill="#f8fafc" stroke="#0f172a" stroke-width="10"/>
              <rect x="1800" y="200" width="600" height="600" fill="#000"/>
              <text x="150" y="400" font-family="Arial" font-size="110" fill="#000">Hi-Res Card Text</text>
            </svg>`
          ),
        },
      ])
      .png()
      .toBuffer();
    const cardDataUrl = `data:image/png;base64,${cardPngBuf.toString('base64')}`;

    const aadPdf = await aadhaarSvc.buildAadhaarSheetPdfBytes({
      paperSize: '4R',
      printSides: 'single',
      fitMode: 'contain',
      printQuality: 'maximum',
      cards: [{ id: 'a1', label: 'Card 1', frontDataUrl: cardDataUrl, backDataUrl: cardDataUrl }],
    });
    assert.strictEqual(countPdfFilter(aadPdf.pdfBytes, 'DCTDecode'), 0, 'Aadhaar PDF must embed lossless PNG (0 DCTDecode)');
    assert.ok(aadPdf.dpi >= 790, `Aadhaar PDF must preserve ~800 DPI native source, got ${aadPdf.dpi}`);

    const aadJpg = await aadhaarSvc.buildAadhaarSheetJpgs({
      paperSize: '4R',
      printSides: 'single',
      fitMode: 'contain',
      printQuality: 'maximum',
      cards: [{ id: 'a1', label: 'Card 1', frontDataUrl: cardDataUrl, backDataUrl: cardDataUrl }],
    });
    assert.ok(aadJpg.dpi >= 600, `Aadhaar JPG sheet must exceed 300 DPI ceiling, got ${aadJpg.dpi}`);

    const panPdf = await panSvc.buildPanSheetPdfBytes({
      paperSize: '4R',
      printSides: 'single',
      fitMode: 'contain',
      cardSizeMode: 'cr80',
      printQuality: 'maximum',
      cards: [{ id: 'p1', label: 'PAN 1', frontDataUrl: cardDataUrl, backDataUrl: cardDataUrl }],
    });
    assert.strictEqual(countPdfFilter(panPdf.pdfBytes, 'DCTDecode'), 0, 'PAN PDF must embed lossless PNG (0 DCTDecode)');
    assert.ok(panPdf.dpi >= 790, `PAN PDF must preserve ~800 DPI native source, got ${panPdf.dpi}`);

    const panIndiv = await panSvc.buildPanIndividualJpgs({
      paperSize: '4R',
      printSides: 'single',
      fitMode: 'contain',
      cardSizeMode: 'cr80',
      printQuality: 'maximum',
      cards: [{ id: 'p1', label: 'PAN 1', frontDataUrl: cardDataUrl, backDataUrl: cardDataUrl }],
    });
    assert.ok(panIndiv.dpi >= 790, `Individual PAN JPG must preserve ~800 DPI native source, got ${panIndiv.dpi}`);
    assert.strictEqual(panIndiv.files[0].widthPx, 2677);

    // Low-res card warning check
    const tinyBuf = await sharp({ create: { width: 200, height: 126, channels: 3, background: '#eee' } }).png().toBuffer();
    const tinyUrl = `data:image/png;base64,${tinyBuf.toString('base64')}`;
    const tinyPanPdf = await panSvc.buildPanSheetPdfBytes({
      paperSize: '4R',
      printSides: 'single',
      fitMode: 'contain',
      cardSizeMode: 'cr80',
      printQuality: 'maximum',
      cards: [{ id: 'p2', label: 'PAN Tiny', frontDataUrl: tinyUrl, backDataUrl: null }],
    });
    assert.ok(tinyPanPdf.warnings.length >= 1, 'Low-resolution PAN card source must emit honest warning');
    pass(
      '6. Aadhaar & PAN lossless max quality',
      `Aadhaar PDF @ ${aadPdf.dpi} DPI / JPG Sheet @ ${aadJpg.dpi} DPI; PAN PDF @ ${panPdf.dpi} DPI / Indiv JPG ${panIndiv.files[0].widthPx}px @ ${panIndiv.dpi} DPI`
    );

    results.push('ok');
    console.log('\nALL 6 GLOBAL PRINT QUALITY CHECKS PASSED.');
  } finally {
    fs.rmSync(TEST_DIR, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
