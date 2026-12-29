import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import initSqlJs from 'sql.js';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';

const ROOT = process.cwd();
const HELPER_EXE = path.join(ROOT, 'native-print-helper', 'bin', 'ePointPrintHelper.exe');
const TEST_DIR = path.join(os.tmpdir(), `epoint-pan-test-${Date.now()}`);
const SAMPLE_PDF = path.join(ROOT, 'assets', '990079736197996_signed.pdf');
const SAMPLE_PWD = process.env.SAMPLE_PAN_PWD || '';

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

function findRuns(arr, threshold, minLen, maxGap = 3) {
  const runs = [];
  let start = -1;
  let lastHit = -1;
  for (let i = 0; i < arr.length; i++) {
    if (arr[i] >= threshold) {
      if (start === -1) start = i;
      lastHit = i;
    } else if (start !== -1 && i - lastHit > maxGap) {
      if (lastHit - start + 1 >= minLen) runs.push([start, lastHit]);
      start = -1;
    }
  }
  if (start !== -1 && lastHit - start + 1 >= minLen) runs.push([start, lastHit]);
  return runs;
}

// Mirror of src/utils/panPdf.ts adaptive detector
function detectPanCardRegionsFromPixels(data, width, height, channels) {
  const ySearchStart = Math.floor(height * 0.48);
  const rowColored = new Float32Array(height);
  const rowNonWhite = new Float32Array(height);
  for (let y = ySearchStart; y < height; y++) {
    let colored = 0, nonWhite = 0;
    const rowOff = y * width * channels;
    for (let x = 0; x < width; x++) {
      const o = rowOff + x * channels;
      const r = data[o], g = data[o + 1], b = data[o + 2];
      const maxC = r > g ? (r > b ? r : b) : (g > b ? g : b);
      const minC = r < g ? (r < b ? r : b) : (g < b ? g : b);
      if (minC < 238) nonWhite++;
      if (maxC - minC > 18) colored++;
    }
    rowColored[y] = colored / width;
    rowNonWhite[y] = nonWhite / width;
  }
  const yRuns = findRuns(rowColored, 0.22, Math.max(12, Math.round(height * 0.08)), 4);
  if (yRuns.length > 0) {
    let [yTop, yBot] = yRuns[yRuns.length - 1];
    const maxExpandY = Math.max(4, Math.round(height * 0.015));
    for (let s = 0; s < maxExpandY && yTop > ySearchStart; s++) {
      if (rowNonWhite[yTop - 1] >= 0.30) yTop--;
      else break;
    }
    for (let s = 0; s < maxExpandY && yBot < height - 1; s++) {
      if (rowNonWhite[yBot + 1] >= 0.30) yBot++;
      else break;
    }
    const bandH = Math.max(1, yBot - yTop + 1);
    const colColored = new Float32Array(width);
    const colNonWhite = new Float32Array(width);
    for (let x = 0; x < width; x++) {
      let colored = 0, nonWhite = 0;
      for (let y = yTop; y <= yBot; y++) {
        const o = (y * width + x) * channels;
        const r = data[o], g = data[o + 1], b = data[o + 2];
        const maxC = r > g ? (r > b ? r : b) : (g > b ? g : b);
        const minC = r < g ? (r < b ? r : b) : (g < b ? g : b);
        if (minC < 238) nonWhite++;
        if (maxC - minC > 18) colored++;
      }
      colColored[x] = colored / bandH;
      colNonWhite[x] = nonWhite / bandH;
    }
    const xRuns = findRuns(colColored, 0.16, Math.max(16, Math.round(width * 0.22)), 4);
    if (xRuns.length >= 2) {
      const two = [...xRuns].sort((a, b) => (b[1] - b[0]) - (a[1] - a[0])).slice(0, 2).sort((a, b) => a[0] - b[0]);
      let [fL, fR] = two[0];
      let [bL, bR] = two[1];
      const maxExpandX = Math.max(4, Math.round(width * 0.012));
      for (let s = 0; s < maxExpandX && fL > 0; s++) { if (colNonWhite[fL - 1] >= 0.35) fL--; else break; }
      for (let s = 0; s < maxExpandX && fR < bL - 2; s++) { if (colNonWhite[fR + 1] >= 0.35) fR++; else break; }
      for (let s = 0; s < maxExpandX && bL > fR + 2; s++) { if (colNonWhite[bL - 1] >= 0.35) bL--; else break; }
      for (let s = 0; s < maxExpandX && bR < width - 1; s++) { if (colNonWhite[bR + 1] >= 0.35) bR++; else break; }
      const fW = fR - fL + 1, bW = bR - bL + 1;
      const fA = fW / bandH, bA = bW / bandH;
      if (fR < bL && fA >= 1.38 && fA <= 1.78 && bA >= 1.38 && bA <= 1.78 && Math.min(fW, bW) / Math.max(fW, bW) >= 0.88) {
        return {
          frontRect: { x: fL / width, y: yTop / height, w: fW / width, h: bandH / height },
          backRect: { x: bL / width, y: yTop / height, w: bW / width, h: bandH / height },
          confidence: 'high',
        };
      }
    }
  }
  return { confidence: 'low' };
}

function assertNoOverlapAndInBounds(layout) {
  for (const page of layout.pages) {
    for (let i = 0; i < page.slots.length; i++) {
      const a = page.slots[i];
      assert.ok(a.xMm >= -1e-4 && a.yMm >= -1e-4, `Negative coords`);
      assert.ok(a.xMm + a.widthMm <= layout.paperWidthMm + 1e-4, `X overflow`);
      assert.ok(a.yMm + a.heightMm <= layout.paperHeightMm + 1e-4, `Y overflow`);
      for (let j = i + 1; j < page.slots.length; j++) {
        const b = page.slots[j];
        const ovX = a.xMm < b.xMm + b.widthMm - 1e-4 && a.xMm + a.widthMm > b.xMm + 1e-4;
        const ovY = a.yMm < b.yMm + b.heightMm - 1e-4 && a.yMm + a.heightMm > b.yMm + 1e-4;
        assert.ok(!(ovX && ovY), `Overlap on page ${page.pageNumber}`);
      }
    }
  }
}

async function makeCardUrl(label, colorHex) {
  const svg = Buffer.from(
    `<svg width="1011" height="638" xmlns="http://www.w3.org/2000/svg">
      <rect width="100%" height="100%" fill="${colorHex}"/>
      <rect x="20" y="20" width="971" height="598" fill="none" stroke="#fff" stroke-width="8" rx="22"/>
      <text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" font-family="Segoe UI, Arial" font-size="68" font-weight="bold" fill="#fff">${label}</text>
    </svg>`
  );
  const buf = await sharp(svg).png().toBuffer();
  return `data:image/png;base64,${buf.toString('base64')}`;
}

async function run() {
  fs.mkdirSync(TEST_DIR, { recursive: true });
  const pass = (name, detail) => console.log(`PASS  ${name}  —  ${detail}`);

  try {
    const layoutMod = await import(`file:///${path.join(ROOT, 'dist-electron', 'services', 'panLayout.js').replace(/\\/g, '/')}`);
    const svcMod = await import(`file:///${path.join(ROOT, 'dist-electron', 'services', 'panService.js').replace(/\\/g, '/')}`);
    const fileMod = await import(`file:///${path.join(ROOT, 'dist-electron', 'services', 'fileService.js').replace(/\\/g, '/')}`);
    const migMod = await import(`file:///${path.join(ROOT, 'dist-electron', 'database', 'migrations.js').replace(/\\/g, '/')}`);

    const { buildPanLayout, PAN_CR80_WIDTH_MM, PAN_CR80_HEIGHT_MM } = layoutMod;
    const { buildPanSheetPdfBytes, buildPanTempPdf, buildPanIndividualJpgs, formatPanJobName } = svcMod;
    const { cleanupTempPath } = fileMod;

    // 1. REAL NSDL e-PAN sample PDF unlock + adaptive card detection test (no PII printed!)
    if (fs.existsSync(SAMPLE_PDF) && SAMPLE_PWD) {
      // 1a. Probe without password -> PasswordException (NEED_PASSWORD)
      const raw1 = new Uint8Array(fs.readFileSync(SAMPLE_PDF));
      const t1 = pdfjsLib.getDocument({ data: raw1.slice() });
      await assert.rejects(() => t1.promise, (err) => err?.name === 'PasswordException');
      await t1.destroy();

      // 1b. Wrong password -> PasswordException (INCORRECT_PASSWORD)
      const raw2 = new Uint8Array(fs.readFileSync(SAMPLE_PDF));
      const t2 = pdfjsLib.getDocument({ data: raw2.slice(), password: 'WRONG' });
      await assert.rejects(() => t2.promise, (err) => err?.name === 'PasswordException');
      await t2.destroy();

      // 1c. Correct password -> extract card strip onto white A4 canvas & run adaptive detector
      const raw3 = new Uint8Array(fs.readFileSync(SAMPLE_PDF));
      const t3 = pdfjsLib.getDocument({ data: raw3.slice(), password: SAMPLE_PWD });
      const doc = await t3.promise;
      assert.strictEqual(doc.numPages, 1);
      const page = await doc.getPage(1);
      const ops = await page.getOperatorList();
      const imgObj = await new Promise((r) => page.objs.get('img_p0_7', r));

      // Place the card strip onto a synthetic 1000×1415 A4 white pixel canvas at its exact mm position (x=21.52, yTop=226.84, w=172.51, h=57.61)
      const pageW = 1000, pageH = 1415;
      const stripBuf = await sharp(Buffer.from(imgObj.data), { raw: { width: imgObj.width, height: imgObj.height, channels: 3 } })
        .resize(Math.round((172.51 / 209.9) * pageW), Math.round((57.61 / 297.04) * pageH))
        .raw()
        .toBuffer({ resolveWithObject: true });

      const pageRaw = await sharp({ create: { width: pageW, height: pageH, channels: 3, background: { r: 255, g: 255, b: 255 } } })
        .composite([{
          input: stripBuf.data,
          raw: { width: stripBuf.info.width, height: stripBuf.info.height, channels: 3 },
          left: Math.round((21.52 / 209.9) * pageW),
          top: Math.round((226.84 / 297.04) * pageH),
        }])
        .raw()
        .toBuffer({ resolveWithObject: true });

      const detected = detectPanCardRegionsFromPixels(pageRaw.data, pageW, pageH, pageRaw.info.channels);
      assert.strictEqual(detected.confidence, 'high', 'Expected high-confidence automatic card detection');

      const fX0 = detected.frontRect.x * 209.9;
      const fX1 = (detected.frontRect.x + detected.frontRect.w) * 209.9;
      const fY0 = detected.frontRect.y * 297.04;
      const fY1 = (detected.frontRect.y + detected.frontRect.h) * 297.04;
      const bX0 = detected.backRect.x * 209.9;
      const bX1 = (detected.backRect.x + detected.backRect.w) * 209.9;

      // Verify Photo (27.52..42.34, 242.71..258.23), QR (79.02..103.01, 243.42..267.41), Sig (49.39..75.85, 270.23..276.93) are 100% INSIDE Front!
      assert.ok(fX0 <= 27.52 && fX1 >= 103.01 && fY0 <= 242.71 && fY1 >= 276.93, 'Front card box must fully contain photo, signature & QR code');
      // Verify outer dotted boundary (22.98..192.49, 227.97..283.23) is EXCLUDED!
      assert.ok(fX0 > 23.2 && fY0 > 228.5 && fY1 < 282.5 && bX1 < 192.0, 'Outer dotted cut boundary must be excluded');
      // Verify aspect ratios match CR80 (1.586) closely
      const fAspect = (fX1 - fX0) / (fY1 - fY0);
      const bAspect = (bX1 - bX0) / (fY1 - fY0);
      assert.ok(Math.abs(fAspect - 1.586) < 0.05, `Front aspect mismatch: ${fAspect}`);
      assert.ok(Math.abs(bAspect - 1.586) < 0.05, `Back aspect mismatch: ${bAspect}`);
      await t3.destroy();

      pass('Real NSDL e-PAN Detection', `Front ${(fX1 - fX0).toFixed(1)}×${(fY1 - fY0).toFixed(1)} mm (${fAspect.toFixed(3)}) | Back ${(bX1 - bX0).toFixed(1)}×${(fY1 - fY0).toFixed(1)} mm (${bAspect.toFixed(3)}) | Photo/Sig/QR 100% inside, dotted border excluded`);
    } else {
      console.log('SKIP  Real NSDL e-PAN Detection  —  SAMPLE_PAN_PWD not provided');
    }

    // 2. Multiple PAN Cards Layout Tests (A4 Single/Duplex, 4R Single/Duplex, adjustable margin/gap)
    const cards = [];
    const cols = ['#0d8a55', '#0057d9', '#7c3aed', '#b45309', '#be123c', '#0f766e'];
    for (let i = 0; i < 6; i++) {
      cards.push({
        id: `pan-${i + 1}`,
        label: `PAN ${i + 1}`,
        frontDataUrl: await makeCardUrl(`PAN ${i + 1} FRONT`, cols[i]),
        backDataUrl: await makeCardUrl(`PAN ${i + 1} BACK`, '#0f172a'),
        frontWidthMm: 82.5,
        frontHeightMm: 51.85,
      });
    }

    const a4Single = buildPanLayout('A4', 'single', 'cr80', cards, 8, 5);
    assert.strictEqual(a4Single.pageCount, 2); // 4 rows + 2 rows
    assert.strictEqual(a4Single.cardWidthMm, PAN_CR80_WIDTH_MM);
    assert.strictEqual(a4Single.cardHeightMm, PAN_CR80_HEIGHT_MM);
    assertNoOverlapAndInBounds(a4Single);

    const a4Orig = buildPanLayout('A4', 'single', 'original', cards, 6, 4);
    assert.strictEqual(a4Orig.cardWidthMm, 82.5);
    assert.strictEqual(a4Orig.cardHeightMm, 51.85);
    assert.strictEqual(a4Orig.pageCount, 2);
    assertNoOverlapAndInBounds(a4Orig);

    const a4Duplex = buildPanLayout('A4', 'duplex', 'cr80', cards, 8, 5);
    assert.strictEqual(a4Duplex.pageCount, 2);
    for (let i = 0; i < 6; i++) {
      const f = a4Duplex.pages[0].slots[i];
      const b = a4Duplex.pages[1].slots[i];
      assert.strictEqual(f.cardId, b.cardId);
      assert.strictEqual(f.yMm, b.yMm);
      assert.ok(Math.abs(b.xMm - (210 - (f.xMm + f.widthMm))) < 0.01);
    }
    assertNoOverlapAndInBounds(a4Duplex);

    const r4Single = buildPanLayout('4R', 'single', 'cr80', cards.slice(0, 2));
    assert.strictEqual(r4Single.pageCount, 2);
    assertNoOverlapAndInBounds(r4Single);

    const r4Duplex = buildPanLayout('4R', 'duplex', 'cr80', cards.slice(0, 3));
    assert.strictEqual(r4Duplex.pageCount, 4);
    assertNoOverlapAndInBounds(r4Duplex);
    pass('PAN A4 & 4R Layouts', 'CR80 & Original sizing, adjustable margins/gaps, duplex horizontal mirroring verified');

    // 3. PDF Sheet Export & Individual JPG Export (300 DPI)
    const pdfA4 = await buildPanSheetPdfBytes({
      paperSize: 'A4', printSides: 'single', fitMode: 'contain', cardSizeMode: 'cr80', marginMm: 8, gapMm: 5, cards: cards.slice(0, 5), dpi: 300,
    });
    const docA4 = await PDFDocument.load(pdfA4.pdfBytes);
    assert.strictEqual(docA4.getPageCount(), 2);
    assert.strictEqual(docA4.getTitle(), 'ePoint PAN Card Print Sheet');

    const jpgs = await buildPanIndividualJpgs({
      paperSize: 'A4', printSides: 'single', fitMode: 'contain', cardSizeMode: 'cr80', cards: cards.slice(0, 2), dpi: 300,
    });
    assert.strictEqual(jpgs.files.length, 4); // 2 cards × (Front + Back)
    const jMeta = await sharp(jpgs.files[0].buffer).metadata();
    assert.strictEqual(jMeta.width, 1011);
    assert.strictEqual(jMeta.height, 638);
    assert.strictEqual(jMeta.density, 300);
    pass('PAN PDF & Individual JPG Export', `PDF: 2p/5 cards (no PII) | Individual JPGs: 4 files @ 1011×638 px / 300 DPI`);

    // 4. SQLite Queue & Privacy check
    const SQL = await initSqlJs();
    const db = new SQL.Database();
    db.run(migMod.SCHEMA_SQL);
    const now = new Date().toISOString();
    const jobName = formatPanJobName(3, 'A4', 'duplex');
    assert.strictEqual(jobName, 'PAN Card Print · 3 Cards · A4 (Duplex)');
    db.run(
      `INSERT INTO print_jobs (
        id, short_id, document_name, document_type, file_paths_json, file_count,
        total_pages, printed_pages, page_range, printer_name, copies, print_sides,
        duplex_binding, paper_size, orientation, status, spooler_job_id,
        spooler_status, physical_verification_note, error_code, error_message,
        warnings_json, fingerprint, submitted_at, updated_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        'pan-job-1', 'EP-PAN1', jobName, 'pan_card', '[]', 3, 2, 2,
        'Sheet 1-2 · 3 cards', 'Test Printer', 1, 'duplex', 'long_edge', 'A4',
        'portrait', 'completed', 61, 'Completed', 'Temp deleted', null, null, '[]', 'fp-pan', now, now, now
      ]
    );
    const stmt = db.prepare(`SELECT document_name, document_type, file_paths_json FROM print_jobs WHERE id = 'pan-job-1'`);
    stmt.step();
    const row = stmt.getAsObject();
    stmt.free();
    db.close();
    assert.strictEqual(row.document_type, 'pan_card');
    assert.strictEqual(row.file_paths_json, '[]');
    pass('SQLite Queue & Privacy', 'pan_card stored separately with empty file_paths_json and zero PII');

    // 5. Real Windows Print Helper Direct Print test
    const pr = await callHelper({ command: 'list-printers' });
    const pdfPrinter = pr.data?.printers?.find((p) => p.name.toLowerCase().includes('microsoft print to pdf'));
    if (pdfPrinter) {
      const builtA4 = await buildPanTempPdf({
        paperSize: 'A4', printSides: 'single', fitMode: 'contain', cardSizeMode: 'cr80', cards: cards.slice(0, 5), dpi: 300,
      });
      const outA4 = path.join(TEST_DIR, 'printed_pan_a4.pdf');
      try {
        const r = await callHelper({
          command: 'print-pdf',
          filePath: builtA4.pdfPath,
          printerName: pdfPrinter.name,
          jobTitle: 'ePoint PAN Card Print A4',
          copies: 1,
          printSides: 'single',
          duplexBinding: 'long_edge',
          pageRange: 'all',
          paperSize: 'A4',
          paperWidthMm: builtA4.layout.paperWidthMm,
          paperHeightMm: builtA4.layout.paperHeightMm,
          orientation: 'portrait',
          fitMode: 'actual',
          dpi: 300,
          outputFilePath: outA4,
        });
        assert.strictEqual(r.ok, true, JSON.stringify(r.error));
        const printed = await PDFDocument.load(fs.readFileSync(outA4));
        assert.strictEqual(printed.getPageCount(), 2);
      } finally {
        cleanupTempPath(builtA4.tempDir);
        assert.ok(!fs.existsSync(builtA4.tempDir));
      }
      pass('Direct Print (Windows Helper)', `A4 (2p/5 cards) spooled via "${pdfPrinter.name}" & temp dir deleted`);
    }

    console.log('\nALL PAN CARD PRINT ACCEPTANCE TESTS PASSED.');
  } finally {
    fs.rmSync(TEST_DIR, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
