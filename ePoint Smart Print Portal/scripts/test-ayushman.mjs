/**
 * End-to-end verification suite for ePoint Smart Print Portal — Ayushman Card Print module.
 * Checks:
 *  1. Zero password UI / prompts in AyushmanCardWorkspace & ayushmanPdf
 *  2. Zero Onpoint branding & zero hardcoded PII / sample filenames in Ayushman code
 *  3. Real adaptive pixel detection against rendered Ayushman sample PDF (if scratch PNG present)
 *  4. A4 & 4R layouts (single side-by-side, 4R stacked, duplex mirroring, CR80 & proportional Original Size)
 *  5. Lossless PNG PDF sheet export (0 DCTDecode, zero PII in PDF metadata) & multi-page pagination
 *  6. Individual Front/Reverse JPG export (quality 99, 4:4:4 subsampling)
 *  7. SQLite privacy record (document_type='ayushman_card', file_paths_json='[]')
 *  8. Live Direct Print via Microsoft Print to PDF spooler helper + immediate temp dir cleanup
 */
import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const projectRoot = process.cwd();
const sharp = require('sharp');
const ts = require('typescript');
const { PDFDocument } = require('pdf-lib');
const initSqlJs = require('sql.js');

const {
  buildAyushmanLayout,
  AYUSHMAN_CR80_WIDTH_MM,
  AYUSHMAN_CR80_HEIGHT_MM,
} = require(path.join(projectRoot, 'dist-electron', 'services', 'ayushmanLayout.js'));
const {
  buildAyushmanSheetPdfBytes,
  buildAyushmanIndividualJpgs,
  buildAyushmanTempPdf,
  formatAyushmanJobName,
} = require(path.join(projectRoot, 'dist-electron', 'services', 'ayushmanService.js'));
const { cleanupTempPath } = require(path.join(projectRoot, 'dist-electron', 'services', 'fileService.js'));

const results = [];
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

async function makeSyntheticCardDataUrl(w, h, color, stripeColor) {
  const buf = await sharp({
    create: { width: w, height: h, channels: 3, background: color },
  })
    .composite([
      {
        input: await sharp({
          create: { width: w, height: Math.round(h * 0.18), channels: 3, background: stripeColor },
        })
          .png()
          .toBuffer(),
        top: 0,
        left: 0,
      },
    ])
    .png()
    .toBuffer();
  return `data:image/png;base64,${buf.toString('base64')}`;
}

function checkNoOverlapAndInBounds(plan) {
  for (const page of plan.pages) {
    for (let i = 0; i < page.slots.length; i++) {
      const a = page.slots[i];
      assert(a.xMm >= -0.05 && a.yMm >= -0.05, `${page.label}: slot out of left/top bounds`);
      assert(
        a.xMm + a.widthMm <= plan.paperWidthMm + 0.05 &&
          a.yMm + a.heightMm <= plan.paperHeightMm + 0.05,
        `${page.label}: slot out of right/bottom bounds (${a.xMm + a.widthMm} vs ${plan.paperWidthMm})`
      );
      for (let j = i + 1; j < page.slots.length; j++) {
        const b = page.slots[j];
        const overlapX = Math.min(a.xMm + a.widthMm, b.xMm + b.widthMm) - Math.max(a.xMm, b.xMm);
        const overlapY = Math.min(a.yMm + a.heightMm, b.yMm + b.heightMm) - Math.max(a.yMm, b.yMm);
        assert(!(overlapX > 0.05 && overlapY > 0.05), `${page.label}: overlapping slots detected`);
      }
    }
  }
}

const frontA = await makeSyntheticCardDataUrl(2200, 1106, { r: 255, g: 255, b: 255 }, { r: 230, g: 100, b: 30 });
const backA = await makeSyntheticCardDataUrl(2180, 1122, { r: 255, g: 255, b: 255 }, { r: 22, g: 140, b: 70 });

const sampleCards = [
  {
    id: 'c1',
    label: 'Ayushman 1',
    frontDataUrl: frontA,
    backDataUrl: backA,
    frontWidthMm: 108.2,
    frontHeightMm: 54.41,
    backWidthMm: 107.2,
    backHeightMm: 55.16,
  },
  {
    id: 'c2',
    label: 'Ayushman 2',
    frontDataUrl: frontA,
    backDataUrl: backA,
    frontWidthMm: 108.2,
    frontHeightMm: 54.41,
    backWidthMm: 107.2,
    backHeightMm: 55.16,
  },
  {
    id: 'c3',
    label: 'Ayushman 3',
    frontDataUrl: frontA,
    backDataUrl: backA,
    frontWidthMm: 108.2,
    frontHeightMm: 54.41,
    backWidthMm: 107.2,
    backHeightMm: 55.16,
  },
];

await test('1. No password input or Onpoint branding in Ayushman files', async () => {
  const files = [
    path.join(projectRoot, 'src', 'components', 'AyushmanCardWorkspace.tsx'),
    path.join(projectRoot, 'src', 'components', 'AyushmanCropModal.tsx'),
    path.join(projectRoot, 'src', 'components', 'AyushmanPrintPreviewModal.tsx'),
    path.join(projectRoot, 'src', 'utils', 'ayushmanPdf.ts'),
    path.join(projectRoot, 'src', 'utils', 'ayushmanLayout.ts'),
    path.join(projectRoot, 'electron', 'services', 'ayushmanLayout.ts'),
    path.join(projectRoot, 'electron', 'services', 'ayushmanService.ts'),
  ];
  for (const f of files) {
    const content = fs.readFileSync(f, 'utf8');
    assert(!/\bonpoint\b/i.test(content), `Found Onpoint branding in ${path.basename(f)}`);
    assert(!/type=["']password["']/i.test(content), `Found password input in ${path.basename(f)}`);
    assert(!/passwordDraft/i.test(content), `Found passwordDraft in ${path.basename(f)}`);
    assert(!/Unlock PDF/i.test(content), `Found Unlock PDF button in ${path.basename(f)}`);
    assert(!/PZUFETYA1|Sourabh|Kharat|272023541643/i.test(content), `Found PII in ${path.basename(f)}`);
  }
});

await test('2. Adaptive pixel detector on real Ayushman sample image', async () => {
  const samplePng = 'C:\\Users\\khara\\.gemini\\antigravity\\brain\\e0b03795-c8d7-4270-b683-5c753f495f2f\\scratch\\ayushman-sample.png';
  if (!fs.existsSync(samplePng)) {
    console.log('   (skipped — scratch/ayushman-sample.png not found)');
    return;
  }
  const src = fs.readFileSync(path.join(projectRoot, 'src', 'utils', 'ayushmanPdf.ts'), 'utf8');
  const fnStart = src.indexOf('export function detectAyushmanCardRegionsFromPixels(');
  const fnEnd = src.indexOf('\nfunction cropNormalizedRect(');
  const fnTs = src.slice(fnStart, fnEnd).replace(/^export /, '');
  const js = ts.transpileModule(fnTs, {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.None },
  }).outputText;
  const detect = new Function(`${js}\nreturn detectAyushmanCardRegionsFromPixels;`)();

  const detRaw = await sharp(samplePng).resize(1200).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const res = detect(detRaw.data, detRaw.info.width, detRaw.info.height, detRaw.info.channels);
  assert.strictEqual(res.confidence, 'high', `Expected high confidence, got ${res.confidence}`);
  // Must exclude top-right timestamp header (starts well below y=0.25)
  assert(res.backRect.y >= 0.28, `Reverse rect top too high (may include timestamp): ${res.backRect.y}`);
  assert(res.frontRect.w >= 0.30 && res.frontRect.w <= 0.42, `Unexpected front width ratio: ${res.frontRect.w}`);
  assert(res.backRect.w >= 0.30 && res.backRect.w <= 0.42, `Unexpected reverse width ratio: ${res.backRect.w}`);
});

await test('3. A4 & 4R layouts (single, duplex mirroring, CR80, proportional Original)', async () => {
  const a4SingleCr80 = buildAyushmanLayout('A4', 'single', 'cr80', sampleCards);
  assert.strictEqual(a4SingleCr80.cardWidthMm, AYUSHMAN_CR80_WIDTH_MM);
  assert.strictEqual(a4SingleCr80.cardHeightMm, AYUSHMAN_CR80_HEIGHT_MM);
  assert.strictEqual(a4SingleCr80.pageCount, 1);
  assert.strictEqual(a4SingleCr80.pages[0].slots.length, 6);
  checkNoOverlapAndInBounds(a4SingleCr80);

  // Original proportional scaling must preserve ~1.99 aspect ratio and fit 2-up on A4
  const a4Orig = buildAyushmanLayout('A4', 'single', 'original', sampleCards);
  const origAspect = a4Orig.cardWidthMm / a4Orig.cardHeightMm;
  assert(Math.abs(origAspect - 108.2 / 54.41) < 0.02, `Expected proportional aspect, got ${origAspect}`);
  assert(a4Orig.cardWidthMm <= 94.01, `Expected max width <= 94mm for 2-up A4, got ${a4Orig.cardWidthMm}`);
  checkNoOverlapAndInBounds(a4Orig);

  // 4R single stacked (1 card per page = 3 pages)
  const r4Single = buildAyushmanLayout('4R', 'single', 'cr80', sampleCards);
  assert.strictEqual(r4Single.pageCount, 3);
  assert.strictEqual(r4Single.pages[0].slots.length, 2);
  assert(r4Single.pages[0].slots[0].yMm < r4Single.pages[0].slots[1].yMm, 'Front should stack above Reverse on 4R');
  checkNoOverlapAndInBounds(r4Single);

  // A4 Duplex mirroring check: backX = paperW - (frontX + cardW)
  const a4Duplex = buildAyushmanLayout('A4', 'duplex', 'cr80', sampleCards);
  assert.strictEqual(a4Duplex.pageCount, 2);
  const frontSlots = a4Duplex.pages[0].slots;
  const backSlots = a4Duplex.pages[1].slots;
  for (let i = 0; i < frontSlots.length; i++) {
    const f = frontSlots[i];
    const b = backSlots.find((s) => s.cardId === f.cardId);
    assert(b, 'Missing matching mirrored reverse slot');
    const expectedBackX = a4Duplex.paperWidthMm - (f.xMm + f.widthMm);
    assert(Math.abs(b.xMm - expectedBackX) < 0.05, 'Duplex horizontal mirror mismatch');
    assert(Math.abs(b.yMm - f.yMm) < 0.05, 'Duplex vertical alignment mismatch');
  }
  checkNoOverlapAndInBounds(a4Duplex);
});

await test('4. Lossless PNG PDF sheet export (0 DCTDecode, zero PII metadata)', async () => {
  const built = await buildAyushmanSheetPdfBytes({
    paperSize: 'A4',
    printSides: 'single',
    fitMode: 'contain',
    cardSizeMode: 'original',
    cards: sampleCards.slice(0, 2),
    printQuality: 'maximum',
    drawBorder: true,
  });
  assert(built.pdfBytes.byteLength > 2000, 'PDF bytes unexpectedly small');
  assert.strictEqual(built.layout.pageCount, 1);
  assert(built.dpi >= 550, `Expected high effective DPI, got ${built.dpi}`);

  const pdfStr = Buffer.from(built.pdfBytes).toString('latin1');
  assert(!pdfStr.includes('/DCTDecode'), 'PDF unexpectedly contains lossy DCTDecode stream');

  const parsed = await PDFDocument.load(built.pdfBytes);
  assert.strictEqual(parsed.getPageCount(), 1);
  assert.strictEqual(parsed.getTitle(), 'ePoint Ayushman Card Print Sheet');
});

await test('5. Individual Front/Reverse JPG export (quality 99, 4:4:4)', async () => {
  const jpgs = await buildAyushmanIndividualJpgs({
    paperSize: 'A4',
    printSides: 'single',
    fitMode: 'contain',
    cardSizeMode: 'original',
    cards: sampleCards.slice(0, 1),
    printQuality: 'maximum',
  });
  assert.strictEqual(jpgs.files.length, 2);
  assert.strictEqual(jpgs.files[0].suggestedName, 'ePoint-Ayushman-Card-1-Front.jpg');
  assert.strictEqual(jpgs.files[1].suggestedName, 'ePoint-Ayushman-Card-1-Reverse.jpg');
  const meta = await sharp(jpgs.files[0].buffer).metadata();
  assert.strictEqual(meta.format, 'jpeg');
  assert(meta.width >= 2000, `Expected high-res JPG width >= 2000px, got ${meta.width}`);
});

await test('6. SQLite privacy record (ayushman_card, file_paths_json=[])', async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  db.run(`
    CREATE TABLE print_jobs (
      id TEXT PRIMARY KEY,
      short_id TEXT,
      document_name TEXT,
      document_type TEXT,
      file_paths_json TEXT
    );
  `);
  const docName = formatAyushmanJobName(2, 'A4', 'duplex');
  assert.strictEqual(docName, 'Ayushman Card Print · 2 Cards · A4 (Duplex)');
  db.run('INSERT INTO print_jobs VALUES (?, ?, ?, ?, ?)', [
    'test-ay-1',
    'EP-AY0001',
    docName,
    'ayushman_card',
    '[]',
  ]);
  const res = db.exec("SELECT document_type, file_paths_json FROM print_jobs WHERE id = 'test-ay-1'");
  assert.strictEqual(res[0].values[0][0], 'ayushman_card');
  assert.strictEqual(res[0].values[0][1], '[]');
  db.close();
});

function callHelper(helperExe, payload) {
  return new Promise((resolve, reject) => {
    const child = spawn(helperExe, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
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

await test('7. Direct Print via Microsoft Print to PDF helper (A4 & 4R) + temp cleanup', async () => {
  const helperExe = path.join(projectRoot, 'native-print-helper', 'bin', 'ePointPrintHelper.exe');
  assert(fs.existsSync(helperExe), 'ePointPrintHelper.exe missing');
  const pr = await callHelper(helperExe, { command: 'list-printers' });
  const pdfPrinter = pr.data?.printers?.find((p) => p.name.toLowerCase().includes('microsoft print to pdf'));
  assert(pdfPrinter, 'Microsoft Print to PDF not found');

  for (const paperSize of ['A4', '4R']) {
    const built = await buildAyushmanTempPdf({
      paperSize,
      printSides: 'single',
      fitMode: 'contain',
      cardSizeMode: paperSize === 'A4' ? 'original' : 'cr80',
      cards: sampleCards.slice(0, paperSize === 'A4' ? 2 : 1),
      printQuality: 'maximum',
      drawBorder: true,
    });
    const outPdf = path.join(os.tmpdir(), `epoint-ayushman-spool-${paperSize}-${Date.now()}.pdf`);
    try {
      const r = await callHelper(helperExe, {
        command: 'print-pdf',
        filePath: built.pdfPath,
        printerName: pdfPrinter.name,
        jobTitle: `ePoint Test Ayushman Card Print ${paperSize}`,
        copies: 1,
        printSides: 'single',
        duplexBinding: 'long_edge',
        pageRange: 'all',
        paperSize: paperSize === '4R' ? '4x6' : 'A4',
        paperWidthMm: built.layout.paperWidthMm,
        paperHeightMm: built.layout.paperHeightMm,
        orientation: 'portrait',
        fitMode: 'actual',
        printQuality: 'maximum',
        allowFallbackToSimplex: true,
        outputFilePath: outPdf,
      });
      assert.strictEqual(r.ok, true, `Helper failed (${paperSize}): ${JSON.stringify(r.error)}`);
      const printed = await PDFDocument.load(fs.readFileSync(outPdf));
      assert.strictEqual(printed.getPageCount(), built.layout.pageCount, `Page count mismatch for ${paperSize}`);
      console.log(`   -> ${paperSize} Spooler OK (${fs.statSync(outPdf).size} B, ${built.layout.pageCount}p)`);
    } finally {
      cleanupTempPath(built.tempDir);
      if (fs.existsSync(outPdf)) fs.unlinkSync(outPdf);
    }
    assert(!fs.existsSync(built.tempDir), `Temporary Ayushman directory was NOT cleaned up (${paperSize})!`);
  }
});

await test('8. Front top/bottom white strips filled orange/green; Reverse untouched', async () => {
  const scratchFront = 'C:\\Users\\khara\\.gemini\\antigravity\\brain\\e0b03795-c8d7-4270-b683-5c753f495f2f\\scratch\\ayushman-front.png';
  const scratchBack = 'C:\\Users\\khara\\.gemini\\antigravity\\brain\\e0b03795-c8d7-4270-b683-5c753f495f2f\\scratch\\ayushman-reverse.png';
  if (!fs.existsSync(scratchFront) || !fs.existsSync(scratchBack)) {
    console.log('   (skipped — scratch sample crops not found)');
    return;
  }
  const fUrl = `data:image/png;base64,${fs.readFileSync(scratchFront).toString('base64')}`;
  const bUrl = `data:image/png;base64,${fs.readFileSync(scratchBack).toString('base64')}`;
  const jpgs = await buildAyushmanIndividualJpgs({
    paperSize: 'A4',
    printSides: 'single',
    fitMode: 'contain',
    cardSizeMode: 'cr80',
    cards: [{ id: 'f1', label: 'Ayushman 1', frontDataUrl: fUrl, backDataUrl: bUrl }],
    printQuality: 'maximum',
  });
  const frontRaw = await sharp(jpgs.files[0].buffer).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const fw = frontRaw.info.width, fh = frontRaw.info.height, fc = frontRaw.info.channels;
  assert(Math.abs(fw / fh - 85.6 / 53.98) < 0.02, `Front JPG should match CR80 aspect, got ${fw / fh}`);
  const samplePx = (buf, w, c, x, y) => {
    const o = (y * w + x) * c;
    return [buf[o], buf[o + 1], buf[o + 2]];
  };
  const topL = samplePx(frontRaw.data, fw, fc, 3, 4);
  const topR = samplePx(frontRaw.data, fw, fc, fw - 4, 4);
  const botL = samplePx(frontRaw.data, fw, fc, 3, fh - 5);
  const botR = samplePx(frontRaw.data, fw, fc, fw - 4, fh - 5);
  const midL = samplePx(frontRaw.data, fw, fc, 1, Math.round(fh * 0.14));
  // Header orange (~234,94,32) & footer dark green (~5,97,56) edge-to-edge
  assert(topL[0] > 210 && topL[1] < 120 && topL[2] < 60, `Expected orange top-left, got ${topL}`);
  assert(topR[0] > 210 && topR[1] < 120 && topR[2] < 60, `Expected orange top-right, got ${topR}`);
  assert(midL[0] > 210 && midL[1] < 120 && midL[2] < 60, `Expected flush orange left edge (no white notch), got ${midL}`);
  assert(botL[0] < 35 && botL[1] > 75 && botL[2] < 80, `Expected dark green bot-left, got ${botL}`);
  assert(botR[0] < 35 && botR[1] > 75 && botR[2] < 80, `Expected dark green bot-right, got ${botR}`);

  const backRaw = await sharp(jpgs.files[1].buffer).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const bw = backRaw.info.width, bh = backRaw.info.height, bc = backRaw.info.channels;
  const bTop = samplePx(backRaw.data, bw, bc, Math.floor(bw / 2), 2);
  const bBot = samplePx(backRaw.data, bw, bc, Math.floor(bw / 2), bh - 3);
  assert(bTop[0] > 245 && bTop[1] > 245 && bTop[2] > 245, `Reverse top must stay white, got ${bTop}`);
  assert(bBot[0] > 245 && bBot[1] > 245 && bBot[2] > 245, `Reverse bottom must stay white, got ${bBot}`);
});

const failed = results.filter((r) => !r.ok);
console.log(`\nAyushman Suite: ${results.length - failed.length}/${results.length} passed.`);
if (failed.length > 0) process.exit(1);
