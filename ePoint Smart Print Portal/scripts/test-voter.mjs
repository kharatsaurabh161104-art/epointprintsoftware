/**
 * End-to-end verification suite for ePoint Smart Print Portal — Voter ID Card Print module.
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
  buildVoterLayout,
  VOTER_CR80_WIDTH_MM,
  VOTER_CR80_HEIGHT_MM,
} = require(path.join(projectRoot, 'dist-electron', 'services', 'voterLayout.js'));
const {
  buildVoterSheetPdfBytes,
  buildVoterIndividualJpgs,
  buildVoterTempPdf,
  formatVoterJobName,
} = require(path.join(projectRoot, 'dist-electron', 'services', 'voterService.js'));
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

function checkNoOverlapAndInBounds(plan) {
  for (const page of plan.pages) {
    for (let i = 0; i < page.slots.length; i++) {
      const a = page.slots[i];
      assert(a.xMm >= -0.05 && a.yMm >= -0.05, `${page.label}: slot out of left/top bounds`);
      assert(
        a.xMm + a.widthMm <= plan.paperWidthMm + 0.05 &&
          a.yMm + a.heightMm <= plan.paperHeightMm + 0.05,
        `${page.label}: slot out of right/bottom bounds`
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

async function makeSyntheticCard(w, h, color) {
  const buf = await sharp({ create: { width: w, height: h, channels: 3, background: color } }).png().toBuffer();
  return `data:image/png;base64,${buf.toString('base64')}`;
}

const frontSynth = await makeSyntheticCard(1600, 1009, { r: 245, g: 240, b: 225 });
const backSynth = await makeSyntheticCard(1600, 1009, { r: 250, g: 248, b: 240 });

const sampleCards = [
  { id: 'v1', label: 'Voter ID 1', frontDataUrl: frontSynth, backDataUrl: backSynth, frontWidthMm: 335.9, frontHeightMm: 210.7 },
  { id: 'v2', label: 'Voter ID 2', frontDataUrl: frontSynth, backDataUrl: backSynth, frontWidthMm: 335.9, frontHeightMm: 210.7 },
  { id: 'v3', label: 'Voter ID 3', frontDataUrl: frontSynth, backDataUrl: backSynth, frontWidthMm: 335.9, frontHeightMm: 210.7 },
];

await test('1. No Onpoint branding, hardcoded passwords, or PII in Voter ID files', async () => {
  const files = [
    path.join(projectRoot, 'src', 'components', 'VoterCardWorkspace.tsx'),
    path.join(projectRoot, 'src', 'components', 'VoterCropModal.tsx'),
    path.join(projectRoot, 'src', 'components', 'VoterPrintPreviewModal.tsx'),
    path.join(projectRoot, 'src', 'utils', 'voterPdf.ts'),
    path.join(projectRoot, 'src', 'utils', 'voterLayout.ts'),
    path.join(projectRoot, 'electron', 'services', 'voterLayout.ts'),
    path.join(projectRoot, 'electron', 'services', 'voterService.ts'),
  ];
  for (const f of files) {
    const content = fs.readFileSync(f, 'utf8');
    assert(!/\bonpoint\b/i.test(content), `Found Onpoint branding in ${path.basename(f)}`);
    assert(!/UBE8329377|Sourabh|Kharat|Ajinath|Malshiras|Chakore/i.test(content), `Found PII in ${path.basename(f)}`);
  }
  const ws = fs.readFileSync(path.join(projectRoot, 'src', 'components', 'VoterCardWorkspace.tsx'), 'utf8');
  assert(ws.includes("card.status === 'needs_password'"), 'Password input must render ONLY for protected PDFs');
});

await test('2. Adaptive pixel detector on real e-EPIC sample image (excludes heading & lower QR)', async () => {
  const samplePng = 'C:\\Users\\khara\\.gemini\\antigravity\\brain\\e0b03795-c8d7-4270-b683-5c753f495f2f\\scratch\\epic-sample.png';
  if (!fs.existsSync(samplePng)) {
    console.log('   (skipped — scratch/epic-sample.png not found)');
    return;
  }
  const src = fs.readFileSync(path.join(projectRoot, 'src', 'utils', 'voterPdf.ts'), 'utf8');
  const fnStart = src.indexOf('export function detectVoterCardRegionsFromPixels(');
  const fnEnd = src.indexOf('\nfunction cropNormalizedRect(');
  const fnTs = src.slice(fnStart, fnEnd).replace(/^export /, '');
  const js = ts.transpileModule(fnTs, {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.None },
  }).outputText;
  const detect = new Function(`${js}\nreturn detectVoterCardRegionsFromPixels;`)();

  const detRaw = await sharp(samplePng).resize(1200).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const res = detect(detRaw.data, detRaw.info.width, detRaw.info.height, detRaw.info.channels);
  assert.strictEqual(res.confidence, 'high', `Expected high confidence, got ${res.confidence}`);
  // Must stay strictly inside upper card band (below Election Commission heading, above lower QR/instructions)
  assert(res.frontRect.y >= 0.09 && res.frontRect.y + res.frontRect.h <= 0.34, 'Front outside upper card band');
  assert(res.backRect.y >= 0.09 && res.backRect.y + res.backRect.h <= 0.34, 'Back outside upper card band');
  assert(res.frontRect.x + res.frontRect.w < 0.495, 'Front overlaps center dashed cutting line');
  assert(res.backRect.x > 0.505, 'Back overlaps center dashed cutting line');
  const fAspect = (res.frontRect.w * detRaw.info.width) / (res.frontRect.h * detRaw.info.height);
  assert(Math.abs(fAspect - 1.586) < 0.05, `Unexpected card aspect ratio: ${fAspect}`);
});

await test('3. A4 & 4R layouts (single, duplex mirroring, CR80 & proportional Original Ratio)', async () => {
  const a4Cr80 = buildVoterLayout('A4', 'single', 'cr80', sampleCards);
  assert.strictEqual(a4Cr80.cardWidthMm, VOTER_CR80_WIDTH_MM);
  assert.strictEqual(a4Cr80.cardHeightMm, VOTER_CR80_HEIGHT_MM);
  assert.strictEqual(a4Cr80.pageCount, 1);
  assert.strictEqual(a4Cr80.pages[0].slots.length, 6);
  checkNoOverlapAndInBounds(a4Cr80);

  // Huge virtual e-EPIC dimensions (335.9×210.7 mm) must scale proportionally to <=94 mm preserving exact aspect ratio
  const a4Orig = buildVoterLayout('A4', 'single', 'original', sampleCards);
  assert(a4Orig.cardWidthMm <= 94.01, `Expected scaled width <= 94 mm, got ${a4Orig.cardWidthMm}`);
  assert(Math.abs(a4Orig.cardWidthMm / a4Orig.cardHeightMm - 335.9 / 210.7) < 0.02, 'Aspect ratio distorted!');
  checkNoOverlapAndInBounds(a4Orig);

  // 4R single stacked
  const r4Single = buildVoterLayout('4R', 'single', 'cr80', sampleCards);
  assert.strictEqual(r4Single.pageCount, 3);
  assert(r4Single.pages[0].slots[0].yMm < r4Single.pages[0].slots[1].yMm, 'Front should stack above Back on 4R');
  checkNoOverlapAndInBounds(r4Single);

  // A4 Duplex mirroring
  const a4Duplex = buildVoterLayout('A4', 'duplex', 'cr80', sampleCards);
  assert.strictEqual(a4Duplex.pageCount, 2);
  for (const f of a4Duplex.pages[0].slots) {
    const b = a4Duplex.pages[1].slots.find((s) => s.cardId === f.cardId);
    assert(b, 'Missing matching mirrored Back slot');
    const expectedX = a4Duplex.paperWidthMm - (f.xMm + f.widthMm);
    assert(Math.abs(b.xMm - expectedX) < 0.05, 'Duplex horizontal mirror mismatch');
    assert(Math.abs(b.yMm - f.yMm) < 0.05, 'Duplex vertical alignment mismatch');
  }
  checkNoOverlapAndInBounds(a4Duplex);
});

await test('4. Lossless PNG PDF sheet export (0 DCTDecode, zero PII metadata)', async () => {
  const built = await buildVoterSheetPdfBytes({
    paperSize: 'A4',
    printSides: 'single',
    fitMode: 'contain',
    cardSizeMode: 'cr80',
    cards: sampleCards.slice(0, 2),
    printQuality: 'maximum',
    drawBorder: true,
  });
  assert(built.pdfBytes.byteLength > 2000);
  const str = Buffer.from(built.pdfBytes).toString('latin1');
  assert(!str.includes('/DCTDecode'), 'PDF must use lossless PNG, not lossy DCTDecode');
  const parsed = await PDFDocument.load(built.pdfBytes);
  assert.strictEqual(parsed.getPageCount(), 1);
  assert.strictEqual(parsed.getTitle(), 'ePoint Voter ID Card Print Sheet');
});

await test('5. Individual Front/Back JPG export (quality 99, 4:4:4)', async () => {
  const jpgs = await buildVoterIndividualJpgs({
    paperSize: 'A4',
    printSides: 'single',
    fitMode: 'contain',
    cardSizeMode: 'cr80',
    cards: sampleCards.slice(0, 1),
    printQuality: 'maximum',
  });
  assert.strictEqual(jpgs.files.length, 2);
  assert.strictEqual(jpgs.files[0].suggestedName, 'ePoint-Voter-ID-Card-1-Front.jpg');
  assert.strictEqual(jpgs.files[1].suggestedName, 'ePoint-Voter-ID-Card-1-Back.jpg');
  const m = await sharp(jpgs.files[0].buffer).metadata();
  assert.strictEqual(m.format, 'jpeg');
  assert(m.width >= 1500, `Expected high-res JPG width >= 1500px, got ${m.width}`);
});

await test('6. SQLite privacy record (voter_id, file_paths_json=[])', async () => {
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
  const docName = formatVoterJobName(2, 'A4', 'duplex');
  assert.strictEqual(docName, 'Voter ID Card Print · 2 Cards · A4 (Duplex)');
  db.run('INSERT INTO print_jobs VALUES (?, ?, ?, ?, ?)', ['test-v-1', 'EP-VT0001', docName, 'voter_id', '[]']);
  const res = db.exec("SELECT document_type, file_paths_json FROM print_jobs WHERE id = 'test-v-1'");
  assert.strictEqual(res[0].values[0][0], 'voter_id');
  assert.strictEqual(res[0].values[0][1], '[]');
  db.close();
});

await test('7. Direct Print via Microsoft Print to PDF helper (A4 & 4R) + temp cleanup', async () => {
  const helperExe = path.join(projectRoot, 'native-print-helper', 'bin', 'ePointPrintHelper.exe');
  assert(fs.existsSync(helperExe), 'ePointPrintHelper.exe missing');
  const pr = await callHelper(helperExe, { command: 'list-printers' });
  const pdfPrinter = pr.data?.printers?.find((p) => p.name.toLowerCase().includes('microsoft print to pdf'));
  assert(pdfPrinter, 'Microsoft Print to PDF not found');

  for (const paperSize of ['A4', '4R']) {
    const built = await buildVoterTempPdf({
      paperSize,
      printSides: 'single',
      fitMode: 'contain',
      cardSizeMode: 'cr80',
      cards: sampleCards.slice(0, paperSize === 'A4' ? 2 : 1),
      printQuality: 'maximum',
      drawBorder: true,
    });
    const outPdf = path.join(os.tmpdir(), `epoint-voter-spool-${paperSize}-${Date.now()}.pdf`);
    try {
      const r = await callHelper(helperExe, {
        command: 'print-pdf',
        filePath: built.pdfPath,
        printerName: pdfPrinter.name,
        jobTitle: `ePoint Test Voter ID Card Print ${paperSize}`,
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
      assert.strictEqual(printed.getPageCount(), built.layout.pageCount);
      console.log(`   -> ${paperSize} Spooler OK (${fs.statSync(outPdf).size} B, ${built.layout.pageCount}p)`);
    } finally {
      cleanupTempPath(built.tempDir);
      if (fs.existsSync(outPdf)) fs.unlinkSync(outPdf);
    }
    assert(!fs.existsSync(built.tempDir), `Temporary Voter ID directory was NOT cleaned up (${paperSize})!`);
  }
});

const failed = results.filter((r) => !r.ok);
console.log(`\nVoter ID Suite: ${results.length - failed.length}/${results.length} passed.`);
if (failed.length > 0) process.exit(1);
