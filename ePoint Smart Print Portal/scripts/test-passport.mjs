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
const TEST_DIR = path.join(os.tmpdir(), `epoint-passport-test-${Date.now()}`);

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

function defaultEdit(overrides = {}) {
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
    ...overrides,
  };
}

function assertNoOverlapAndInBounds(layout) {
  for (const page of layout.pages) {
    for (let i = 0; i < page.slots.length; i++) {
      const a = page.slots[i];
      assert.ok(a.xMm >= layout.marginMm - 1e-4, `Slot left outside margin: ${a.xMm} < ${layout.marginMm}`);
      assert.ok(a.yMm >= layout.marginMm - 1e-4, `Slot top outside margin: ${a.yMm} < ${layout.marginMm}`);
      assert.ok(
        a.xMm + a.widthMm <= layout.paperWidthMm - layout.marginMm + 1e-4,
        `Slot right outside printable page: ${a.xMm + a.widthMm} > ${layout.paperWidthMm - layout.marginMm}`
      );
      assert.ok(
        a.yMm + a.heightMm <= layout.paperHeightMm - layout.marginMm + 1e-4,
        `Slot bottom outside printable page: ${a.yMm + a.heightMm} > ${layout.paperHeightMm - layout.marginMm}`
      );
      for (let j = i + 1; j < page.slots.length; j++) {
        const b = page.slots[j];
        const overlapX = a.xMm < b.xMm + b.widthMm - 1e-4 && a.xMm + a.widthMm > b.xMm + 1e-4;
        const overlapY = a.yMm < b.yMm + b.heightMm - 1e-4 && a.yMm + a.heightMm > b.yMm + 1e-4;
        assert.ok(!(overlapX && overlapY), `Slots ${i} and ${j} overlap on page ${page.pageNumber}`);
      }
    }
  }
}

async function createPortraitJpg(fp, width, height, label, colorHex) {
  const svg = Buffer.from(
    `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="${colorHex}"/>
          <stop offset="100%" stop-color="#1e293b"/>
        </linearGradient>
      </defs>
      <rect width="100%" height="100%" fill="url(#bg)"/>
      <circle cx="${Math.round(width * 0.5)}" cy="${Math.round(height * 0.36)}" r="${Math.round(Math.min(width, height) * 0.19)}" fill="#f3c6a5"/>
      <ellipse cx="${Math.round(width * 0.5)}" cy="${Math.round(height * 0.78)}" rx="${Math.round(Math.min(width, height) * 0.32)}" ry="${Math.round(height * 0.22)}" fill="#334155"/>
      <rect x="0" y="0" width="${Math.round(width * 0.25)}" height="${Math.round(height * 0.16)}" fill="#ef4444"/>
      <text x="50%" y="92%" text-anchor="middle" font-family="Segoe UI, Arial" font-size="${Math.round(Math.min(width, height) * 0.09)}" font-weight="bold" fill="#fff">${label}</text>
    </svg>`
  );
  await sharp(svg).jpeg({ quality: 92 }).toFile(fp);
}

async function createTransparentPortraitPng(fp, width, height) {
  const svg = Buffer.from(
    `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
      <circle cx="${Math.round(width * 0.5)}" cy="${Math.round(height * 0.38)}" r="${Math.round(Math.min(width, height) * 0.18)}" fill="#f2c4a2"/>
      <ellipse cx="${Math.round(width * 0.5)}" cy="${Math.round(height * 0.8)}" rx="${Math.round(Math.min(width, height) * 0.28)}" ry="${Math.round(height * 0.2)}" fill="#1f2937"/>
    </svg>`
  );
  await sharp(svg).png().toFile(fp);
}

async function createSignaturePng(fp, width, height) {
  const svg = Buffer.from(
    `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
      <rect width="100%" height="100%" fill="#ffffff"/>
      <path d="M 40 160 C 90 40, 140 200, 200 110 S 310 60, 360 140 S 460 170, 520 90 C 560 40, 620 150, 720 120"
            fill="none" stroke="#111827" stroke-width="10" stroke-linecap="round"/>
      <path d="M 80 185 L 680 170" fill="none" stroke="#1f2937" stroke-width="5" stroke-linecap="round"/>
    </svg>`
  );
  await sharp(svg).png().toFile(fp);
}

async function createHighEntropyNoiseJpg(fp, width, height) {
  const raw = crypto.randomBytes(width * height * 3);
  await sharp(raw, { raw: { width, height, channels: 3 } }).jpeg({ quality: 98 }).toFile(fp);
}

async function run() {
  fs.mkdirSync(TEST_DIR, { recursive: true });
  const pass = (name, detail) => console.log(`PASS  ${name}  —  ${detail}`);

  try {
    const layoutMod = await import(
      `file:///${path.join(ROOT, 'dist-electron', 'services', 'passportLayout.js').replace(/\\/g, '/')}`
    );
    const svcMod = await import(
      `file:///${path.join(ROOT, 'dist-electron', 'services', 'passportService.js').replace(/\\/g, '/')}`
    );
    const migMod = await import(
      `file:///${path.join(ROOT, 'dist-electron', 'database', 'migrations.js').replace(/\\/g, '/')}`
    );

    const {
      PASSPORT_SIZE_SPECS,
      PAN_SIZE_SPECS,
      buildPassportLayout,
      resolveQuantityForSize,
    } = layoutMod;
    const {
      loadPassportPreviewImage,
      renderPassportPhotoRgb,
      renderSinglePassportJpg,
      renderPanCardJpg,
      buildPassportSheetPdfBytes,
      buildPassportTempPdf,
      buildPassportSheetJpgs,
    } = svcMod;

    // 1. Quantity options verification (must include 2 on ALL applicable sizes)
    assert.deepStrictEqual(PASSPORT_SIZE_SPECS['30x37'].quantities, [1, 2, 3, 6, 12, 18, 42]);
    assert.deepStrictEqual(PASSPORT_SIZE_SPECS['35x45'].quantities, [1, 2, 4, 8, 12, 16, 28]);
    assert.deepStrictEqual(PASSPORT_SIZE_SPECS['51x51'].quantities, [1, 2, 6, 15]);
    assert.strictEqual(resolveQuantityForSize(2, '30x37'), 2);
    assert.strictEqual(resolveQuantityForSize(2, '35x45'), 2);
    assert.strictEqual(resolveQuantityForSize(2, '51x51'), 2);
    assert.strictEqual(resolveQuantityForSize(42, '35x45'), 28);
    assert.strictEqual(resolveQuantityForSize(28, '51x51'), 15);
    assert.strictEqual(resolveQuantityForSize(3, '35x45'), 2);
    pass('Quantity Rules', 'Qty 2 present in all 3 passport sizes & safe remapping verified');

    // Create sample source images
    const p1 = path.join(TEST_DIR, 'photo1.jpg');
    const p2 = path.join(TEST_DIR, 'photo2.jpg');
    const p3 = path.join(TEST_DIR, 'photo3.jpg');
    const pAlpha = path.join(TEST_DIR, 'alpha.png');
    const pSig = path.join(TEST_DIR, 'signature.png');
    const pLarge = path.join(TEST_DIR, 'large_4000x3000.jpg');
    const pNoise = path.join(TEST_DIR, 'noise.jpg');

    await createPortraitJpg(p1, 900, 1200, 'P1', '#0057d9');
    await createPortraitJpg(p2, 900, 1200, 'P2', '#0d8a55');
    await createPortraitJpg(p3, 900, 1200, 'P3', '#7c3aed');
    await createTransparentPortraitPng(pAlpha, 600, 800);
    await createSignaturePng(pSig, 900, 400);
    await createPortraitJpg(pLarge, 4000, 3000, '4K', '#b45309');
    await createHighEntropyNoiseJpg(pNoise, 900, 900);

    const origHashes = {
      p1: sha256(p1),
      p2: sha256(p2),
      p3: sha256(p3),
      pAlpha: sha256(pAlpha),
      pSig: sha256(pSig),
      pLarge: sha256(pLarge),
    };

    // 2. Prompt example: Photo 1 qty=2, Photo 2 qty=6, Photo 3 qty=12 => exact 20 photos
    const samplePhotos = [
      { id: 'id1', filePath: p1, fileName: 'photo1.jpg', quantity: 2, edit: defaultEdit() },
      { id: 'id2', filePath: p2, fileName: 'photo2.jpg', quantity: 6, edit: defaultEdit() },
      { id: 'id3', filePath: p3, fileName: 'photo3.jpg', quantity: 12, edit: defaultEdit() },
    ];
    const layout20 = buildPassportLayout('30x37', 'A4', samplePhotos);
    assert.strictEqual(layout20.totalPhotos, 20);
    assert.strictEqual(layout20.pageCount, 1);
    assert.strictEqual(layout20.cols, 6);
    assert.strictEqual(layout20.rows, 7);
    assert.strictEqual(layout20.perPage, 42);
    assert.strictEqual(layout20.pages[0].slots.filter((s) => s.photoId === 'id1').length, 2);
    assert.strictEqual(layout20.pages[0].slots.filter((s) => s.photoId === 'id2').length, 6);
    assert.strictEqual(layout20.pages[0].slots.filter((s) => s.photoId === 'id3').length, 12);
    assertNoOverlapAndInBounds(layout20);
    // Verify selection order: slots 0..1 are id1, 2..7 are id2, 8..19 are id3
    assert.deepStrictEqual(
      layout20.pages[0].slots.slice(0, 2).map((s) => s.photoId),
      ['id1', 'id1']
    );
    assert.deepStrictEqual(
      layout20.pages[0].slots.slice(2, 8).map((s) => s.photoId),
      ['id2', 'id2', 'id2', 'id2', 'id2', 'id2']
    );
    pass('Exact 20-Copy Layout', 'P1×2 + P2×6 + P3×12 = 20 ordered slots on A4 (6×7 grid), zero overlap');

    // 3. A4 & 4R grid capacities & multi-page auto pagination
    const cases = [
      { size: '30x37', paper: 'A4', qty: 50, expCols: 6, expRows: 7, expPages: 2 },
      { size: '35x45', paper: 'A4', qty: 30, expCols: 4, expRows: 7, expPages: 2 },
      { size: '51x51', paper: 'A4', qty: 18, expCols: 3, expRows: 5, expPages: 2 },
      { size: '30x37', paper: '4R', qty: 20, expCols: 3, expRows: 3, expPages: 3 },
      { size: '35x45', paper: '4R', qty: 20, expCols: 2, expRows: 4, expPages: 3 },
      { size: '51x51', paper: '4R', qty: 5, expCols: 1, expRows: 2, expPages: 3 },
    ];
    for (const c of cases) {
      const lp = buildPassportLayout(c.size, c.paper, [
        { id: 'x', filePath: p1, fileName: 'photo1.jpg', quantity: c.qty, edit: defaultEdit() },
      ]);
      assert.strictEqual(lp.cols, c.expCols, `${c.size} ${c.paper} cols`);
      assert.strictEqual(lp.rows, c.expRows, `${c.size} ${c.paper} rows`);
      assert.strictEqual(lp.pageCount, c.expPages, `${c.size} ${c.paper} pages`);
      assert.strictEqual(lp.totalPhotos, c.qty, `${c.size} ${c.paper} totalPhotos`);
      assertNoOverlapAndInBounds(lp);
    }
    pass('A4 & 4R Multi-Page Layout', 'All 6 size/paper combinations verified with exact pagination & bounds');

    // 4. Editing pipeline pixel verification (background, rotate, flip, brightness, contrast, crop)
    const blueOut = await renderPassportPhotoRgb(pAlpha, defaultEdit({ bgColor: 'blue' }), 100, 120, false);
    assert.strictEqual(blueOut.rgb[0], 27, 'Blue BG R');
    assert.strictEqual(blueOut.rgb[1], 102, 'Blue BG G');
    assert.strictEqual(blueOut.rgb[2], 209, 'Blue BG B');

    const whiteOut = await renderPassportPhotoRgb(pAlpha, defaultEdit({ bgColor: 'white' }), 100, 120, false);
    assert.strictEqual(whiteOut.rgb[0], 255);
    assert.strictEqual(whiteOut.rgb[1], 255);
    assert.strictEqual(whiteOut.rgb[2], 255);

    const basePx = await renderPassportPhotoRgb(p1, defaultEdit(), 120, 160, false);
    const brightPx = await renderPassportPhotoRgb(p1, defaultEdit({ brightness: 20 }), 120, 160, false);
    const contPx = await renderPassportPhotoRgb(p1, defaultEdit({ contrast: 20 }), 120, 160, false);
    const rotPx = await renderPassportPhotoRgb(p1, defaultEdit({ rotation: 180 }), 120, 160, false);
    const flipPx = await renderPassportPhotoRgb(p1, defaultEdit({ flipH: true }), 120, 160, false);
    const cropPx = await renderPassportPhotoRgb(
      p1,
      defaultEdit({ hasCustomCrop: true, cropX: 0.25, cropY: 0.25, cropW: 0.5, cropH: 0.5 }),
      120,
      160,
      false
    );
    // Top-left corner of p1 is bright red marker; after bright +20 green/blue lift; after flipH top-left is no longer red
    const tl = (buf) => [buf[0], buf[1], buf[2]];
    const tr = (buf, w) => [buf[(w - 1) * 3], buf[(w - 1) * 3 + 1], buf[(w - 1) * 3 + 2]];
    assert.ok(brightPx.rgb[1] > basePx.rgb[1], 'Brightness +20 must increase green channel');
    assert.notDeepStrictEqual(tl(contPx.rgb), tl(basePx.rgb), 'Contrast +20 must alter pixel values');
    assert.ok(tl(basePx.rgb)[0] > 180 && tl(basePx.rgb)[2] < 100, 'Expected red corner marker in top-left');
    assert.ok(tr(flipPx.rgb, 120)[0] > 180 && tl(flipPx.rgb)[0] < 180, 'Flip H must move red marker to top-right');
    assert.ok(tl(rotPx.rgb)[0] < 180, 'Rotate 180 must move red marker away from top-left');
    assert.ok(tl(cropPx.rgb)[0] < 180, 'Custom center crop must exclude top-left red marker');
    pass('Non-Destructive Edit Pipeline', 'Blue/White BG, Brightness, Contrast, Flip H, Rotate 180, Crop verified at pixel level');

    // 5. Large 4K photo preview load (capped) & Single Image JPG export at 300 DPI
    const previewRes = await loadPassportPreviewImage(pLarge, 1600);
    assert.ok(previewRes.width <= 1600 && previewRes.height <= 1600);
    assert.ok(previewRes.dataUrl.startsWith('data:image/jpeg;base64,'));
    const singleJpg = await renderSinglePassportJpg({
      filePath: pLarge,
      fileName: 'large_4000x3000.jpg',
      sizeKey: '51x51',
      edit: defaultEdit({ brightness: 10, contrast: 10 }),
      dpi: 300,
    });
    const singleMeta = await sharp(singleJpg.buffer).metadata();
    assert.strictEqual(singleMeta.width, 600);
    assert.strictEqual(singleMeta.height, 600);
    assert.strictEqual(singleMeta.density, 300);
    pass('Single Image JPG + 4K Photo', `Preview ${previewRes.width}×${previewRes.height}, Export 600×600 px @ 300 DPI (${singleJpg.buffer.length} B)`);

    // 6. PDF Sheet generation (A4 20 copies + 4R multi-page 12 copies)
    const pdfA4 = await buildPassportSheetPdfBytes({
      sizeKey: '30x37',
      paperSize: 'A4',
      photos: samplePhotos,
      dpi: 300,
    });
    const loadedA4 = await PDFDocument.load(pdfA4.pdfBytes);
    assert.strictEqual(loadedA4.getPageCount(), 1);
    const a4Size = loadedA4.getPage(0).getSize();
    assert.ok(Math.abs(a4Size.width - 595.28) < 0.5 && Math.abs(a4Size.height - 841.89) < 0.5, `A4 pt mismatch: ${a4Size.width}x${a4Size.height}`);

    const pdf4R = await buildPassportSheetPdfBytes({
      sizeKey: '35x45',
      paperSize: '4R',
      photos: [{ id: 'a', filePath: p1, fileName: 'photo1.jpg', quantity: 12, edit: defaultEdit() }],
      dpi: 300,
    });
    const loaded4R = await PDFDocument.load(pdf4R.pdfBytes);
    assert.strictEqual(loaded4R.getPageCount(), 2);
    const r4Size = loaded4R.getPage(0).getSize();
    assert.ok(Math.abs(r4Size.width - 288) < 0.5 && Math.abs(r4Size.height - 432) < 0.5, `4R pt mismatch: ${r4Size.width}x${r4Size.height}`);
    pass('PDF Sheet Export (A4 & 4R)', `A4: ${a4Size.width.toFixed(1)}×${a4Size.height.toFixed(1)} pt (1p/20 photos) | 4R: ${r4Size.width.toFixed(1)}×${r4Size.height.toFixed(1)} pt (2p/12 photos)`);

    // 7. JPG Sheet Export (300 DPI, A4 & multi-page 4R)
    const jpgSheetA4 = await buildPassportSheetJpgs({
      sizeKey: '30x37',
      paperSize: 'A4',
      photos: samplePhotos,
      dpi: 300,
    });
    assert.strictEqual(jpgSheetA4.buffers.length, 1);
    const sjMetaA4 = await sharp(jpgSheetA4.buffers[0]).metadata();
    assert.strictEqual(sjMetaA4.width, 2480);
    assert.strictEqual(sjMetaA4.height, 3508);
    assert.strictEqual(sjMetaA4.density, 300);

    const jpgSheet4R = await buildPassportSheetJpgs({
      sizeKey: '35x45',
      paperSize: '4R',
      photos: [{ id: 'a', filePath: p1, fileName: 'photo1.jpg', quantity: 12, edit: defaultEdit() }],
      dpi: 300,
    });
    assert.strictEqual(jpgSheet4R.buffers.length, 2);
    const sjMeta4R = await sharp(jpgSheet4R.buffers[0]).metadata();
    assert.strictEqual(sjMeta4R.width, 1200);
    assert.strictEqual(sjMeta4R.height, 1800);
    assert.strictEqual(sjMeta4R.density, 300);
    pass('JPG Sheet Export (300 DPI)', `A4: ${sjMetaA4.width}×${sjMetaA4.height} @ ${sjMetaA4.density} DPI | 4R: ${jpgSheet4R.buffers.length} sheets @ ${sjMeta4R.width}×${sjMeta4R.height}`);

    // 8. PAN Card strict byte-size enforcement (Photo <= 18 KB, Signature <= 9 KB)
    const panPhoto = await renderPanCardJpg({
      filePath: pLarge,
      fileName: 'large_4000x3000.jpg',
      panType: 'photo',
      edit: defaultEdit(),
      maxBytes: PAN_SIZE_SPECS.photo.maxBytes,
    });
    assert.strictEqual(panPhoto.ok, true, panPhoto.warning);
    assert.ok(panPhoto.byteSize <= 18000, `PAN photo exceeded 18 KB: ${panPhoto.byteSize}`);

    const panSig = await renderPanCardJpg({
      filePath: pSig,
      fileName: 'signature.png',
      panType: 'signature',
      edit: defaultEdit(),
      maxBytes: PAN_SIZE_SPECS.signature.maxBytes,
    });
    assert.strictEqual(panSig.ok, true, panSig.warning);
    assert.ok(panSig.byteSize <= 9000, `PAN signature exceeded 9 KB: ${panSig.byteSize}`);

    const panNoise = await renderPanCardJpg({
      filePath: pNoise,
      fileName: 'noise.jpg',
      panType: 'signature',
      edit: defaultEdit(),
      maxBytes: 9000,
    });
    if (panNoise.ok) {
      assert.ok(panNoise.byteSize <= 9000, `Noise signature exceeded 9 KB: ${panNoise.byteSize}`);
    } else {
      assert.ok(panNoise.warning && panNoise.warning.length > 10);
    }

    const panImpossible = await renderPanCardJpg({
      filePath: pNoise,
      fileName: 'noise.jpg',
      panType: 'signature',
      edit: defaultEdit(),
      maxBytes: 1200,
    });
    assert.strictEqual(panImpossible.ok, false, 'Impossible 1.2 KB target must return explicit warning instead of invalid file');
    assert.ok(panImpossible.warning && panImpossible.warning.length > 10);
    pass('PAN Strict Compression', `Photo=${panPhoto.byteSize}B (≤18KB, ${panPhoto.dpi}DPI q${panPhoto.quality}) | Sig=${panSig.byteSize}B (≤9KB, ${panSig.dpi}DPI q${panSig.quality}) | Noise@9KB=${panNoise.ok ? panNoise.byteSize + 'B (' + panNoise.dpi + 'DPI q' + panNoise.quality + ')' : 'warned'} | Impossible@1.2KB safely warned`);

    // 9. Verify original files were NEVER modified
    assert.strictEqual(sha256(p1), origHashes.p1);
    assert.strictEqual(sha256(p2), origHashes.p2);
    assert.strictEqual(sha256(p3), origHashes.p3);
    assert.strictEqual(sha256(pAlpha), origHashes.pAlpha);
    assert.strictEqual(sha256(pSig), origHashes.pSig);
    assert.strictEqual(sha256(pLarge), origHashes.pLarge);
    pass('Original Files Untouched', 'SHA-256 checksums identical before & after all processing');

    // 10. Real Windows Print Helper Direct Print test (via Microsoft Print to PDF)
    const pr = await callHelper({ command: 'list-printers' });
    assert.strictEqual(pr.ok, true);
    const pdfPrinter = pr.data.printers.find((p) => p.name.toLowerCase().includes('microsoft print to pdf'));
    if (pdfPrinter) {
      const builtA4 = await buildPassportTempPdf({
        sizeKey: '30x37',
        paperSize: 'A4',
        photos: samplePhotos,
        dpi: 300,
      });
      const outA4 = path.join(TEST_DIR, 'printed_passport_a4.pdf');
      const resA4 = await callHelper({
        command: 'print-pdf',
        filePath: builtA4.pdfPath,
        printerName: pdfPrinter.name,
        jobTitle: 'ePoint Passport Photo Test A4',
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
      assert.ok(fs.existsSync(outA4) && fs.statSync(outA4).size > 10000);
      const printedA4 = await PDFDocument.load(fs.readFileSync(outA4));
      assert.strictEqual(printedA4.getPageCount(), 1);
      fs.rmSync(builtA4.tempDir, { recursive: true, force: true });

      const built4R = await buildPassportTempPdf({
        sizeKey: '35x45',
        paperSize: '4R',
        photos: [{ id: 'a', filePath: p1, fileName: 'photo1.jpg', quantity: 12, edit: defaultEdit() }],
        dpi: 300,
      });
      const out4R = path.join(TEST_DIR, 'printed_passport_4r.pdf');
      const res4R = await callHelper({
        command: 'print-pdf',
        filePath: built4R.pdfPath,
        printerName: pdfPrinter.name,
        jobTitle: 'ePoint Passport Photo Test 4R',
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
      assert.ok(fs.existsSync(out4R) && fs.statSync(out4R).size > 10000);
      const printed4R = await PDFDocument.load(fs.readFileSync(out4R));
      assert.strictEqual(printed4R.getPageCount(), 2);
      fs.rmSync(built4R.tempDir, { recursive: true, force: true });
      pass('Direct Print (Windows Helper)', `A4 (1p) & 4R (2p) spooled cleanly via "${pdfPrinter.name}" & temp dirs cleaned`);
    } else {
      console.log('SKIP  Direct Print (Windows Helper)  —  Microsoft Print to PDF not available');
    }

    // 11. SQLite Print Queue / History persistence check for passport_photo job type
    const SQL = await initSqlJs();
    const db = new SQL.Database();
    db.run(migMod.SCHEMA_SQL);
    const now = new Date().toISOString();
    db.run(
      `INSERT INTO print_jobs (
        id, short_id, document_name, document_type, file_paths_json, file_count,
        total_pages, printed_pages, page_range, printer_name, copies, print_sides,
        duplex_binding, paper_size, orientation, status, spooler_job_id,
        spooler_status, physical_verification_note, error_code, error_message,
        warnings_json, fingerprint, submitted_at, updated_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        'pp-job-1', 'EP-PP01', 'Passport Photos · 3×3.7 cm · A4 (20 copies)', 'passport_photo',
        JSON.stringify([p1, p2, p3]), 3, 1, 1, 'Sheet 1-1 · 20 photos', 'Test Printer', 1, 'single',
        'none', 'A4', 'portrait', 'completed', 42, 'Completed', 'Verified', null, null, '[]', 'fp-1', now, now, now
      ]
    );
    const stmt = db.prepare(`SELECT document_type, file_count, page_range, status FROM print_jobs WHERE id = 'pp-job-1'`);
    stmt.step();
    const row = stmt.getAsObject();
    stmt.free();
    db.close();
    assert.strictEqual(row.document_type, 'passport_photo');
    assert.strictEqual(row.file_count, 3);
    assert.strictEqual(row.status, 'completed');
    pass('SQLite Queue & History', 'passport_photo job record stored and queried cleanly');

    console.log('\nALL PASSPORT PHOTO ACCEPTANCE TESTS PASSED.');
  } finally {
    fs.rmSync(TEST_DIR, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
