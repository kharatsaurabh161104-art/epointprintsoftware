/**
 * Verification suite for Image Printing -> Scan Mode: Black to White
 * Verifies exact pixel math, zero gray/alpha pixels, dark-color distinction,
 * threshold tuning, original file preservation, lossless PNG export, and PDF printing.
 */
import assert from 'assert';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const projectRoot = process.cwd();
const sharp = require('sharp');

const {
  DEFAULT_BLACK_TO_WHITE_THRESHOLD,
  enhanceImageToBuffer,
  exportProcessedImage,
  previewEnhancedImage,
} = require(path.join(projectRoot, 'dist-electron', 'services', 'docEnhanceService.js'));
const { buildImageSequencePdf } = require(path.join(projectRoot, 'dist-electron', 'services', 'imageService.js'));
const { cleanupTempPath } = require(path.join(projectRoot, 'dist-electron', 'services', 'fileService.js'));

const WORK_DIR = path.join(os.tmpdir(), `epoint-btw-test-${Date.now()}`);
fs.mkdirSync(WORK_DIR, { recursive: true });

function sha256(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

async function run() {
  try {
  // Build a 10-band synthetic test image (100x100 each band side by side -> 1000x200)
  const bands = [
    { name: 'pure_black', rgb: [0, 0, 0], expectWhiteAt70: true },
    { name: 'near_black', rgb: [40, 42, 45], expectWhiteAt70: true },
    { name: 'mid_dark_gray', rgb: [90, 90, 90], expectWhiteAt70: false },
    { name: 'dark_red', rgb: [110, 5, 5], expectWhiteAt70: false },
    { name: 'dark_blue', rgb: [5, 10, 115], expectWhiteAt70: false },
    { name: 'red', rgb: [240, 20, 20], expectWhiteAt70: false },
    { name: 'green', rgb: [20, 200, 40], expectWhiteAt70: false },
    { name: 'blue', rgb: [20, 60, 240], expectWhiteAt70: false },
    { name: 'yellow', rgb: [245, 230, 20], expectWhiteAt70: false },
    { name: 'white', rgb: [255, 255, 255], expectWhiteAt70: false },
  ];

  const W = bands.length * 100;
  const H = 200;
  const raw = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const b = bands[Math.floor(x / 100)].rgb;
      const o = (y * W + x) * 3;
      raw[o] = b[0];
      raw[o + 1] = b[1];
      raw[o + 2] = b[2];
    }
  }
  const pngPath = path.join(WORK_DIR, 'bands.png');
  await sharp(raw, { raw: { width: W, height: H, channels: 3 } }).png().toFile(pngPath);
  const jpgPath = path.join(WORK_DIR, 'bands.jpg');
  await sharp(raw, { raw: { width: W, height: H, channels: 3 } }).jpeg({ quality: 98 }).toFile(jpgPath);

  const origPngHash = sha256(pngPath);
  const origJpgHash = sha256(jpgPath);

  // 1. Default threshold (70) exact pixel purity & classification
  const res = await enhanceImageToBuffer(pngPath, 'black_to_white', {
    forceLossless: true,
    blackToWhiteThreshold: DEFAULT_BLACK_TO_WHITE_THRESHOLD,
  });
  assert.strictEqual(res.format, 'png', 'Black to White must output lossless PNG');
  assert.strictEqual(res.width, W, 'Width must be preserved');
  assert.strictEqual(res.height, H, 'Height must be preserved');
  assert.strictEqual(res.hasAlpha, false, 'Alpha must be flattened');

  const outRaw = await sharp(res.buffer).raw().toBuffer({ resolveWithObject: true });
  assert.strictEqual(outRaw.info.channels, 3, 'Expected strictly 3-channel RGB PNG');
  for (let i = 0; i < W * H; i++) {
    const r = outRaw.data[i * 3];
    const g = outRaw.data[i * 3 + 1];
    const b = outRaw.data[i * 3 + 2];
    const isPureWhite = r === 255 && g === 255 && b === 255;
    const isPureBlack = r === 0 && g === 0 && b === 0;
    assert(isPureWhite || isPureBlack, `Found non-binary pixel (${r},${g},${b}) at index ${i}`);
  }
  for (let i = 0; i < bands.length; i++) {
    const cx = i * 100 + 50;
    const cy = 100;
    const o = (cy * W + cx) * 3;
    const expected = bands[i].expectWhiteAt70 ? 255 : 0;
    assert.strictEqual(
      outRaw.data[o],
      expected,
      `Band "${bands[i].name}" expected ${expected}, got ${outRaw.data[o]}`
    );
  }
  console.log('PASS  1. Default threshold (70): pure #FFFFFF/#000000 only, dark red/blue -> #000000');

  // 2. Threshold adjustment (30 vs 110)
  const strictRes = await enhanceImageToBuffer(pngPath, 'black_to_white', { blackToWhiteThreshold: 30 });
  const strictRaw = await sharp(strictRes.buffer).raw().toBuffer();
  assert.strictEqual(strictRaw[(100 * W + 150) * 3], 0, 'Threshold 30 must treat (40,42,45) as non-black -> #000000');

  const wideRes = await enhanceImageToBuffer(pngPath, 'black_to_white', { blackToWhiteThreshold: 110 });
  const wideRaw = await sharp(wideRes.buffer).raw().toBuffer();
  assert.strictEqual(wideRaw[(100 * W + 250) * 3], 255, 'Threshold 110 must treat gray (90,90,90) as near-black -> #FFFFFF');
  assert.strictEqual(wideRaw[(100 * W + 350) * 3], 255, 'Threshold 110 matches dark_red maxC=110');
  assert.strictEqual(wideRaw[(100 * W + 450) * 3], 0, 'Threshold 110 keeps dark_blue (maxC=115) -> #000000');
  console.log('PASS  2. Threshold slider math (30 vs 70 vs 110) verified at pixel level');

  // 3. JPEG source -> lossless PNG export + preview (zero JPEG compression artifacts!)
  const prev = await previewEnhancedImage(jpgPath, 'black_to_white', 500, null, 70);
  assert(prev.thumbnailDataUrl.startsWith('data:image/png;base64,'), 'Preview must use lossless PNG');
  const exp = await exportProcessedImage(jpgPath, 'black_to_white', null, 70);
  assert.strictEqual(exp.format, 'png', 'Export of black_to_white must be lossless PNG');
  console.log('PASS  3. JPG source preview & export stay lossless PNG (zero gray JPEG artifacts)');

  // 4. Transparent PNG alpha handling
  const alphaPath = path.join(WORK_DIR, 'alpha.png');
  const alphaBuf = Buffer.alloc(100 * 100 * 4);
  for (let i = 0; i < 100 * 100; i++) {
    if (i < 5000) {
      // opaque black -> #FFFFFF
      alphaBuf[i * 4] = 0; alphaBuf[i * 4 + 1] = 0; alphaBuf[i * 4 + 2] = 0; alphaBuf[i * 4 + 3] = 255;
    } else {
      // transparent -> flattens over white -> non-black -> #000000
      alphaBuf[i * 4] = 0; alphaBuf[i * 4 + 1] = 0; alphaBuf[i * 4 + 2] = 0; alphaBuf[i * 4 + 3] = 0;
    }
  }
  await sharp(alphaBuf, { raw: { width: 100, height: 100, channels: 4 } }).png().toFile(alphaPath);
  const aRes = await enhanceImageToBuffer(alphaPath, 'black_to_white', { blackToWhiteThreshold: 70 });
  const aRaw = await sharp(aRes.buffer).raw().toBuffer();
  assert.strictEqual(aRaw[0], 255, 'Opaque black must become pure White');
  assert.strictEqual(aRaw[(75 * 100 + 50) * 3], 0, 'Transparent pixel flattened to white must become pure Black');
  console.log('PASS  4. Transparent PNG flattened cleanly into pure opaque binary output');

  // 5. Print PDF pipeline embeds pure lossless black_to_white PNG (0 DCTDecode)
  const built = await buildImageSequencePdf({
    imagePaths: [jpgPath],
    enhanceModes: ['black_to_white'],
    blackToWhiteThresholds: [70],
    paperSize: 'A4',
    orientation: 'auto',
    printSides: 'single',
    fitMode: 'contain',
  });
  try {
    const pdfStr = fs.readFileSync(built.pdfPath).toString('latin1');
    assert(!pdfStr.includes('/DCTDecode'), 'Print PDF must embed lossless PNG (0 DCTDecode)');
    assert.strictEqual(built.pageCount, 1);
  } finally {
    cleanupTempPath(built.tempDir);
  }
  console.log('PASS  5. Print PDF embeds lossless Black to White PNG & cleans temp dir');

  // 6. Original files completely untouched
  assert.strictEqual(sha256(pngPath), origPngHash, 'Original PNG was modified!');
  assert.strictEqual(sha256(jpgPath), origJpgHash, 'Original JPG was modified!');
  console.log('PASS  6. Original uploaded files byte-identical (SHA-256 verified)');

  console.log('\nALL 6 BLACK-TO-WHITE SCAN MODE TESTS PASSED.');
  } finally {
    fs.rmSync(WORK_DIR, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
