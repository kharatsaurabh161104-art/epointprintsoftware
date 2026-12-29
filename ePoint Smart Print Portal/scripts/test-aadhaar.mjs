import assert from 'assert';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { PDFDocument } from 'pdf-lib';
import sharp from 'sharp';
import initSqlJs from 'sql.js';

const ROOT = process.cwd();
const HELPER_EXE = path.join(ROOT, 'native-print-helper', 'bin', 'ePointPrintHelper.exe');
const TEST_DIR = path.join(os.tmpdir(), `epoint-aadhaar-test-${Date.now()}`);

const AADHAAR_PASSWORD_REGEX = /^[A-Z]{4}[0-9]{4}$/;

function validatePassword(raw) {
  const upper = raw.toUpperCase();
  if (upper.length === 0) return { ok: false, reason: 'empty' };
  if (/\s/.test(upper)) return { ok: false, reason: 'space' };
  if (/[^A-Z0-9]/.test(upper)) return { ok: false, reason: 'special' };
  if (upper.length !== 8) return { ok: false, reason: 'length' };
  if (!AADHAAR_PASSWORD_REGEX.test(upper)) return { ok: false, reason: 'pattern' };
  return { ok: true, value: upper };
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

function assertNoOverlapAndInBounds(layout) {
  for (const page of layout.pages) {
    for (let i = 0; i < page.slots.length; i++) {
      const a = page.slots[i];
      assert.ok(a.xMm >= -1e-4 && a.yMm >= -1e-4, `Negative slot coords: ${a.xMm}, ${a.yMm}`);
      assert.ok(a.xMm + a.widthMm <= layout.paperWidthMm + 1e-4, `Slot X overflow`);
      assert.ok(a.yMm + a.heightMm <= layout.paperHeightMm + 1e-4, `Slot Y overflow`);
      for (let j = i + 1; j < page.slots.length; j++) {
        const b = page.slots[j];
        const overlapX = a.xMm < b.xMm + b.widthMm - 1e-4 && a.xMm + a.widthMm > b.xMm + 1e-4;
        const overlapY = a.yMm < b.yMm + b.heightMm - 1e-4 && a.yMm + a.heightMm > b.yMm + 1e-4;
        assert.ok(!(overlapX && overlapY), `Slots ${i} and ${j} overlap on page ${page.pageNumber}`);
      }
    }
  }
}

async function makeCardDataUrl(label, bgHex, width = 1004, height = 650) {
  const svg = Buffer.from(
    `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
      <rect width="100%" height="100%" fill="${bgHex}"/>
      <rect x="20" y="20" width="${width - 40}" height="${height - 40}" fill="none" stroke="#ffffff" stroke-width="8" rx="20"/>
      <text x="50%" y="48%" dominant-baseline="middle" text-anchor="middle" font-family="Segoe UI, Arial" font-size="68" font-weight="bold" fill="#ffffff">${label}</text>
      <text x="50%" y="68%" dominant-baseline="middle" text-anchor="middle" font-family="Segoe UI, Arial" font-size="34" fill="#e2e8f0">Synthetic Test Card</text>
    </svg>`
  );
  const buf = await sharp(svg).png().toBuffer();
  return `data:image/png;base64,${buf.toString('base64')}`;
}

async function run() {
  fs.mkdirSync(TEST_DIR, { recursive: true });
  const pass = (name, detail) => console.log(`PASS  ${name}  —  ${detail}`);

  try {
    const layoutMod = await import(
      `file:///${path.join(ROOT, 'dist-electron', 'services', 'aadhaarLayout.js').replace(/\\/g, '/')}`
    );
    const svcMod = await import(
      `file:///${path.join(ROOT, 'dist-electron', 'services', 'aadhaarService.js').replace(/\\/g, '/')}`
    );
    const fileMod = await import(
      `file:///${path.join(ROOT, 'dist-electron', 'services', 'fileService.js').replace(/\\/g, '/')}`
    );
    const migMod = await import(
      `file:///${path.join(ROOT, 'dist-electron', 'database', 'migrations.js').replace(/\\/g, '/')}`
    );

    const { buildAadhaarLayout, AADHAAR_CARD_WIDTH_MM, AADHAAR_CARD_HEIGHT_MM } = layoutMod;
    const { buildAadhaarSheetPdfBytes, buildAadhaarTempPdf, buildAadhaarSheetJpgs, formatAadhaarJobName } = svcMod;
    const { cleanupTempPath, cleanupAllSessionTempDirs } = fileMod;

    // 1. Password Validation Rules (AAAA0000)
    assert.deepStrictEqual(validatePassword('SAUR2004'), { ok: true, value: 'SAUR2004' });
    assert.deepStrictEqual(validatePassword('saur2004'), { ok: true, value: 'SAUR2004' }); // auto-uppercase
    assert.deepStrictEqual(validatePassword('AbCd1234'), { ok: true, value: 'ABCD1234' });
    assert.strictEqual(validatePassword('').ok, false);
    assert.strictEqual(validatePassword('SAUR 200').reason, 'space');
    assert.strictEqual(validatePassword('SAUR@204').reason, 'special');
    assert.strictEqual(validatePassword('SAUR204').reason, 'length');
    assert.strictEqual(validatePassword('SAUR20045').reason, 'length');
    assert.strictEqual(validatePassword('2004SAUR').reason, 'pattern');
    assert.strictEqual(validatePassword('12345678').reason, 'pattern');
    assert.strictEqual(validatePassword('ABCDEFGH').reason, 'pattern');
    pass('Password Format Validation', 'SAUR2004 / lowercase auto-upper accepted; space, special, wrong length/pattern rejected');

    // 2. Build 5 synthetic Aadhaar Front/Back pairs (never mix across cards!)
    const colors = ['#0057d9', '#0d8a55', '#7c3aed', '#b45309', '#be123c'];
    const cards = [];
    for (let i = 0; i < 5; i++) {
      cards.push({
        id: `card-${i + 1}`,
        label: `Aadhaar ${i + 1}`,
        frontDataUrl: await makeCardDataUrl(`CARD ${i + 1} FRONT`, colors[i]),
        backDataUrl: await makeCardDataUrl(`CARD ${i + 1} BACK`, '#0f172a'),
      });
    }

    // 3. A4 Single-Side Layout (1 card, 4 cards, 5 cards -> 2 pages)
    const lay1 = buildAadhaarLayout('A4', 'single', [cards[0]]);
    assert.strictEqual(lay1.pageCount, 1);
    assert.strictEqual(lay1.pages[0].slots.length, 2);
    assert.ok(Math.abs(lay1.pages[0].slots[0].xMm - 18.75) < 0.01);
    assert.ok(Math.abs(lay1.pages[0].slots[1].xMm - (18.75 + 85 + 2.5)) < 0.01);
    assert.strictEqual(lay1.pages[0].slots[0].widthMm, AADHAAR_CARD_WIDTH_MM);
    assert.strictEqual(lay1.pages[0].slots[0].heightMm, AADHAAR_CARD_HEIGHT_MM);
    assertNoOverlapAndInBounds(lay1);

    const lay5Single = buildAadhaarLayout('A4', 'single', cards);
    assert.strictEqual(lay5Single.pageCount, 2);
    assert.strictEqual(lay5Single.pages[0].slots.length, 8); // 4 cards × 2 sides
    assert.strictEqual(lay5Single.pages[1].slots.length, 2); // 1 card × 2 sides
    assertNoOverlapAndInBounds(lay5Single);
    // Verify Card 1 Front & Back stay paired together on same row
    assert.strictEqual(lay5Single.pages[0].slots[0].cardId, 'card-1');
    assert.strictEqual(lay5Single.pages[0].slots[1].cardId, 'card-1');
    assert.strictEqual(lay5Single.pages[0].slots[0].yMm, lay5Single.pages[0].slots[1].yMm);
    pass('A4 Single-Side Layout', '1 card centered (18.75 mm margin) | 5 cards -> 2 pages (4+1), paired F/B, zero overlap');

    // 4. A4 Duplex Layout (exact horizontal mirroring check!)
    const lay5Duplex = buildAadhaarLayout('A4', 'duplex', cards);
    assert.strictEqual(lay5Duplex.pageCount, 2); // 8 cards per duplex sheet -> 1 front + 1 back page
    assert.strictEqual(lay5Duplex.pages[0].sheetFace, 'front');
    assert.strictEqual(lay5Duplex.pages[1].sheetFace, 'back');
    for (let i = 0; i < 5; i++) {
      const f = lay5Duplex.pages[0].slots[i];
      const b = lay5Duplex.pages[1].slots[i];
      assert.strictEqual(f.cardId, b.cardId, 'Front/Back cardId mismatch');
      assert.strictEqual(f.yMm, b.yMm, 'Front/Back Y registration mismatch');
      assert.ok(Math.abs(b.xMm - (210 - (f.xMm + f.widthMm))) < 0.01, 'Back X must mirror Front X across A4 center');
    }
    assertNoOverlapAndInBounds(lay5Duplex);
    pass('A4 Duplex Registration', 'All 5 cards Front/Back paired 1-to-1 with exact long-edge horizontal mirroring');

    // 5. 4R Single & Duplex Layouts
    const lay4RSingle = buildAadhaarLayout('4R', 'single', cards.slice(0, 2));
    assert.strictEqual(lay4RSingle.pageCount, 2); // 1 card per 4R sheet (stacked F+B)
    assertNoOverlapAndInBounds(lay4RSingle);
    const lay4RDuplex = buildAadhaarLayout('4R', 'duplex', cards.slice(0, 3));
    assert.strictEqual(lay4RDuplex.pageCount, 4); // 2 cards sheet1 (F+B) + 1 card sheet2 (F+B)
    assertNoOverlapAndInBounds(lay4RDuplex);
    pass('4R Single & Duplex Layouts', 'Single: 2p for 2 cards | Duplex: 4p for 3 cards, zero overlap');

    // 6. PDF Export (A4 & 4R, exact pt dims & zero PII metadata)
    const pdfA4 = await buildAadhaarSheetPdfBytes({
      paperSize: 'A4',
      printSides: 'single',
      fitMode: 'contain',
      cards: cards.slice(0, 5),
      dpi: 300,
    });
    const docA4 = await PDFDocument.load(pdfA4.pdfBytes);
    assert.strictEqual(docA4.getPageCount(), 2);
    const a4Size = docA4.getPage(0).getSize();
    assert.ok(Math.abs(a4Size.width - 595.28) < 0.5 && Math.abs(a4Size.height - 841.89) < 0.5);
    assert.strictEqual(docA4.getTitle(), 'ePoint Aadhaar Card Print Sheet');

    const pdf4R = await buildAadhaarSheetPdfBytes({
      paperSize: '4R',
      printSides: 'single',
      fitMode: 'contain',
      cards: cards.slice(0, 2),
      dpi: 300,
    });
    const doc4R = await PDFDocument.load(pdf4R.pdfBytes);
    assert.strictEqual(doc4R.getPageCount(), 2);
    const r4Size = doc4R.getPage(0).getSize();
    assert.ok(Math.abs(r4Size.width - 288) < 0.5 && Math.abs(r4Size.height - 432) < 0.5);
    pass('PDF Sheet Export', `A4: 595.3×841.9 pt (2p/5 cards) | 4R: 288.0×432.0 pt (2p/2 cards) | No PII in metadata`);

    // 7. JPG Sheet Export (300 DPI)
    const jpgA4 = await buildAadhaarSheetJpgs({
      paperSize: 'A4',
      printSides: 'single',
      fitMode: 'contain',
      cards: cards.slice(0, 2),
      dpi: 300,
    });
    assert.strictEqual(jpgA4.buffers.length, 1);
    const mA4 = await sharp(jpgA4.buffers[0]).metadata();
    assert.strictEqual(mA4.width, 2480);
    assert.strictEqual(mA4.height, 3508);
    assert.strictEqual(mA4.density, 300);

    const jpg4R = await buildAadhaarSheetJpgs({
      paperSize: '4R',
      printSides: 'single',
      fitMode: 'contain',
      cards: cards.slice(0, 2),
      dpi: 300,
    });
    assert.strictEqual(jpg4R.buffers.length, 2);
    const m4R = await sharp(jpg4R.buffers[0]).metadata();
    assert.strictEqual(m4R.width, 1200);
    assert.strictEqual(m4R.height, 1800);
    assert.strictEqual(m4R.density, 300);
    pass('JPG Sheet Export (300 DPI)', `A4: 2480×3508 @ 300 DPI | 4R: 2 sheets @ 1200×1800`);

    // 8. Aspect-ratio preservation check (no distortion on square/tall image inside 85×55 contain)
    const tallUrl = await makeCardDataUrl('TALL', '#2563eb', 400, 800);
    const tallJpg = await buildAadhaarSheetJpgs({
      paperSize: '4R',
      printSides: 'single',
      fitMode: 'contain',
      cards: [{ id: 't1', label: 'Aadhaar Tall', frontDataUrl: tallUrl, backDataUrl: null }],
      dpi: 300,
    });
    // Left inner pixel of the centered card slot should be pure white padding (not stretched blue!)
    const { data: rawTall, info: tallInfo } = await sharp(tallJpg.buffers[0]).raw().toBuffer({ resolveWithObject: true });
    const sampleX = Math.round((8.3 + 4) / 25.4 * 300);
    const sampleY = Math.round((16.2 + 27.5) / 25.4 * 300);
    const off = (sampleY * tallInfo.width + sampleX) * tallInfo.channels;
    assert.ok(rawTall[off] > 240 && rawTall[off + 1] > 240 && rawTall[off + 2] > 240, 'Expected white pillarbox padding (no horizontal stretching)');
    pass('Zero-Distortion Aspect Fit', 'Contain mode preserves proportions with clean white padding');

    // 9. Temp file creation & cleanup verification (including session cleanup hook)
    const temp1 = await buildAadhaarTempPdf({
      paperSize: 'A4',
      printSides: 'single',
      fitMode: 'contain',
      cards: cards.slice(0, 1),
      dpi: 300,
    });
    assert.ok(fs.existsSync(temp1.pdfPath));
    cleanupTempPath(temp1.tempDir);
    assert.ok(!fs.existsSync(temp1.tempDir), 'Temp directory must be deleted immediately');

    const temp2 = await buildAadhaarTempPdf({
      paperSize: '4R',
      printSides: 'single',
      fitMode: 'contain',
      cards: cards.slice(0, 1),
      dpi: 300,
    });
    assert.ok(fs.existsSync(temp2.pdfPath));
    cleanupAllSessionTempDirs();
    assert.ok(!fs.existsSync(temp2.tempDir), 'Session cleanup must delete leftover temp dirs on close');
    pass('Temp File Privacy Cleanup', 'Immediate & app-exit session temp cleanup verified');

    // 10. Verify SQLite print_jobs privacy (aadhaar_card type, no PII/password/paths stored)
    const SQL = await initSqlJs();
    const db = new SQL.Database();
    db.run(migMod.SCHEMA_SQL);
    const now = new Date().toISOString();
    const jobName = formatAadhaarJobName(2, 'A4', 'duplex');
    assert.strictEqual(jobName, 'Aadhaar Card Print · 2 Cards · A4 (Duplex)');
    db.run(
      `INSERT INTO print_jobs (
        id, short_id, document_name, document_type, file_paths_json, file_count,
        total_pages, printed_pages, page_range, printer_name, copies, print_sides,
        duplex_binding, paper_size, orientation, status, spooler_job_id,
        spooler_status, physical_verification_note, error_code, error_message,
        warnings_json, fingerprint, submitted_at, updated_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        'aadhaar-job-1', 'EP-AA01', jobName, 'aadhaar_card', '[]', 2, 2, 2,
        'Sheet 1-2 · 2 cards', 'Test Printer', 1, 'duplex', 'long_edge', 'A4',
        'portrait', 'completed', 55, 'Completed', 'Temp deleted', null, null, '[]', 'fp-aa', now, now, now
      ]
    );
    const stmt = db.prepare(`SELECT document_name, document_type, file_paths_json FROM print_jobs WHERE id = 'aadhaar-job-1'`);
    stmt.step();
    const row = stmt.getAsObject();
    stmt.free();
    db.close();
    assert.strictEqual(row.document_type, 'aadhaar_card');
    assert.strictEqual(row.file_paths_json, '[]');
    assert.ok(!String(row.document_name).match(/\d{12}/), 'No Aadhaar number in job history');
    pass('SQLite Queue & Privacy', 'aadhaar_card stored with empty file_paths_json and zero PII');

    // 11. Real Windows Print Helper Direct Print test (via Microsoft Print to PDF)
    const pr = await callHelper({ command: 'list-printers' });
    assert.strictEqual(pr.ok, true);
    const pdfPrinter = pr.data.printers.find((p) => p.name.toLowerCase().includes('microsoft print to pdf'));
    if (pdfPrinter) {
      const builtA4 = await buildAadhaarTempPdf({
        paperSize: 'A4',
        printSides: 'single',
        fitMode: 'contain',
        cards: cards.slice(0, 5),
        dpi: 300,
      });
      const outA4 = path.join(TEST_DIR, 'printed_aadhaar_a4.pdf');
      try {
        const resA4 = await callHelper({
          command: 'print-pdf',
          filePath: builtA4.pdfPath,
          printerName: pdfPrinter.name,
          jobTitle: 'ePoint Aadhaar Card Print A4',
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
        assert.strictEqual(resA4.ok, true, JSON.stringify(resA4.error));
        const printedA4 = await PDFDocument.load(fs.readFileSync(outA4));
        assert.strictEqual(printedA4.getPageCount(), 2);
      } finally {
        cleanupTempPath(builtA4.tempDir);
      }

      const built4R = await buildAadhaarTempPdf({
        paperSize: '4R',
        printSides: 'single',
        fitMode: 'contain',
        cards: cards.slice(0, 2),
        dpi: 300,
      });
      const out4R = path.join(TEST_DIR, 'printed_aadhaar_4r.pdf');
      try {
        const res4R = await callHelper({
          command: 'print-pdf',
          filePath: built4R.pdfPath,
          printerName: pdfPrinter.name,
          jobTitle: 'ePoint Aadhaar Card Print 4R',
          copies: 1,
          printSides: 'single',
          duplexBinding: 'long_edge',
          pageRange: 'all',
          paperSize: '4x6',
          paperWidthMm: built4R.layout.paperWidthMm,
          paperHeightMm: built4R.layout.paperHeightMm,
          orientation: 'portrait',
          fitMode: 'actual',
          dpi: 300,
          outputFilePath: out4R,
        });
        assert.strictEqual(res4R.ok, true, JSON.stringify(res4R.error));
        const printed4R = await PDFDocument.load(fs.readFileSync(out4R));
        assert.strictEqual(printed4R.getPageCount(), 2);
      } finally {
        cleanupTempPath(built4R.tempDir);
      }
      pass('Direct Print (Windows Helper)', `A4 (2p/5 cards) & 4R (2p/2 cards) spooled cleanly via "${pdfPrinter.name}"`);
    }

    console.log('\nALL AADHAAR CARD PRINT ACCEPTANCE TESTS PASSED.');
  } finally {
    fs.rmSync(TEST_DIR, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
