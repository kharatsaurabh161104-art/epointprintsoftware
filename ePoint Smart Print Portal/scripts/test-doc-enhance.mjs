import assert from 'assert';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { PDFDict, PDFDocument, PDFName } from 'pdf-lib';
import sharp from 'sharp';

const ROOT = process.cwd();
const HELPER_EXE = path.join(ROOT, 'native-print-helper', 'bin', 'ePointPrintHelper.exe');
const TEST_DIR = path.join(os.tmpdir(), `epoint-doc-enhance-test-${Date.now()}`);
const VISUAL_OUT = path.join(
  'C:\\Users\\ADMIN\\.gemini\\antigravity\\brain\\44c0ff7e-c657-4b0b-ba9d-6d82362669ea\\scratch',
  'enhance-comparison.png'
);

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
      } catch {
        reject(new Error(`Invalid helper JSON: ${text} ${Buffer.concat(err).toString('utf8')}`));
      }
    });
    child.stdin.write(JSON.stringify(payload), 'utf8');
    child.stdin.end();
  });
}

async function inkColorStats(buffer, x0, y0, rw, rh) {
  const { data, info } = await sharp(buffer).extract({ left: x0, top: y0, width: rw, height: rh }).raw().toBuffer({ resolveWithObject: true });
  const ch = info.channels;
  let sumDiff = 0, cnt = 0;
  for (let i = 0; i < data.length; i += ch) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    if (r - b > 28 && r - g > 20) {
      sumDiff += (r - b);
      cnt++;
    }
  }
  return { count: cnt, avgRB: cnt > 0 ? sumDiff / cnt : 0 };
}

async function regionStats(buffer, x0, y0, rw, rh) {
  const { data, info } = await sharp(buffer).extract({ left: x0, top: y0, width: rw, height: rh }).raw().toBuffer({ resolveWithObject: true });
  const ch = info.channels;
  let sumR = 0, sumG = 0, sumB = 0, sumL = 0, minL = 255, maxL = 0, darkCount = 0, whiteCount = 0, cnt = 0;
  for (let i = 0; i < data.length; i += ch) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    sumR += r; sumG += g; sumB += b; sumL += l;
    if (l < minL) minL = l;
    if (l > maxL) maxL = l;
    if (l < 80) darkCount++;
    if (l > 235) whiteCount++;
    cnt++;
  }
  return {
    r: sumR / cnt,
    g: sumG / cnt,
    b: sumB / cnt,
    meanL: sumL / cnt,
    minL,
    maxL,
    sat: ((sumR / cnt) || (sumG / cnt) || (sumB / cnt))
      ? (Math.max(sumR / cnt, sumG / cnt, sumB / cnt) - Math.min(sumR / cnt, sumG / cnt, sumB / cnt))
      : 0,
    darkFrac: darkCount / cnt,
    whiteFrac: whiteCount / cnt,
  };
}

/**
 * Generates a realistic photographed document (800x600) combining:
 * - Diagonal shadow + grey paper background + subtle camera noise
 * - Bold heading & body text
 * - Small crisp text (11px)
 * - Thin blue-ink cursive signature
 * - Red circular official stamp
 * - Embedded color portrait photograph (warm skin tones + dark hair + sky background)
 */
async function createRealisticDocument(outPath, format, opts = { dark: false, greyPaper: false, shadow: true }) {
  const W = 800;
  const H = 600;

  // Render clean vector document first
  const svg = Buffer.from(`
    <svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
      <rect width="${W}" height="${H}" fill="#ffffff"/>
      <rect x="28" y="28" width="744" height="544" fill="none" stroke="#1e293b" stroke-width="2"/>
      <!-- Header -->
      <text x="52" y="80" font-family="Segoe UI, Arial, sans-serif" font-size="30" font-weight="bold" fill="#0f172a">IDENTITY &amp; SERVICE CERTIFICATE</text>
      <line x1="52" y1="98" x2="540" y2="98" stroke="#334155" stroke-width="2"/>
      <!-- Body text -->
      <text x="52" y="140" font-family="Segoe UI, Arial, sans-serif" font-size="19" fill="#1e293b">Applicant Name: Rajesh Kumar Verma</text>
      <text x="52" y="175" font-family="Segoe UI, Arial, sans-serif" font-size="19" fill="#1e293b">Certificate No: EP-2026-004819-IND</text>
      <text x="52" y="210" font-family="Segoe UI, Arial, sans-serif" font-size="19" fill="#1e293b">Issued On: 25 December 2026</text>
      <!-- Small text block -->
      <text x="52" y="260" font-family="Segoe UI, Arial, sans-serif" font-size="11.5" fill="#273449">This document certifies that the above details were verified locally at ePoint Smart Print Portal.</text>
      <text x="52" y="280" font-family="Segoe UI, Arial, sans-serif" font-size="11.5" fill="#273449">Please retain this copy for official records. Fine print check: 0123456789 ABCDEFGHIJ abcdefghij.</text>
      <text x="52" y="300" font-family="Segoe UI, Arial, sans-serif" font-size="10.5" fill="#334155">Verification code: 9F4A-7C21-B83D-4410 · Tiny stroke legibility sample text line three.</text>
      <!-- Embedded Photo (top-right) -->
      <rect x="575" y="60" width="165" height="195" rx="6" fill="#60a5fa" stroke="#1e293b" stroke-width="2"/>
      <ellipse cx="657" cy="245" rx="62" ry="52" fill="#1e3a8a"/>
      <circle cx="657" cy="148" r="40" fill="#d9a17a"/>
      <path d="M617 146 Q622 96 657 98 Q694 98 698 146 Q682 120 657 124 Q632 120 617 146 Z" fill="#271b16"/>
      <circle cx="644" cy="146" r="3.5" fill="#1e1b18"/>
      <circle cx="670" cy="146" r="3.5" fill="#1e1b18"/>
      <path d="M644 166 Q657 175 670 166" fill="none" stroke="#8a4b38" stroke-width="2.5"/>
      <!-- Red Official Stamp -->
      <g transform="translate(150, 445)">
        <circle cx="0" cy="0" r="58" fill="none" stroke="#c81e1e" stroke-width="4" opacity="0.88"/>
        <circle cx="0" cy="0" r="44" fill="none" stroke="#c81e1e" stroke-width="1.8" opacity="0.88"/>
        <text x="0" y="-8" text-anchor="middle" font-family="Arial, sans-serif" font-size="13" font-weight="bold" fill="#c81e1e">APPROVED</text>
        <text x="0" y="10" text-anchor="middle" font-family="Arial, sans-serif" font-size="10" font-weight="bold" fill="#c81e1e">VERIFIED</text>
        <text x="0" y="26" text-anchor="middle" font-family="Arial, sans-serif" font-size="9" fill="#c81e1e">25-12-2026</text>
      </g>
      <!-- Blue-ink Cursive Signature -->
      <path d="M405 468 C425 405, 448 405, 442 465 C440 485, 466 430, 476 462 C486 485, 502 435, 514 460 C530 472, 548 430, 566 456 C590 470, 620 444, 665 452"
            fill="none" stroke="#1d4ed8" stroke-width="2.6" stroke-linecap="round"/>
      <line x1="395" y1="490" x2="680" y2="490" stroke="#475569" stroke-width="1.5"/>
      <text x="537" y="514" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="13" fill="#334155">Authorized Signature (Blue Ink)</text>
    </svg>
  `);

  const { data, info } = await sharp(svg).removeAlpha().raw().toBuffer({ resolveWithObject: true });

  // Simulate realistic smartphone camera lighting: dim/grey paper + diagonal shadow + slight noise
  let seed = 42;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };

  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      const i = (y * info.width + x) * 3;
      let gain = 1.0;
      if (opts.dark) {
        gain = 0.44;
      } else if (opts.greyPaper) {
        gain = 0.68;
      }
      if (opts.shadow) {
        // Strong diagonal shadow darkening bottom-right & right side smoothly
        const diag = (x / W) * 0.65 + (y / H) * 0.35;
        const shadowFactor = 1.0 - 0.56 * Math.max(0, Math.min(1, (diag - 0.25) / 0.65));
        gain *= shadowFactor;
      }
      // Slight warm paper cast + subtle camera grain
      const noise = (rand() - 0.5) * 8;
      data[i] = Math.max(0, Math.min(255, Math.round(data[i] * gain * 1.0 + noise)));
      data[i + 1] = Math.max(0, Math.min(255, Math.round(data[i + 1] * gain * 0.98 + noise)));
      data[i + 2] = Math.max(0, Math.min(255, Math.round(data[i + 2] * gain * 0.93 + noise)));
    }
  }

  const s = sharp(data, { raw: { width: info.width, height: info.height, channels: 3 } });
  if (format === 'png') {
    await s.png().toFile(outPath);
  } else {
    await s.jpeg({ quality: 90 }).toFile(outPath);
  }
}

async function run() {
  fs.mkdirSync(TEST_DIR, { recursive: true });
  fs.mkdirSync(path.dirname(VISUAL_OUT), { recursive: true });
  const pass = (label, detail) => console.log(`PASS  ${label}  —  ${detail}`);

  try {
    const {
      enhanceImageToBuffer,
      previewEnhancedImage,
    } = await import(`file:///${path.join(ROOT, 'dist-electron', 'services', 'docEnhanceService.js').replace(/\\/g, '/')}`);
    const { buildImageSequencePdf } = await import(`file:///${path.join(ROOT, 'dist-electron', 'services', 'imageService.js').replace(/\\/g, '/')}`);
    const { validateEnhanceMode, validateImageJobRequest } = await import(`file:///${path.join(ROOT, 'dist-electron', 'ipc', 'validators.js').replace(/\\/g, '/')}`);

    // Create test fixtures covering all 8 required scenarios
    const shadowDocJpg = path.join(TEST_DIR, 'shadow_stamp_sig_photo.jpg');
    const darkDocJpeg = path.join(TEST_DIR, 'dark_document.jpeg');
    const greyDocPng = path.join(TEST_DIR, 'grey_paper.png');
    const alphaPng = path.join(TEST_DIR, 'transparent_stamp.png');

    await createRealisticDocument(shadowDocJpg, 'jpg', { dark: false, greyPaper: true, shadow: true });
    await createRealisticDocument(darkDocJpeg, 'jpeg', { dark: true, greyPaper: false, shadow: true });
    await createRealisticDocument(greyDocPng, 'png', { dark: false, greyPaper: true, shadow: false });

    // Transparent PNG with dark text & blue signature on transparent background
    const alphaSvg = Buffer.from(`
      <svg width="400" height="220" xmlns="http://www.w3.org/2000/svg">
        <rect x="40" y="30" width="320" height="160" fill="none" stroke="#c81e1e" stroke-width="5" rx="12"/>
        <text x="200" y="105" text-anchor="middle" font-family="Arial, sans-serif" font-size="28" font-weight="bold" fill="#1d4ed8">STAMP SEAL</text>
        <text x="200" y="145" text-anchor="middle" font-family="Arial, sans-serif" font-size="16" fill="#0f172a">Verified 2026</text>
      </svg>
    `);
    await sharp(alphaSvg).png().toFile(alphaPng);

    const allFiles = [shadowDocJpg, darkDocJpeg, greyDocPng, alphaPng];
    const origHashes = new Map(allFiles.map((f) => [f, sha256(f)]));

    // 1. Validator checks
    assert.strictEqual(validateEnhanceMode('original'), 'original');
    assert.strictEqual(validateEnhanceMode('auto_enhance'), 'auto_enhance');
    assert.strictEqual(validateEnhanceMode('magic_color'), 'magic_color');
    assert.strictEqual(validateEnhanceMode('grayscale'), 'grayscale');
    assert.strictEqual(validateEnhanceMode('bw'), 'bw');
    assert.throws(() => validateEnhanceMode('sepia'));
    assert.throws(() =>
      validateImageJobRequest({
        imagePaths: [shadowDocJpg, darkDocJpeg],
        imageNames: ['a.jpg', 'b.jpeg'],
        printerName: 'Test',
        printSides: 'single',
        duplexBinding: 'long_edge',
        paperSize: 'A4',
        orientation: 'auto',
        enhanceModes: ['bw'], // length mismatch
      })
    );
    pass('IPC Validators', 'All 5 modes validated; invalid mode & length mismatch rejected');

    // 2. Run ALL 5 enhancement modes on shadow/stamp/signature/photo JPG and measure real pixel improvements
    const modes = ['original', 'auto_enhance', 'magic_color', 'grayscale', 'bw'];
    const outputs = {};
    for (const m of modes) {
      const t0 = Date.now();
      outputs[m] = await enhanceImageToBuffer(shadowDocJpg, m);
      const ms = Date.now() - t0;
      assert.strictEqual(outputs[m].width, 800);
      assert.strictEqual(outputs[m].height, 600);
      assert.strictEqual(outputs[m].format, 'jpeg');
      console.log(`  mode=${m.padEnd(13)} ${ms}ms size=${outputs[m].buffer.length}B`);
    }

    // Blank paper region on BRIGHT side (top-mid: 400,320,100,40) vs SHADOWED side (bottom-right: 680,520,80,45)
    // Red stamp ink patch (95,435,30,30) & Signature box (400,415,180,65)
    // Embedded portrait skin region (645,140,24,24)
    const paperShadow = {};
    const paperBright = {};
    const stampStats = {};
    const sigStats = {};
    const photoStats = {};
    for (const m of modes) {
      paperBright[m] = await regionStats(outputs[m].buffer, 400, 320, 100, 40);
      paperShadow[m] = await regionStats(outputs[m].buffer, 680, 520, 80, 45);
      stampStats[m] = await regionStats(outputs[m].buffer, 90, 430, 120, 30);
      sigStats[m] = await regionStats(outputs[m].buffer, 400, 410, 260, 75);
      photoStats[m] = await regionStats(outputs[m].buffer, 635, 130, 44, 40);
    }

    // Verify Auto Enhance substantially brightens BOTH grey paper AND shadowed paper!
    assert.ok(paperBright.auto_enhance.meanL > paperBright.original.meanL + 50,
      `Auto Enhance bright paper (${paperBright.auto_enhance.meanL.toFixed(1)} vs ${paperBright.original.meanL.toFixed(1)})`);
    assert.ok(paperShadow.auto_enhance.meanL > paperShadow.original.meanL + 100,
      `Auto Enhance shadow paper (${paperShadow.auto_enhance.meanL.toFixed(1)} vs ${paperShadow.original.meanL.toFixed(1)})`);
    // Verify signature strokes stay dark & readable (minL very low compared to paper)
    assert.ok(sigStats.auto_enhance.minL < 120, `Auto Enhance lost signature (${sigStats.auto_enhance.minL})`);
    // Verify photo face wasn't blown to pure white
    assert.ok(photoStats.auto_enhance.meanL < 245 && photoStats.auto_enhance.meanL > 100,
      `Auto Enhance photo distorted (${photoStats.auto_enhance.meanL.toFixed(1)})`);
    pass('Auto Enhance (Shadows + Grey + Text + Photo)',
      `shadowPaper ${paperShadow.original.meanL.toFixed(0)}→${paperShadow.auto_enhance.meanL.toFixed(0)} | brightPaper ${paperBright.original.meanL.toFixed(0)}→${paperBright.auto_enhance.meanL.toFixed(0)} | sigMinL=${sigStats.auto_enhance.minL.toFixed(0)} | photoL=${photoStats.auto_enhance.meanL.toFixed(0)}`);

    // Verify Magic Color keeps paper pure white AND preserves/enhances red stamp ink pixels!
    assert.ok(paperShadow.magic_color.meanL > 240, `Magic Color shadow paper not white (${paperShadow.magic_color.meanL.toFixed(1)})`);
    const redOrig = await inkColorStats(outputs.original.buffer, 90, 420, 120, 50);
    const redMagic = await inkColorStats(outputs.magic_color.buffer, 90, 420, 120, 50);
    assert.ok(redMagic.count >= 500 && redMagic.avgRB > redOrig.avgRB,
      `Magic Color should preserve/clarify red stamp ink (${JSON.stringify(redOrig)} -> ${JSON.stringify(redMagic)})`);
    assert.ok(sigStats.magic_color.minL < 120, `Magic Color lost signature`);
    pass('Magic Color (White Paper + Colored Stamp + Sig)',
      `shadowPaper=${paperShadow.magic_color.meanL.toFixed(0)} | stampInk(R-B) ${redOrig.avgRB.toFixed(1)}→${redMagic.avgRB.toFixed(1)} (${redMagic.count} px) | photoL=${photoStats.magic_color.meanL.toFixed(0)}`);

    // Verify Grayscale removes color AND preserves sharp contrast!
    assert.ok(paperShadow.grayscale.meanL > 230, `Grayscale shadow paper (${paperShadow.grayscale.meanL.toFixed(1)})`);
    assert.ok(stampStats.grayscale.sat < 3, `Grayscale retained color (${stampStats.grayscale.sat})`);
    assert.ok(sigStats.grayscale.minL < 90, `Grayscale lost signature (${sigStats.grayscale.minL})`);
    pass('Grayscale (High-Contrast Neutral)',
      `shadowPaper=${paperShadow.grayscale.meanL.toFixed(0)} | sat=${stampStats.grayscale.sat.toFixed(1)} | sigMinL=${sigStats.grayscale.minL.toFixed(0)}`);

    // Verify Black & White (Sauvola adaptive thresholding): blank paper >95% white, small text & signature still dark!
    assert.ok(paperShadow.bw.whiteFrac > 0.95, `B&W shadow paper not clean white (${paperShadow.bw.whiteFrac})`);
    assert.ok(paperBright.bw.whiteFrac > 0.95, `B&W bright paper not clean white (${paperBright.bw.whiteFrac})`);
    assert.ok(sigStats.bw.darkFrac > 0.01 && sigStats.bw.minL < 15, `B&W lost thin blue signature (${JSON.stringify(sigStats.bw)})`);
    const smallTextBw = await regionStats(outputs.bw.buffer, 50, 245, 480, 62);
    assert.ok(smallTextBw.darkFrac > 0.03, `B&W lost small text strokes (${smallTextBw.darkFrac})`);
    pass('Black & White (Sauvola Adaptive)',
      `shadowPaperWhite=${(paperShadow.bw.whiteFrac * 100).toFixed(1)}% | sigDark=${(sigStats.bw.darkFrac * 100).toFixed(2)}% | smallTextDark=${(smallTextBw.darkFrac * 100).toFixed(1)}%`);

    // 3. Dark photographed JPEG check
    const darkOrig = await regionStats(darkDocJpeg, 400, 320, 100, 40);
    const darkEnh = await enhanceImageToBuffer(darkDocJpeg, 'auto_enhance');
    const darkPaperAfter = await regionStats(darkEnh.buffer, 400, 320, 100, 40);
    assert.ok(darkPaperAfter.meanL > darkOrig.meanL + 130,
      `Dark document not sufficiently rescued (${darkOrig.meanL.toFixed(0)} -> ${darkPaperAfter.meanL.toFixed(0)})`);
    pass('Dark Photographed Document (.jpeg)', `paper ${darkOrig.meanL.toFixed(0)}→${darkPaperAfter.meanL.toFixed(0)}`);

    // 4. Transparent PNG alpha preservation check
    const alphaEnh = await enhanceImageToBuffer(alphaPng, 'magic_color');
    assert.strictEqual(alphaEnh.format, 'png');
    assert.strictEqual(alphaEnh.hasAlpha, true);
    const alphaRaw = await sharp(alphaEnh.buffer).raw().toBuffer({ resolveWithObject: true });
    assert.strictEqual(alphaRaw.info.channels, 4);
    assert.strictEqual(alphaRaw.data[3], 0, 'Transparent corner pixel alpha must stay 0');
    pass('Transparent PNG Preservation', `RGBA preserved; corner alpha=${alphaRaw.data[3]}`);

    // 5. Non-cumulative processing check (always from original!)
    await previewEnhancedImage(shadowDocJpg, 'bw', 440);
    await previewEnhancedImage(shadowDocJpg, 'magic_color', 440);
    const backToOrig = await previewEnhancedImage(shadowDocJpg, 'original', 440);
    const freshOrig = await previewEnhancedImage(shadowDocJpg, 'original', 440);
    assert.strictEqual(backToOrig.thumbnailDataUrl, freshOrig.thumbnailDataUrl);
    pass('Non-Cumulative Enhancement', 'Switching bw → magic_color → original matches fresh original byte-for-byte');

    // 6. Build 4-image sequence PDF with DIFFERENT enhancement modes + Duplex + print via real Windows Spooler!
    const reordered = [shadowDocJpg, darkDocJpeg, greyDocPng, alphaPng];
    const modeOrder = ['magic_color', 'auto_enhance', 'bw', 'original'];
    const built = await buildImageSequencePdf({
      imagePaths: reordered,
      enhanceModes: modeOrder,
      paperSize: 'A4',
      orientation: 'auto',
      printSides: 'duplex',
      fitMode: 'contain',
    });
    const pdfBytes = fs.readFileSync(built.pdfPath);
    const pdfDoc = await PDFDocument.load(pdfBytes);
    assert.strictEqual(pdfDoc.getPageCount(), 4);
    assert.ok(pdfBytes.toString('latin1').includes('/SMask'), 'Expected transparent PNG /SMask preserved in PDF');
    // Check temp enhanced files were stored separately in isolated tempDir
    const tempFiles = fs.readdirSync(built.tempDir);
    assert.ok(tempFiles.some((f) => f.startsWith('enhanced_001_magic_color')));
    assert.ok(tempFiles.some((f) => f.startsWith('enhanced_002_auto_enhance')));
    assert.ok(tempFiles.some((f) => f.startsWith('enhanced_003_bw')));

    // Verify embedded print PDF XObject pixels actually match the enhanced modes (not originals!)
    const page1 = pdfDoc.getPage(0);
    const xObjs1 = page1.node.Resources().lookup(PDFName.of('XObject'), PDFDict);
    let p1Img = null;
    for (const [, ref] of xObjs1.entries()) {
      const obj = page1.node.context.lookup(ref);
      if (obj?.dict?.get(PDFName.of('Subtype'))?.toString() === '/Image') {
        p1Img = Buffer.from(obj.contents);
      }
    }
    assert.ok(p1Img, 'Could not find embedded image on Page 1');
    const p1Shadow = await regionStats(p1Img, 680, 520, 80, 45);
    assert.ok(p1Shadow.meanL > 240, `Print PDF Page 1 (magic_color) shadow paper should be white, got ${p1Shadow.meanL.toFixed(1)}`);

    // Print via real Windows Print Spooler (Microsoft Print to PDF)
    const outPdf = path.join(TEST_DIR, 'printed_enhanced_sequence.pdf');
    const printRes = await callHelper({
      command: 'print-pdf',
      filePath: built.pdfPath,
      printerName: 'Microsoft Print to PDF',
      jobTitle: 'ePoint Doc Enhance Test',
      copies: 1,
      printSides: 'single',
      dpi: 120,
      outputFilePath: outPdf,
    });
    assert.strictEqual(printRes.ok, true);
    let flushed = false;
    for (let i = 0; i < 40; i++) {
      if (fs.existsSync(outPdf) && fs.statSync(outPdf).size > 1000) { flushed = true; break; }
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.ok(flushed, 'Printed PDF was not flushed by spooler');
    const printedDoc = await PDFDocument.load(fs.readFileSync(outPdf));
    assert.strictEqual(printedDoc.getPageCount(), 4);
    pass('Print PDF Integration + Spooler', `4-image duplex sequence with mixed modes built, temp files isolated (${tempFiles.length}), P1 shadow=${p1Shadow.meanL.toFixed(0)}, printed to Windows PDF`);

    // 7. Original files strictly unchanged
    for (const f of allFiles) {
      assert.strictEqual(sha256(f), origHashes.get(f), `Original modified: ${f}`);
    }
    pass('Original File Integrity', 'All 4 source JPG/JPEG/PNG/Transparent-PNG SHA-256 hashes unchanged');

    // 8. Build visual side-by-side contact sheet (Original | Auto Enhance | Magic Color | Grayscale | Black & White) for inspection!
    const tileW = 400;
    const tileH = 300;
    const composites = [];
    for (let i = 0; i < modes.length; i++) {
      const m = modes[i];
      const tile = await sharp(outputs[m].buffer).resize(tileW, tileH).toBuffer();
      const labelSvg = Buffer.from(
        `<svg width="${tileW}" height="32"><rect width="${tileW}" height="32" fill="#071936"/><text x="12" y="21" font-family="Segoe UI, Arial" font-size="14" font-weight="bold" fill="#ffffff">${m.toUpperCase()}</text></svg>`
      );
      composites.push({ input: labelSvg, left: i * tileW, top: 0 });
      composites.push({ input: tile, left: i * tileW, top: 32 });
    }
    // Second row: dark photographed document (Original | Auto Enhance | Magic Color | Grayscale | Black & White)
    for (let i = 0; i < modes.length; i++) {
      const m = modes[i];
      const buf = await enhanceImageToBuffer(darkDocJpeg, m);
      const tile = await sharp(buf.buffer).resize(tileW, tileH).toBuffer();
      const labelSvg = Buffer.from(
        `<svg width="${tileW}" height="28"><rect width="${tileW}" height="28" fill="#1e293b"/><text x="12" y="19" font-family="Segoe UI, Arial" font-size="12" font-weight="bold" fill="#e2e8f0">DARK DOC · ${m.toUpperCase()}</text></svg>`
      );
      composites.push({ input: labelSvg, left: i * tileW, top: 332 });
      composites.push({ input: tile, left: i * tileW, top: 360 });
    }
    await sharp({
      create: { width: tileW * modes.length, height: 660, channels: 3, background: { r: 226, g: 232, b: 240 } },
    })
      .composite(composites)
      .png()
      .toFile(VISUAL_OUT);
    pass('Visual Contact Sheet Saved', VISUAL_OUT);

    // Clean temp dir
    fs.rmSync(built.tempDir, { recursive: true, force: true });
    console.log('\nALL DOCUMENT SCANNER ENHANCEMENT TESTS PASSED!');
  } finally {
    try {
      fs.rmSync(TEST_DIR, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }
}

run().catch((err) => {
  console.error('DOC ENHANCE TEST FAILED:', err);
  process.exit(1);
});
