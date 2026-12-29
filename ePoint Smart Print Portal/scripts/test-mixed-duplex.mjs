/**
 * Comprehensive verification suite for Mixed Single-Sided & Double-Sided Printing
 * Covers all 10 scenarios: imposition sheet boundaries, blank backing insertion,
 * vector content preservation, odd/even pages, copies, long/short-edge flip,
 * manual duplex Pass 1 / Pass 2 (reverse & normal order + 180° short-edge rotation),
 * mixed batch independence, and helper spooling via Microsoft Print to PDF.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);
const helperPath = path.join(root, 'native-print-helper', 'bin', 'ePointPrintHelper.exe');

// Stub minimal electron app.getPath for fileService temp dir helpers
import Module from 'node:module';
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'epoint-mixed-test-'));
const origLoad = Module._load;
Module._load = function (request) {
  if (request === 'electron') {
    return { app: { getPath: () => tmpRoot } };
  }
  return origLoad.apply(this, arguments);
};

const mixed = require(path.join(root, 'dist-electron', 'services', 'mixedDuplexLayout.js'));
const { validatePdfJobRequest } = require(path.join(root, 'dist-electron', 'ipc', 'validators.js'));
const { cleanupTempPath } = require(path.join(root, 'dist-electron', 'services', 'fileService.js'));

// Create a synthetic PDF whose each page encodes a distinct vector width tag (595 + pageNum)
// so we can mathematically verify EXACT page ordering & blank page placement without OCR!
async function makeTaggedPdf(filePath, pageCount) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  for (let p = 1; p <= pageCount; p++) {
    const page = doc.addPage([595, 842 - p]); // unique height identifies original page number!
    page.drawText(`PAGE_${p}`, { x: 80, y: 400, size: 32, font, color: rgb(0.05, 0.2, 0.6) });
  }
  fs.writeFileSync(filePath, await doc.save());
}

async function readPageTags(pdfPath) {
  const doc = await PDFDocument.load(fs.readFileSync(pdfPath));
  const tags = [];
  for (let i = 0; i < doc.getPageCount(); i++) {
    const pg = doc.getPage(i);
    const { height } = pg.getSize();
    const origPage = Math.round(842 - height);
    // Check if the page has a /Contents stream (blank pages created by addPage have none!)
    const contents = pg.node.Contents();
    tags.push({
      tag: contents ? `P${origPage}` : 'BLANK',
      rotation: pg.getRotation().angle,
      height: Math.round(height),
    });
  }
  return tags;
}

function callHelper(payload) {
  return new Promise((resolve, reject) => {
    const child = execFile(helperPath, [], { timeout: 60000 }, (err, stdout, stderr) => {
      if (err && !stdout) return reject(new Error(stderr || err.message));
      try {
        resolve(JSON.parse(stdout.trim()));
      } catch (e) {
        reject(new Error(`Invalid helper JSON: ${stdout}\n${stderr}`));
      }
    });
    child.stdin.write(JSON.stringify(payload));
    child.stdin.end();
  });
}

async function run() {
  let passed = 0;
  const pass = (name, detail = '') => {
    passed++;
    console.log(`PASS  ${name}${detail ? '  —  ' + detail : ''}`);
  };

  try {
    const pdf10 = path.join(tmpRoot, 'doc10.pdf');
    const pdf5 = path.join(tmpRoot, 'doc5.pdf');
    const pdf4 = path.join(tmpRoot, 'doc4.pdf');
    await makeTaggedPdf(pdf10, 10);
    await makeTaggedPdf(pdf5, 5);
    await makeTaggedPdf(pdf4, 4);

    // 1. All pages single-sided
    const allSingle = mixed.buildMixedSheetPlan([1, 2, 3, 4], 'single');
    assert.equal(allSingle.totalDocumentPages, 4);
    assert.equal(allSingle.singleSidedPages, 4);
    assert.equal(allSingle.doubleSidedPages, 0);
    assert.equal(allSingle.blankBackingSides, 4);
    assert.equal(allSingle.physicalSheetsPerCopy, 4);
    assert.equal(allSingle.isMixed, false);
    assert.equal(allSingle.hasAnyBackPage, false);
    pass('1. All pages single-sided', '4p → 4 sheets, zero back pages');

    // 2. All pages double-sided (even & odd)
    const allDuplexEven = mixed.buildMixedSheetPlan([1, 2, 3, 4], 'duplex');
    assert.equal(allDuplexEven.physicalSheetsPerCopy, 2);
    assert.equal(allDuplexEven.blankBackingSides, 0);
    assert.deepEqual(
      allDuplexEven.sheets.map((s) => [s.frontPage, s.backPage]),
      [[1, 2], [3, 4]]
    );
    const allDuplexOdd = mixed.buildMixedSheetPlan([1, 2, 3, 4, 5], 'duplex');
    assert.equal(allDuplexOdd.physicalSheetsPerCopy, 3);
    assert.equal(allDuplexOdd.blankBackingSides, 1);
    assert.deepEqual(
      allDuplexOdd.sheets.map((s) => [s.frontPage, s.backPage]),
      [[1, 2], [3, 4], [5, null]]
    );
    pass('2. All pages double-sided (even & odd)', '4p → 2sh | 5p → 3sh w/ 1 blank back');

    // 3. Single-sided first, duplex middle, single-sided last (1-2 S, 3-6 D, 7 S)
    const s3Map = { 1: 'single', 2: 'single', 3: 'duplex', 4: 'duplex', 5: 'duplex', 6: 'duplex', 7: 'single' };
    const p3 = mixed.buildMixedSheetPlan([1, 2, 3, 4, 5, 6, 7], 'single', s3Map);
    assert.equal(p3.isMixed, true);
    assert.equal(p3.singleSidedPages, 3);
    assert.equal(p3.doubleSidedPages, 4);
    assert.equal(p3.blankBackingSides, 3);
    assert.equal(p3.physicalSheetsPerCopy, 5);
    assert.deepEqual(
      p3.sheets.map((s) => [s.frontPage, s.backPage, s.mode]),
      [
        [1, null, 'single'],
        [2, null, 'single'],
        [3, 4, 'duplex'],
        [5, 6, 'duplex'],
        [7, null, 'single'],
      ]
    );
    pass('3. Single first, duplex middle, single last', '1-2 S, 3-6 D, 7 S → exact 5 sheets');

    // 4. Multiple alternating simplex & duplex ranges (prompt's exact 10-page example!)
    const s4Map = { 1: 'single', 2: 'single', 3: 'duplex', 4: 'duplex', 5: 'duplex', 6: 'duplex', 7: 'single', 8: 'duplex', 9: 'duplex', 10: 'duplex' };
    const p4 = mixed.buildMixedSheetPlan([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 'single', s4Map);
    assert.equal(p4.totalDocumentPages, 10);
    assert.equal(p4.singleSidedPages, 3);
    assert.equal(p4.doubleSidedPages, 7);
    assert.equal(p4.blankBackingSides, 4);
    assert.equal(p4.physicalSheetsPerCopy, 7);
    assert.deepEqual(
      p4.sheets.map((s) => [s.frontPage, s.backPage]),
      [[1, null], [2, null], [3, 4], [5, 6], [7, null], [8, 9], [10, null]]
    );
    const autoImp = await mixed.buildAutoDuplexImposedPdf(pdf10, p4);
    const tagsAuto = await readPageTags(autoImp.pdfPath);
    assert.deepEqual(
      tagsAuto.map((t) => t.tag),
      ['P1', 'BLANK', 'P2', 'BLANK', 'P3', 'P4', 'P5', 'P6', 'P7', 'BLANK', 'P8', 'P9', 'P10', 'BLANK']
    );
    // Verify blank pages match their sheet's front page height!
    assert.equal(tagsAuto[1].height, tagsAuto[0].height);
    assert.equal(tagsAuto[13].height, tagsAuto[12].height);
    cleanupTempPath(autoImp.tempDir);
    pass('4. Alternating simplex/duplex ranges imposed PDF', '14 pages = 7 exact front/back sheets, blanks match front size');

    // 5. Odd & even edge case: alternating single-duplex-single-duplex on 5 pages (never merge D across S!)
    const altMap = { 1: 'duplex', 2: 'single', 3: 'duplex', 4: 'single', 5: 'duplex' };
    const p5 = mixed.buildMixedSheetPlan([1, 2, 3, 4, 5], 'single', altMap);
    assert.equal(p5.physicalSheetsPerCopy, 5);
    assert.equal(p5.blankBackingSides, 5);
    assert.deepEqual(p5.sheets.map((s) => [s.frontPage, s.backPage]), [[1, null], [2, null], [3, null], [4, null], [5, null]]);
    pass('5. Odd/even alternating boundary isolation', 'Duplex pages separated by Single never pair across sheets');

    // 6. Multiple copies in manual duplex stack (copies = 2, reverse order N->1)
    const manFront = await mixed.buildManualDuplexPassPdf({
      sourcePdfPath: pdf10,
      plan: p4,
      pass: 'front',
      copies: 2,
      duplexBinding: 'long_edge',
      reverseOrderForPass2: true,
      rotateBack180ForShortEdge: false,
    });
    const manBackRev = await mixed.buildManualDuplexPassPdf({
      sourcePdfPath: pdf10,
      plan: p4,
      pass: 'back',
      copies: 2,
      duplexBinding: 'long_edge',
      reverseOrderForPass2: true,
      rotateBack180ForShortEdge: false,
    });
    const frontTags = (await readPageTags(manFront.pdfPath)).map((t) => t.tag);
    const backRevTags = (await readPageTags(manBackRev.pdfPath)).map((t) => t.tag);
    assert.deepEqual(frontTags, ['P1', 'P2', 'P3', 'P5', 'P7', 'P8', 'P10', 'P1', 'P2', 'P3', 'P5', 'P7', 'P8', 'P10']);
    assert.deepEqual(backRevTags, ['BLANK', 'P9', 'BLANK', 'P6', 'P4', 'BLANK', 'BLANK', 'BLANK', 'P9', 'BLANK', 'P6', 'P4', 'BLANK', 'BLANK']);
    // Reverse order pairing check: sheet popped from flipped top matches exact back!
    const reversedFronts = [...frontTags].reverse();
    assert.equal(reversedFronts[1], 'P8');
    assert.equal(backRevTags[1], 'P9');
    assert.equal(reversedFronts[3], 'P5');
    assert.equal(backRevTags[3], 'P6');
    assert.equal(reversedFronts[4], 'P3');
    assert.equal(backRevTags[4], 'P4');
    cleanupTempPath(manFront.tempDir);
    cleanupTempPath(manBackRev.tempDir);
    pass('6. Multiple copies manual duplex (reverse N→1)', '2 copies flattened cleanly — flip stack once, exact F/B pairing');

    // 7. Long-edge vs Short-edge (180° back rotation for manual short-edge!)
    const manBackShort = await mixed.buildManualDuplexPassPdf({
      sourcePdfPath: pdf10,
      plan: p4,
      pass: 'back',
      copies: 1,
      duplexBinding: 'short_edge',
      reverseOrderForPass2: false,
      rotateBack180ForShortEdge: true,
    });
    const shortTags = await readPageTags(manBackShort.pdfPath);
    assert.deepEqual(shortTags.map((t) => t.tag), ['BLANK', 'BLANK', 'P4', 'P6', 'BLANK', 'P9', 'BLANK']);
    assert.equal(shortTags[2].rotation, 180);
    assert.equal(shortTags[3].rotation, 180);
    assert.equal(shortTags[5].rotation, 180);
    cleanupTempPath(manBackShort.tempDir);
    pass('7. Long-edge & short-edge flipping', 'Normal 1→N order w/ 180° rotation on manual short-edge backs');

    // 8. Validator strictness on pageSideMap & manualDuplexPass
    const validReq = validatePdfJobRequest({
      filePath: pdf10,
      fileName: 'doc10.pdf',
      fileSize: 1000,
      pageCount: 10,
      printerName: 'Microsoft Print to PDF',
      copies: 2,
      printSides: 'single',
      duplexBinding: 'short_edge',
      pageRange: 'all',
      pageSideMap: { '1': 'single', '3': 'duplex', '4': 'duplex' },
      manualDuplexPass: 'front',
      reverseOrderForPass2: true,
      rotateBack180ForShortEdge: true,
    });
    assert.equal(validReq.pageSideMap['3'], 'duplex');
    assert.throws(() => validatePdfJobRequest({
      filePath: pdf10, fileName: 'x.pdf', fileSize: 10, pageCount: 10, printerName: 'P', copies: 1, printSides: 'single', pageSideMap: { '11': 'duplex' },
    }), /out of range/i);
    assert.throws(() => validatePdfJobRequest({
      filePath: pdf10, fileName: 'x.pdf', fileSize: 10, pageCount: 10, printerName: 'P', copies: 1, printSides: 'single', pageSideMap: { '2': 'bogus' },
    }), /Invalid print side/i);
    pass('8. Validator enforces strict pageSideMap bounds & enums', 'Out-of-range and invalid modes rejected');

    // 9. Virtual spooling check via ePointPrintHelper.exe ("Microsoft Print to PDF")
    // Verify imposed 14-page mixed PDF spools cleanly as single-sided virtual output (virtual PDF printer is simplex-only)
    const spoolImp = await mixed.buildAutoDuplexImposedPdf(pdf10, p4);
    const outPdf = path.join(tmpRoot, 'spool-mixed-out.pdf');
    const helperRes = await callHelper({
      command: 'print-pdf',
      filePath: spoolImp.pdfPath,
      printerName: 'Microsoft Print to PDF',
      jobTitle: 'ePoint Mixed Duplex Test',
      copies: 1,
      printSides: 'single',
      duplexBinding: 'long_edge',
      pageRange: 'all',
      paperSize: 'A4',
      orientation: 'portrait',
      fitMode: 'contain',
      printQuality: 'high',
      outputFilePath: outPdf,
    });
    assert.equal(helperRes.ok, true, JSON.stringify(helperRes));
    assert.equal(helperRes.data.printedPageCount, 14);
    assert.ok(fs.existsSync(outPdf) && fs.statSync(outPdf).size > 5000);
    cleanupTempPath(spoolImp.tempDir);
    // Verify duplex-unsupported rejection when allowFallbackToSimplex=false (never silently ignore!)
    const rejRes = await callHelper({
      command: 'print-pdf',
      filePath: pdf4,
      printerName: 'Microsoft Print to PDF',
      jobTitle: 'ePoint Duplex Reject Check',
      copies: 1,
      printSides: 'duplex',
      duplexBinding: 'long_edge',
      pageRange: 'all',
      paperSize: 'A4',
      allowFallbackToSimplex: false,
      outputFilePath: path.join(tmpRoot, 'should-not-exist.pdf'),
    });
    assert.equal(rejRes.ok, false);
    assert.equal(rejRes.error.code, 'DUPLEX_UNSUPPORTED');
    pass('9. Helper spooling & unsupported duplex rejection', '14 imposed pages spooled to virtual PDF; simplex printer rejects auto-duplex cleanly');

    // 10. Multiple documents in one batch stay strictly independent
    const batchPlanA = mixed.buildMixedSheetPlan([1, 2, 3, 4], 'duplex', { 1: 'single', 2: 'duplex', 3: 'duplex', 4: 'single' });
    const batchPlanB = mixed.buildMixedSheetPlan([1, 2, 3, 4, 5], 'single', { 3: 'duplex', 4: 'duplex' });
    assert.equal(batchPlanA.physicalSheetsPerCopy, 3); // [1,blank],[2,3],[4,blank]
    assert.equal(batchPlanB.physicalSheetsPerCopy, 4); // [1,blank],[2,blank],[3,4],[5,blank]
    const totalBatchSheets = batchPlanA.physicalSheetsPerCopy + batchPlanB.physicalSheetsPerCopy;
    assert.equal(totalBatchSheets, 7);
    pass('10. Multiple documents in one batch', 'Doc A (3sh) + Doc B (4sh) = 7sh computed independently, never merged');

    console.log(`\nMixed Duplex Suite: ${passed}/10 passed.`);
    console.log('NOTE: Physical hardware duplex/manual flipping still requires testing on a real printer.');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
