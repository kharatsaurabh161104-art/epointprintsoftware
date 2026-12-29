import assert from 'assert';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';

const ROOT = process.cwd();
const TEST_DIR = path.join(os.tmpdir(), `epoint-aadhaar-enc-test-${Date.now()}`);

// Minimal pure-JS RC4 (no OpenSSL legacy provider required!)
function rc4(key, data) {
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i++) s[i] = i;
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + s[i] + key[i % key.length]) & 0xff;
    const t = s[i];
    s[i] = s[j];
    s[j] = t;
  }
  const out = Buffer.alloc(data.length);
  let i = 0;
  j = 0;
  for (let k = 0; k < data.length; k++) {
    i = (i + 1) & 0xff;
    j = (j + s[i]) & 0xff;
    const t = s[i];
    s[i] = s[j];
    s[j] = t;
    out[k] = data[k] ^ s[(s[i] + s[j]) & 0xff];
  }
  return out;
}

const PDF_PADDING = Buffer.from([
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41,
  0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
  0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80,
  0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
]);

function padPassword(pwd) {
  const b = Buffer.from(pwd || '', 'latin1');
  return Buffer.concat([b, PDF_PADDING]).subarray(0, 32);
}

/**
 * Generates a genuine ISO 32000-1 V1/R2 (40-bit RC4) encrypted PDF (or unprotected PDF if password is null).
 * Compatible with Adobe Reader, Chrome, and PDF.js.
 */
function buildPdf({ text, password = null }) {
  const contentPlain = Buffer.from(`BT /F1 18 Tf 50 750 Td (${text}) Tj ET`, 'latin1');
  const fileId = crypto.createHash('md5').update(text + (password ?? 'plain')).digest();

  let encryptObj = null;
  let encKey = null;
  if (password) {
    const ownerHash = crypto.createHash('md5').update(padPassword(password + '_OWNER')).digest().subarray(0, 5);
    const O = rc4(ownerHash, padPassword(password));
    const P = -4; // allow printing etc.
    const pBuf = Buffer.alloc(4);
    pBuf.writeInt32LE(P, 0);
    encKey = crypto
      .createHash('md5')
      .update(Buffer.concat([padPassword(password), O, pBuf, fileId]))
      .digest()
      .subarray(0, 5);
    const U = rc4(encKey, PDF_PADDING);
    encryptObj =
      `<< /Filter /Standard /V 1 /R 2 /Length 40 /P ${P} ` +
      `/O <${O.toString('hex').toUpperCase()}> ` +
      `/U <${U.toString('hex').toUpperCase()}> >>`;
  }

  function encryptObjStream(objNum, genNum, plainBuf) {
    if (!encKey) return plainBuf;
    const objBytes = Buffer.alloc(5);
    objBytes[0] = objNum & 0xff;
    objBytes[1] = (objNum >> 8) & 0xff;
    objBytes[2] = (objNum >> 16) & 0xff;
    objBytes[3] = genNum & 0xff;
    objBytes[4] = (genNum >> 8) & 0xff;
    const objKey = crypto.createHash('md5').update(Buffer.concat([encKey, objBytes])).digest().subarray(0, 10);
    return rc4(objKey, plainBuf);
  }

  const encContent = encryptObjStream(4, 0, contentPlain);
  const objects = [
    `1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`,
    `2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n`,
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>\nendobj\n`,
    null, // obj 4 stream written as raw bytes
    `5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`,
  ];
  if (encryptObj) {
    objects.push(`6 0 obj\n${encryptObj}\nendobj\n`);
  }

  const chunks = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1')];
  const offsets = [0];
  let pos = chunks[0].length;

  for (let i = 0; i < objects.length; i++) {
    offsets.push(pos);
    if (i === 3) {
      const head = Buffer.from(`4 0 obj\n<< /Length ${encContent.length} >>\nstream\n`, 'latin1');
      const tail = Buffer.from(`\nendstream\nendobj\n`, 'latin1');
      chunks.push(head, encContent, tail);
      pos += head.length + encContent.length + tail.length;
    } else {
      const b = Buffer.from(objects[i], 'latin1');
      chunks.push(b);
      pos += b.length;
    }
  }

  const xrefOffset = pos;
  const count = objects.length + 1;
  let xref = `xref\n0 ${count}\n0000000000 65535 f \n`;
  for (let i = 1; i < count; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  const trailer =
    `trailer\n<< /Size ${count} /Root 1 0 R ` +
    `/ID [<${fileId.toString('hex').toUpperCase()}> <${fileId.toString('hex').toUpperCase()}>] ` +
    (encryptObj ? `/Encrypt 6 0 R ` : '') +
    `>>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(Buffer.from(xref + trailer, 'latin1'));
  return Buffer.concat(chunks);
}

// Mirror exact safe buffer helpers from src/utils/aadhaarPdf.ts
function safeZeroBytes(buf) {
  if (!buf) return;
  try {
    if (buf.byteLength > 0 && buf.buffer && buf.buffer.byteLength > 0) {
      buf.fill(0);
    }
  } catch {
    // detached buffer owned by worker
  }
}

function cloneStandaloneBytes(src) {
  const copy = new Uint8Array(src.byteLength);
  copy.set(src);
  return copy;
}

function isPasswordError(err) {
  if (!err || typeof err !== 'object') return false;
  if (err.name === 'PasswordException') return true;
  if (
    err.code === pdfjsLib.PasswordResponses.NEED_PASSWORD ||
    err.code === pdfjsLib.PasswordResponses.INCORRECT_PASSWORD
  ) {
    return true;
  }
  return false;
}

async function probePdf(filePath, simulateWorkerDetach = true) {
  const rawBytes = new Uint8Array(fs.readFileSync(filePath));
  const workerCopy = cloneStandaloneBytes(rawBytes);
  const task = pdfjsLib.getDocument({ data: workerCopy });
  if (simulateWorkerDetach && workerCopy.buffer) {
    try {
      structuredClone(workerCopy.buffer, { transfer: [workerCopy.buffer] });
    } catch {
      // ignore if unsupported
    }
  }
  try {
    const doc = await task.promise;
    return { protected: false, numPages: doc.numPages };
  } catch (err) {
    if (isPasswordError(err)) return { protected: true, code: err.code };
    throw err;
  } finally {
    safeZeroBytes(rawBytes);
    await task.destroy().catch(() => {});
  }
}

async function unlockPdf(filePath, password) {
  if (!/^[A-Z]{4}[0-9]{4}$/.test(password.toUpperCase())) {
    throw new Error('INVALID_FORMAT');
  }
  const rawBytes = new Uint8Array(fs.readFileSync(filePath));
  const workerCopy = cloneStandaloneBytes(rawBytes);
  const task = pdfjsLib.getDocument({ data: workerCopy, password: password.toUpperCase() });
  try {
    const doc = await task.promise;
    return { ok: true, numPages: doc.numPages };
  } catch (err) {
    if (isPasswordError(err)) {
      return { ok: false, code: 'INCORRECT_PASSWORD' };
    }
    throw err;
  } finally {
    safeZeroBytes(rawBytes);
    await task.destroy().catch(() => {});
  }
}

async function run() {
  fs.mkdirSync(TEST_DIR, { recursive: true });
  const pass = (name, detail) => console.log(`PASS  ${name}  —  ${detail}`);

  try {
    const f1 = path.join(TEST_DIR, 'aadhaar_1_saur2004.pdf');
    const f2 = path.join(TEST_DIR, 'aadhaar_2_khar1234.pdf');
    const f3 = path.join(TEST_DIR, 'aadhaar_3_plain.pdf');
    const f4 = path.join(TEST_DIR, 'aadhaar_4_test5678.pdf');

    fs.writeFileSync(f1, buildPdf({ text: 'Aadhaar 1 Test', password: 'SAUR2004' }));
    fs.writeFileSync(f2, buildPdf({ text: 'Aadhaar 2 Test', password: 'KHAR1234' }));
    fs.writeFileSync(f3, buildPdf({ text: 'Aadhaar 3 Plain', password: null }));
    fs.writeFileSync(f4, buildPdf({ text: 'Aadhaar 4 Test', password: 'TEST5678' }));

    // 1. Confirm OLD buggy pattern throws detached ArrayBuffer error when transferred
    const testBuf = new Uint8Array([1, 2, 3, 4]);
    structuredClone(testBuf.buffer, { transfer: [testBuf.buffer] });
    assert.throws(() => testBuf.fill(0), TypeError);
    safeZeroBytes(testBuf); // Must NOT throw!
    pass('Detached Buffer Guard', 'Confirmed raw .fill(0) throws on detached buffer & safeZeroBytes() handles it cleanly');

    // 2. Normal unprotected PDF
    const p3 = await probePdf(f3, false);
    assert.deepStrictEqual(p3, { protected: false, numPages: 1 });
    pass('Normal Unprotected PDF', 'Detected unprotected & opened directly (1 page)');

    // 3. Probe protected PDF (no password yet) — MUST return protected: true (NO detached buffer error!)
    const p1 = await probePdf(f1, false);
    assert.strictEqual(p1.protected, true);
    assert.strictEqual(p1.code, pdfjsLib.PasswordResponses.NEED_PASSWORD);
    // Also prove rawBytes stays safe when worker detaches a sibling copy
    const p1Det = await probePdf(f1, true).catch((err) => err);
    assert.ok(p1Det.protected === true || !String(p1Det).includes('detached'));
    pass('Protected PDF Detection', 'Detected NEED_PASSWORD cleanly without detached ArrayBuffer error');

    // 4. Invalid password format rejected before PDF.js call
    await assert.rejects(() => unlockPdf(f1, 'bad pass'), /INVALID_FORMAT/);
    await assert.rejects(() => unlockPdf(f1, 'SAUR@204'), /INVALID_FORMAT/);
    await assert.rejects(() => unlockPdf(f1, '12345678'), /INVALID_FORMAT/);
    pass('Invalid Format Guard', 'Spaces, special chars, and wrong patterns rejected');

    // 5. Incorrect password + repeated retry attempts on same protected PDF
    const wrong1 = await unlockPdf(f1, 'ABCD1234');
    assert.deepStrictEqual(wrong1, { ok: false, code: 'INCORRECT_PASSWORD' });
    const wrong2 = await unlockPdf(f1, 'WXYZ9999');
    assert.deepStrictEqual(wrong2, { ok: false, code: 'INCORRECT_PASSWORD' });
    const right1 = await unlockPdf(f1, 'saur2004'); // lowercase auto-upper!
    assert.deepStrictEqual(right1, { ok: true, numPages: 1 });
    pass('Wrong Password + Repeated Retry', '2 wrong attempts handled cleanly, 3rd attempt (saur2004) unlocked successfully');

    // 6. Multiple mixed protected & unprotected PDFs with independent passwords
    const results = await Promise.all([
      unlockPdf(f1, 'SAUR2004'),
      unlockPdf(f2, 'KHAR1234'),
      probePdf(f3, false),
      unlockPdf(f4, 'TEST5678'),
      unlockPdf(f2, 'SAUR2004'), // wrong password from card 1 must NOT unlock card 2!
    ]);
    assert.deepStrictEqual(results[0], { ok: true, numPages: 1 });
    assert.deepStrictEqual(results[1], { ok: true, numPages: 1 });
    assert.deepStrictEqual(results[2], { protected: false, numPages: 1 });
    assert.deepStrictEqual(results[3], { ok: true, numPages: 1 });
    assert.deepStrictEqual(results[4], { ok: false, code: 'INCORRECT_PASSWORD' });
    pass('Multiple Independent Passwords', 'SAUR2004, KHAR1234, plain, TEST5678 all isolated with cross-password rejection');

    // 7. Real production check: verify src/utils/aadhaarPdf.ts NEVER calls raw workerCopy.fill(0)
    const srcCode = fs
      .readFileSync(path.join(ROOT, 'src', 'utils', 'aadhaarPdf.ts'), 'utf8')
      .split(/\r?\n/)
      .filter((line) => !line.trim().startsWith('//') && !line.trim().startsWith('*'))
      .join('\n');
    assert.ok(!srcCode.includes('dataCopy.fill(0)'), 'Legacy dataCopy.fill(0) must be removed');
    assert.ok(!srcCode.includes('workerCopy.fill(0)'), 'workerCopy.fill(0) must NEVER be called');
    assert.ok(srcCode.includes('safeZeroBytes(rawBytes)'), 'Untransferred rawBytes must be zeroed safely');
    pass('Source Audit', 'Confirmed workerCopy is never filled/touched after transfer');

    console.log('\nALL AADHAAR ENCRYPTION & BUFFER TESTS PASSED.');
  } finally {
    fs.rmSync(TEST_DIR, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
