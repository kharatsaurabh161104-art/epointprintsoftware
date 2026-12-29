import assert from 'assert';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import sharp from 'sharp';
import initSqlJs from 'sql.js';

const ROOT = process.cwd();
const HELPER_EXE = path.join(ROOT, 'native-print-helper', 'bin', 'ePointPrintHelper.exe');
const TEST_DIR = path.join(os.tmpdir(), `epoint-acceptance-${Date.now()}`);

function sha256(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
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
      } catch (e) {
        reject(new Error(`Invalid helper JSON: ${text} ${Buffer.concat(err).toString('utf8')}`));
      }
    });
    child.stdin.write(JSON.stringify(payload), 'utf8');
    child.stdin.end();
  });
}

async function createSamplePdf(filePath, title, pages, accent) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  for (let i = 1; i <= pages; i++) {
    const p = doc.addPage([595.28, 841.89]); // A4
    p.drawRectangle({ x: 36, y: 740, width: 523.28, height: 66, color: rgb(accent[0], accent[1], accent[2]) });
    p.drawText(`${title}  -  Page ${i} of ${pages}`, {
      x: 56,
      y: 765,
      size: 20,
      font,
      color: rgb(1, 1, 1),
    });
    p.drawText(`ePoint Smart Print Portal Acceptance Test Document`, {
      x: 56,
      y: 680,
      size: 13,
      font,
      color: rgb(0.1, 0.15, 0.25),
    });
    p.drawText(`Doc: ${title} | Page #${i} | Never Merge Test`, {
      x: 56,
      y: 650,
      size: 12,
      font,
      color: rgb(0.3, 0.35, 0.45),
    });
  }
  fs.writeFileSync(filePath, await doc.save());
}

async function createSampleImage(filePath, label, width, height, colorHex, format) {
  const svg = Buffer.from(
    `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
      <rect width="100%" height="100%" fill="${colorHex}"/>
      <rect x="24" y="24" width="${width - 48}" height="${height - 48}" fill="none" stroke="#ffffff" stroke-width="10" rx="18"/>
      <text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle"
            font-family="Segoe UI, Arial, sans-serif" font-size="${Math.round(Math.min(width, height) * 0.18)}"
            font-weight="bold" fill="#ffffff">${label}</text>
      <text x="50%" y="68%" dominant-baseline="middle" text-anchor="middle"
            font-family="Segoe UI, Arial, sans-serif" font-size="${Math.round(Math.min(width, height) * 0.06)}"
            fill="#eef2ff">${width}x${height} ${format.toUpperCase()}</text>
    </svg>`
  );
  const s = sharp(svg);
  if (format === 'png') {
    await s.png().toFile(filePath);
  } else {
    await s.jpeg({ quality: 92 }).toFile(filePath);
  }
}

async function run() {
  fs.mkdirSync(TEST_DIR, { recursive: true });
  const results = [];
  const pass = (name, detail) => {
    results.push({ name, ok: true, detail });
    console.log(`PASS  ${name}  —  ${detail}`);
  };

  try {
    // --- Build 5 PDFs (TEST 1) ---
    const pdfSpecs = [
      { name: 'Aadhaar.pdf', pages: 2, color: [0.0, 0.34, 0.85] },
      { name: 'Marksheet.pdf', pages: 3, color: [0.05, 0.54, 0.33] },
      { name: 'Certificate.pdf', pages: 4, color: [0.55, 0.25, 0.72] },
      { name: 'Invoice.pdf', pages: 1, color: [0.85, 0.45, 0.05] },
      { name: 'Receipt.pdf', pages: 5, color: [0.1, 0.2, 0.4] },
    ];
    const pdfPaths = [];
    for (const s of pdfSpecs) {
      const fp = path.join(TEST_DIR, s.name);
      await createSamplePdf(fp, s.name, s.pages, s.color);
      pdfPaths.push(fp);
    }

    // Dynamic require of compiled Electron services
    const { inspectPdfs, parsePageRange } = await import(`file:///${path.join(ROOT, 'dist-electron', 'services', 'pdfService.js').replace(/\\/g, '/')}`);
    const { inspectImages, buildImageSequencePdf } = await import(`file:///${path.join(ROOT, 'dist-electron', 'services', 'imageService.js').replace(/\\/g, '/')}`);
    const { SCHEMA_SQL } = await import(`file:///${path.join(ROOT, 'dist-electron', 'database', 'migrations.js').replace(/\\/g, '/')}`);

    // TEST 1: Inspect 5 PDFs simultaneously
    const inspectedPdfs = await inspectPdfs(pdfPaths);
    assert.strictEqual(inspectedPdfs.length, 5);
    inspectedPdfs.forEach((p, idx) => {
      assert.strictEqual(p.error, undefined, `PDF error: ${p.error}`);
      assert.strictEqual(p.pageCount, pdfSpecs[idx].pages);
      assert.strictEqual(p.fileName, pdfSpecs[idx].name);
    });
    pass('TEST 1 (5 PDFs inspected)', inspectedPdfs.map((p) => `${p.fileName}:${p.pageCount}p`).join(', '));

    // Page range checks
    assert.deepStrictEqual(parsePageRange('1, 3', 3).pages, [1, 3]);
    assert.deepStrictEqual(parsePageRange('2-4', 5).pages, [2, 3, 4]);
    assert.strictEqual(parsePageRange('0-2', 5).ok, false);
    assert.strictEqual(parsePageRange('3-1', 5).ok, false);
    assert.strictEqual(parsePageRange('1-99', 5).ok, false);
    pass('Page Range Validator', 'Valid & invalid ranges verified');

    // TEST 10: Real printer enumeration
    const printerResp = await callHelper({ command: 'list-printers' });
    assert.strictEqual(printerResp.ok, true);
    const printers = printerResp.data.printers;
    assert.ok(printers.length >= 1, 'Expected at least 1 installed Windows printer');
    const summary = printers.map((p) => `${p.name} [${p.connectionType}|${p.statusText}|duplex=${p.supportsDuplex}]`).join(' ; ');
    pass('TEST 10 (Real Windows Printers)', `${printers.length} detected: ${summary.slice(0, 260)}`);

    // TEST 11: Offline printer, unsupported duplex, and non-existent printer handling
    const offlinePrinter = printers.find((p) => p.isOffline && !p.isVirtual);
    if (offlinePrinter) {
      const offRes = await callHelper({
        command: 'print-pdf',
        filePath: pdfPaths[0],
        printerName: offlinePrinter.name,
        copies: 1,
        printSides: 'single',
        allowOfflineQueue: false,
      });
      assert.strictEqual(offRes.ok, false, 'Expected offline printer to fail explicitly');
      assert.strictEqual(offRes.error.code, 'PRINTER_OFFLINE');
      pass('TEST 11a (Offline Printer Rejection)', `${offlinePrinter.name} -> ${offRes.error.code}`);
    }

    const simplexPrinter = printers.find((p) => !p.supportsDuplex && !p.isOffline && !p.isInError && !p.isVirtual);
    if (simplexPrinter) {
      const dupRes = await callHelper({
        command: 'print-pdf',
        filePath: pdfPaths[0],
        printerName: simplexPrinter.name,
        copies: 1,
        printSides: 'duplex',
        duplexBinding: 'long_edge',
        allowFallbackToSimplex: false,
      });
      assert.strictEqual(dupRes.ok, false, 'Expected simplex printer to reject duplex');
      assert.strictEqual(dupRes.error.code, 'DUPLEX_UNSUPPORTED');
      pass('TEST 11b (Duplex Capability Guard)', `${simplexPrinter.name} -> ${dupRes.error.code}`);
    }

    const missingRes = await callHelper({
      command: 'print-pdf',
      filePath: pdfPaths[0],
      printerName: 'NON_EXISTENT_PRINTER_999',
      copies: 1,
      printSides: 'single',
    });
    assert.strictEqual(missingRes.ok, false);
    assert.strictEqual(missingRes.error.code, 'PRINTER_NOT_FOUND');
    pass('TEST 11c (Missing Printer Guard)', `-> ${missingRes.error.code}`);

    // TEST 2, 3, 4: Independent PDF printing through REAL Windows Print Spooler (Microsoft Print to PDF, PrintToFile!)
    const pdfPrinter = printers.find((p) => p.name.toLowerCase().includes('microsoft print to pdf'));
    if (pdfPrinter) {
      const jobs = [
        { file: pdfPaths[0], out: path.join(TEST_DIR, 'out_1_aadhaar.pdf'), copies: 2, sides: 'duplex', binding: 'long_edge', range: 'all', expectedPages: 2 },
        { file: pdfPaths[1], out: path.join(TEST_DIR, 'out_2_marksheet.pdf'), copies: 3, sides: 'single', binding: 'long_edge', range: '1,3', expectedPages: 2 },
        { file: pdfPaths[2], out: path.join(TEST_DIR, 'out_3_certificate.pdf'), copies: 1, sides: 'duplex', binding: 'short_edge', range: 'all', expectedPages: 4 },
      ];
      for (const j of jobs) {
        const res = await callHelper({
          command: 'print-pdf',
          filePath: j.file,
          printerName: pdfPrinter.name,
          jobTitle: `ePoint Test - ${path.basename(j.file)}`,
          copies: j.copies,
          printSides: j.sides,
          duplexBinding: j.binding,
          pageRange: j.range,
          dpi: 150,
          allowFallbackToSimplex: true,
          outputFilePath: j.out,
        });
        assert.strictEqual(res.ok, true, `Print failed for ${path.basename(j.file)}: ${JSON.stringify(res)}`);
        assert.strictEqual(res.data.printedPageCount, j.expectedPages);
        assert.strictEqual(res.data.copies, j.copies);
        const expectedFiles = j.copies > 1
          ? Array.from({ length: j.copies }, (_, idx) =>
              path.join(path.dirname(j.out), `${path.basename(j.out, '.pdf')}_p${idx + 1}.pdf`))
          : [j.out];
        console.log(`  helper result (${path.basename(j.file)}): passes=${expectedFiles.length} warnings=${res.data.warnings.length}`);
        for (const ef of expectedFiles) {
          let ready = false;
          for (let w = 0; w < 40; w++) {
            if (fs.existsSync(ef) && fs.statSync(ef).size > 500) {
              ready = true;
              break;
            }
            await new Promise((r) => setTimeout(r, 200));
          }
          assert.ok(ready, `Output PDF missing/empty: ${ef}`);
          const outDoc = await PDFDocument.load(fs.readFileSync(ef));
          assert.strictEqual(outDoc.getPageCount(), j.expectedPages, `Output page count mismatch for ${ef}`);
        }
      }
      pass('TEST 2/3/4 (Independent Native PDF Jobs)', '3 separate output PDFs printed via Windows spooler with exact independent page counts (2, 2, 4), zero merging!');
    }

    // TEST 5, 6, 7, 8, 9: 10 Images (JPG + PNG, mixed orientation), reorder, single & duplex PDF build, hash integrity check!
    const imgPalette = ['#0057d9', '#0d8a55', '#7c3aed', '#d97706', '#dc2626', '#0891b2', '#4f46e5', '#be185d', '#334155', '#15803d'];
    const imgPaths = [];
    const origHashes = new Map();
    for (let i = 1; i <= 10; i++) {
      const ext = i >= 9 ? 'png' : 'jpg';
      const w = i % 3 === 0 ? 1200 : 900;
      const h = i % 3 === 0 ? 800 : 1200;
      const fp = path.join(TEST_DIR, `Photo_${String(i).padStart(2, '0')}.${ext}`);
      await createSampleImage(fp, `PHOTO ${String(i).padStart(2, '0')}`, w, h, imgPalette[i - 1], ext);
      imgPaths.push(fp);
      origHashes.set(fp, sha256(fp));
    }

    const inspectedImgs = await inspectImages(imgPaths);
    assert.strictEqual(inspectedImgs.length, 10);
    inspectedImgs.forEach((im) => {
      assert.strictEqual(im.error, undefined);
      assert.ok(im.width > 0 && im.height > 0);
      const expectedPrefix = im.hasAlpha ? 'data:image/png;base64,' : 'data:image/jpeg;base64,';
      assert.ok(im.thumbnailDataUrl.startsWith(expectedPrefix), `Expected ${expectedPrefix} for ${im.fileName}`);
    });
    pass('TEST 5 (10 Images Inspected)', `All 10 JPG/PNG files inspected via Sharp with thumbnails`);

    // Reorder sequence
    const reordered = [imgPaths[9], imgPaths[2], imgPaths[0], imgPaths[6], imgPaths[1], imgPaths[8], imgPaths[3], imgPaths[7], imgPaths[4], imgPaths[5]];
    const builtSingle = await buildImageSequencePdf({
      imagePaths: reordered,
      paperSize: 'A4',
      orientation: 'auto',
      printSides: 'single',
      fitMode: 'contain',
    });
    const singleDoc = await PDFDocument.load(fs.readFileSync(builtSingle.pdfPath));
    assert.strictEqual(singleDoc.getPageCount(), 10);

    const builtDuplex = await buildImageSequencePdf({
      imagePaths: reordered,
      paperSize: '4×6 in',
      orientation: 'auto',
      printSides: 'duplex',
      fitMode: 'contain',
    });
    const duplexDoc = await PDFDocument.load(fs.readFileSync(builtDuplex.pdfPath));
    assert.strictEqual(duplexDoc.getPageCount(), 10);
    // Verify all duplex sheets share consistent orientation
    const firstPageSize = duplexDoc.getPage(0).getSize();
    for (let p = 1; p < duplexDoc.getPageCount(); p++) {
      const sz = duplexDoc.getPage(p).getSize();
      assert.strictEqual(Math.round(sz.width), Math.round(firstPageSize.width));
      assert.strictEqual(Math.round(sz.height), Math.round(firstPageSize.height));
    }

    // Print reordered image sequence through real Windows Print Spooler!
    if (pdfPrinter) {
      const imgOut = path.join(TEST_DIR, 'out_images_sequence.pdf');
      const imgPrintRes = await callHelper({
        command: 'print-pdf',
        filePath: builtSingle.pdfPath,
        printerName: pdfPrinter.name,
        jobTitle: 'ePoint Test - 10 Images Sequence',
        copies: 1,
        printSides: 'single',
        dpi: 120,
        outputFilePath: imgOut,
      });
      assert.strictEqual(imgPrintRes.ok, true);
      const printedImgDoc = await PDFDocument.load(fs.readFileSync(imgOut));
      assert.strictEqual(printedImgDoc.getPageCount(), 10);
    }

    // Verify original image files were NEVER altered
    for (const [fp, oldHash] of origHashes.entries()) {
      assert.strictEqual(sha256(fp), oldHash, `Original image was modified: ${fp}`);
    }
    fs.rmSync(builtSingle.tempDir, { recursive: true, force: true });
    fs.rmSync(builtDuplex.tempDir, { recursive: true, force: true });
    pass('TEST 6/7/8/9 (Image Sequence Single + Duplex)', '10 reordered images built into 10-page Single (A4) & consistent-orientation Duplex (4×6 in) PDFs, printed via spooler, originals byte-identical');

    // SQLite persistence check
    const wasmBuf = fs.readFileSync(path.join(ROOT, 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm'));
    const SQL = await initSqlJs({ wasmBinary: wasmBuf.buffer.slice(wasmBuf.byteOffset, wasmBuf.byteOffset + wasmBuf.byteLength) });
    const db = new SQL.Database();
    db.run(SCHEMA_SQL);
    const now = new Date().toISOString();
    db.run(
      `INSERT INTO print_jobs (id, short_id, document_name, document_type, file_paths_json, file_count, total_pages, printed_pages, page_range, printer_name, copies, print_sides, duplex_binding, paper_size, orientation, status, spooler_job_id, spooler_status, physical_verification_note, warnings_json, fingerprint, submitted_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ['id-1', 'EP-TEST01', 'Aadhaar.pdf', 'pdf', '[]', 1, 2, 2, 'all', 'Kyocera TASKalfa 3212i', 2, 'duplex', 'long_edge', 'Default', 'auto', 'completed', 12, 'Completed', 'Verified test', '[]', 'fp-1', now, now]
    );
    const exported = db.export();
    db.close();
    const db2 = new SQL.Database(exported);
    const stmt = db2.prepare('SELECT document_name, copies, print_sides, duplex_binding FROM print_jobs WHERE short_id = ?');
    stmt.bind(['EP-TEST01']);
    assert.strictEqual(stmt.step(), true);
    const row = stmt.getAsObject();
    assert.strictEqual(row.document_name, 'Aadhaar.pdf');
    assert.strictEqual(row.copies, 2);
    assert.strictEqual(row.duplex_binding, 'long_edge');
    stmt.free();
    db2.close();
    pass('SQLite Persistence (sql.js)', 'Schema, insert, export/reload, and typed read verified');

    console.log(`\nALL ${results.length} AUTOMATED ACCEPTANCE TESTS PASSED!`);
  } finally {
    try {
      fs.rmSync(TEST_DIR, { recursive: true, force: true });
    } catch {
      // ignore cleanup
    }
  }
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
