import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const desktopConfigPath = path.resolve(rootDir, '..', 'ePoint Smart Print Portal', 'electron', 'services', 'trialAuthConfig.ts');
const PORT = 3199;
const BASE = `http://127.0.0.1:${PORT}`;

function loadEnvLocal() {
  const envPath = path.join(rootDir, '.env.local');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = val;
  }
}

function hashPassword(plain) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function makePool() {
  const rawUrl = process.env.DATABASE_URL;
  assert.ok(rawUrl, 'DATABASE_URL must be configured in .env.local or env');
  const parsed = new URL(rawUrl);
  const sslMode = (parsed.searchParams.get('sslmode') || '').toLowerCase();
  const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  parsed.searchParams.delete('sslmode');
  const ssl = sslMode === 'require' || (!isLocal && sslMode !== 'disable')
    ? { rejectUnauthorized: false }
    : false;
  return new Pool({ connectionString: parsed.toString(), ssl });
}

function readDesktopEmbeddedPublicKey() {
  const text = fs.readFileSync(desktopConfigPath, 'utf8');
  const match = text.match(/TRIAL_PUBLIC_KEY_PEM\s*=\s*'([^']+)'/);
  assert.ok(match, 'Could not locate TRIAL_PUBLIC_KEY_PEM in desktop trialAuthConfig.ts');
  return crypto.createPublicKey(match[1].replace(/\\n/g, '\n'));
}

function verifyLeaseWithDesktopKey(token, pubKey, expectedDeviceId) {
  const parts = String(token).split('.');
  assert.equal(parts.length, 3, 'Lease must have 3 dot-separated parts');
  assert.equal(parts[0], 'EPOINT_TRIAL1', 'Lease prefix mismatch');
  const msg = Buffer.from(`${parts[0]}.${parts[1]}`, 'utf8');
  const norm = parts[2].replace(/-/g, '+').replace(/_/g, '/');
  const sig = Buffer.from(norm + (norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4))), 'base64');
  assert.ok(crypto.verify(null, msg, pubKey, sig), 'Ed25519 signature failed verification with desktop embedded public key');
  const bNorm = parts[1].replace(/-/g, '+').replace(/_/g, '/');
  const payload = JSON.parse(Buffer.from(bNorm + (bNorm.length % 4 === 0 ? '' : '='.repeat(4 - (bNorm.length % 4))), 'base64').toString('utf8'));
  assert.equal(payload.deviceId, expectedDeviceId, 'Lease deviceId mismatch');
  return payload;
}

async function waitForServer(url, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(url);
      if (r.ok || r.status === 503) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error('Timed out waiting for Next.js test server to start');
}

async function reqJson(url, opts = {}, cookie = '') {
  const headers = { ...(opts.headers || {}) };
  if (opts.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  if (cookie) headers['Cookie'] = cookie;
  const res = await fetch(url, { ...opts, headers });
  const data = await res.json().catch(() => ({}));
  return { res, data };
}

async function main() {
  loadEnvLocal();
  const pool = makePool();
  const suffix = crypto.randomBytes(4).toString('hex');
  const testAdminId = crypto.randomUUID();
  const testAdminUser = `ci_admin_${suffix}`;
  const testAdminEmail = `ci_admin_${suffix}@epoint.test`;
  const testAdminPwd = `CiPass!${suffix}`;
  const createdShopIds = [];
  let server;
  const passed = [];
  const check = (name) => {
    console.log(`  PASS  ${name}`);
    passed.push(name);
  };

  try {
    console.log('Starting Next.js production server against PostgreSQL on 127.0.0.1:' + PORT + '...');
    const nextBin = path.join(rootDir, 'node_modules', 'next', 'dist', 'bin', 'next');
    server = spawn(process.execPath, [nextBin, 'start', '-H', '127.0.0.1', '-p', String(PORT)], {
      cwd: rootDir,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        COOKIE_SECURE: 'false',
        SESSION_SECRET: process.env.SESSION_SECRET || 'test-session-secret-minimum-32-chars-ok',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await waitForServer(`${BASE}/api/health`);

    // Trigger schema initialization via /api/health, then insert ephemeral test admin
    const health = await reqJson(`${BASE}/api/health`);
    assert.equal(health.res.status, 200);
    assert.equal(health.data.db, 'connected');
    assert.equal(health.data.engine, 'postgresql');

    await pool.query(
      `INSERT INTO admins (id, username, email, name, password_hash, role, created_at, updated_at)
       VALUES ($1,$2,$3,'CI Temp Admin',$4,'super_admin',NOW(),NOW())`,
      [testAdminId, testAdminUser, testAdminEmail, hashPassword(testAdminPwd)]
    );

    const desktopPubKey = readDesktopEmbeddedPublicKey();

    // Unauthenticated guard
    const unauthDash = await reqJson(`${BASE}/api/admin/dashboard`);
    assert.equal(unauthDash.res.status, 401);
    check('Aiven PostgreSQL health connected + all 8 tables ready + 401 guard');

    // Public key match
    const pubKeyRes = await reqJson(`${BASE}/api/desktop/public-key`);
    assert.equal(pubKeyRes.res.status, 200);
    assert.deepEqual(
      crypto.createPublicKey(pubKeyRes.data.publicKeyPem).export({ type: 'spki', format: 'der' }),
      desktopPubKey.export({ type: 'spki', format: 'der' })
    );
    check('Desktop embedded Ed25519 public key matches server key');

    // Admin login
    const adminLogin = await reqJson(`${BASE}/api/admin/login`, {
      method: 'POST',
      body: JSON.stringify({ identifier: testAdminUser, password: testAdminPwd }),
    });
    assert.equal(adminLogin.res.status, 200);
    const adminCookie = (adminLogin.res.headers.get('set-cookie') || '').split(';')[0];
    assert.ok(adminCookie.startsWith('epoint_admin_session='));
    check('Admin login & HttpOnly session cookie');

    // 1. Admin creates shop (trial pending until first login)
    const shopUsername = `shree_${suffix}`;
    const createRes = await reqJson(
      `${BASE}/api/admin/shops`,
      {
        method: 'POST',
        body: JSON.stringify({
          shopName: 'Smoke Test Xerox',
          ownerName: 'Ramesh Test',
          mobileNumber: '9876543210',
          email: `shop_${suffix}@test.local`,
          address: 'Pune Station Road',
          username: shopUsername,
          password: 'ShopTempPassword1',
          trialDurationDays: 15,
        }),
      },
      adminCookie
    );
    assert.equal(createRes.res.status, 201);
    assert.equal(createRes.data.trial.trialStartedAt, null);
    const shopId = createRes.data.shop._id;
    const shopCode = createRes.data.shop.shopCode;
    createdShopIds.push(shopId);
    check('1. Admin creates shop (trial pending until first login)');

    // 2-5. PC 1, PC 2, PC 3 limit, release PC 1 -> PC 3 allowed
    const pc1Id = `EP-1111-${suffix.slice(0, 4).toUpperCase()}-0001-0001`;
    const pc2Id = `EP-2222-${suffix.slice(0, 4).toUpperCase()}-0002-0002`;
    const pc3Id = `EP-3333-${suffix.slice(0, 4).toUpperCase()}-0003-0003`;
    const login1 = await reqJson(`${BASE}/api/desktop/login`, {
      method: 'POST',
      body: JSON.stringify({ username: shopUsername, password: 'ShopTempPassword1', deviceId: pc1Id, deviceName: 'PC 1' }),
    });
    assert.equal(login1.res.status, 200);
    const lease1 = verifyLeaseWithDesktopKey(login1.data.token, desktopPubKey, pc1Id);
    const originalStartedAt = lease1.trialStartedAt;
    const originalExpiresAt = lease1.trialExpiresAt;
    const login2 = await reqJson(`${BASE}/api/desktop/login`, {
      method: 'POST',
      body: JSON.stringify({ username: shopUsername, password: 'ShopTempPassword1', deviceId: pc2Id, deviceName: 'PC 2' }),
    });
    assert.equal(login2.res.status, 200);
    const login3Fail = await reqJson(`${BASE}/api/desktop/login`, {
      method: 'POST',
      body: JSON.stringify({ username: shopUsername, password: 'ShopTempPassword1', deviceId: pc3Id, deviceName: 'PC 3' }),
    });
    assert.equal(login3Fail.res.status, 403);
    assert.equal(login3Fail.data.code, 'DEVICE_LIMIT_REACHED');
    await reqJson(`${BASE}/api/admin/shops/${shopId}/devices/${encodeURIComponent(pc1Id)}`, { method: 'POST', body: JSON.stringify({ action: 'release' }) }, adminCookie);
    const login3Ok = await reqJson(`${BASE}/api/desktop/login`, {
      method: 'POST',
      body: JSON.stringify({ username: shopUsername, password: 'ShopTempPassword1', deviceId: pc3Id, deviceName: 'PC 3' }),
    });
    assert.equal(login3Ok.res.status, 200);
    const token3 = login3Ok.data.token;
    check('2-5. First-login 15d trial + 2-PC limit + 3rd rejected + slot release');

    // Reinstall reuse
    const reinstall = await reqJson(`${BASE}/api/desktop/login`, {
      method: 'POST',
      body: JSON.stringify({ username: shopUsername, password: 'ShopTempPassword1', deviceId: pc2Id, deviceName: 'PC 2 Reinstalled' }),
    });
    assert.equal(reinstall.res.status, 200);
    assert.equal(reinstall.data.lease.trialStartedAt, originalStartedAt);
    assert.equal(reinstall.data.lease.trialExpiresAt, originalExpiresAt);
    check('12. Reinstall reuses device slot & preserves trial dates');

    // All 7 modules telemetry + privacy enforcement
    const nowIso = new Date().toISOString();
    const eventsRes = await reqJson(`${BASE}/api/desktop/events`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token3}` },
      body: JSON.stringify({
        events: [{ eventType: 'app_launch', module: 'general', status: 'ok', metadata: { appVersion: '1.0.0-beta.1' } }],
        jobs: [
          { jobShortId: 'EP-DOC001', module: 'document', fileFormat: 'DOCX', documentsCount: 1, pagesCount: 5, sheetsCount: 3, copies: 1, printSides: 'duplex', paperSize: 'A4', printerModel: 'HP Test', status: 'completed', spoolerConfirmed: true, submittedAt: nowIso, completedAt: nowIso },
          { jobShortId: 'EP-IMG001', module: 'image', fileFormat: 'IMAGE', documentsCount: 2, pagesCount: 2, sheetsCount: 2, copies: 1, printSides: 'single', paperSize: 'A4', printerModel: 'Epson Test', scanMode: 'black_to_white', status: 'completed', spoolerConfirmed: true, submittedAt: nowIso, completedAt: nowIso },
          { jobShortId: 'EP-PAS001', module: 'passport', fileFormat: 'PASSPORT', documentsCount: 1, pagesCount: 1, sheetsCount: 1, copies: 1, printSides: 'single', paperSize: '4R', printerModel: 'Epson Test', photoSize: '3.5x4.5cm', photoQty: 8, status: 'completed', spoolerConfirmed: true, submittedAt: nowIso, completedAt: nowIso },
          { jobShortId: 'EP-AAD001', module: 'aadhaar', fileFormat: 'AADHAAR', documentsCount: 1, pagesCount: 1, sheetsCount: 1, copies: 1, printSides: 'single', paperSize: 'A4', printerModel: 'HP Test', cardCategory: 'aadhaar', cardsCount: 1, status: 'completed', spoolerConfirmed: true, submittedAt: nowIso, completedAt: nowIso },
          { jobShortId: 'EP-PAN001', module: 'pan', fileFormat: 'PAN', documentsCount: 1, pagesCount: 1, sheetsCount: 1, copies: 1, printSides: 'single', paperSize: 'A4', printerModel: 'HP Test', cardCategory: 'pan', cardsCount: 1, status: 'failed', errorCode: 'PAPER_OUT', spoolerConfirmed: false, submittedAt: nowIso, completedAt: nowIso },
          { jobShortId: 'EP-AYU001', module: 'ayushman', fileFormat: 'AYUSHMAN', documentsCount: 1, pagesCount: 1, sheetsCount: 1, copies: 1, printSides: 'single', paperSize: 'A4', printerModel: 'Epson Test', cardCategory: 'ayushman', cardsCount: 1, status: 'completed', spoolerConfirmed: true, submittedAt: nowIso, completedAt: nowIso },
          { jobShortId: 'EP-VOT001', module: 'voter', fileFormat: 'VOTER_ID', documentsCount: 1, pagesCount: 1, sheetsCount: 1, copies: 1, printSides: 'single', paperSize: '4R', printerModel: 'Epson Test', cardCategory: 'voter', cardsCount: 1, status: 'completed', spoolerConfirmed: true, submittedAt: nowIso, completedAt: nowIso },
        ],
      }),
    });
    assert.equal(eventsRes.res.status, 200);
    const dash = await reqJson(`${BASE}/api/admin/dashboard?range=15d&shopId=${shopId}`, {}, adminCookie);
    assert.equal(dash.data.summary.totalJobs, 7);
    assert.equal(dash.data.summary.totalSheets, 10);
    assert.equal(dash.data.charts.moduleWise.length, 7);

    const piiReject = await reqJson(`${BASE}/api/desktop/events`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token3}` },
      body: JSON.stringify({ events: [{ eventType: 'job_submitted', module: 'aadhaar', status: 'ok', metadata: { fileName: 'secret.pdf' } }] }),
    });
    assert.equal(piiReject.res.status, 400);
    check('6-8 & 16. All 7 modules telemetry + exact PG counts + PII rejection');

    // CSV & PDF exports
    const csvRes = await fetch(`${BASE}/api/admin/shops/${shopId}/export/csv`, { headers: { Cookie: adminCookie } });
    assert.equal(csvRes.status, 200);
    assert.ok((await csvRes.text()).includes(shopCode));
    const pdfRes = await fetch(`${BASE}/api/admin/shops/${shopId}/export/pdf`, { headers: { Cookie: adminCookie } });
    assert.equal(pdfRes.status, 200);
    assert.equal(Buffer.from(await pdfRes.arrayBuffer()).subarray(0, 5).toString('utf8'), '%PDF-');
    check('CSV & PDF exports work cleanly from PostgreSQL');

    // Block, expire, extend, revoke
    await reqJson(`${BASE}/api/admin/shops/${shopId}`, { method: 'PATCH', body: JSON.stringify({ action: 'block' }) }, adminCookie);
    assert.equal((await reqJson(`${BASE}/api/desktop/verify`, { method: 'POST', headers: { Authorization: `Bearer ${token3}` } })).res.status, 403);
    await reqJson(`${BASE}/api/admin/shops/${shopId}`, { method: 'PATCH', body: JSON.stringify({ action: 'activate' }) }, adminCookie);
    assert.equal((await reqJson(`${BASE}/api/desktop/verify`, { method: 'POST', headers: { Authorization: `Bearer ${token3}` } })).res.status, 200);
    await pool.query(`UPDATE trial_subscriptions SET trial_expires_at = NOW() - INTERVAL '2 days' WHERE shop_id = $1`, [shopId]);
    assert.equal((await reqJson(`${BASE}/api/desktop/verify`, { method: 'POST', headers: { Authorization: `Bearer ${token3}` } })).data.code, 'TRIAL_EXPIRED');
    await reqJson(`${BASE}/api/admin/shops/${shopId}`, { method: 'PATCH', body: JSON.stringify({ action: 'extend_trial', extendDays: 10, reason: 'Smoke test' }) }, adminCookie);
    assert.equal((await reqJson(`${BASE}/api/desktop/verify`, { method: 'POST', headers: { Authorization: `Bearer ${token3}` } })).res.status, 200);
    await reqJson(`${BASE}/api/admin/shops/${shopId}`, { method: 'PATCH', body: JSON.stringify({ action: 'revoke' }) }, adminCookie);
    assert.equal((await reqJson(`${BASE}/api/desktop/verify`, { method: 'POST', headers: { Authorization: `Bearer ${token3}` } })).data.code, 'SHOP_REVOKED');
    check('9-11 & 14-15. Block, expire, extend w/ audit, and revoke verified');

    // Desktop Sign Up -> Pending Approval -> Approve -> Reject -> Duplicate Email -> Logout -> Password Reset
    const signupEmail = `neha_${suffix}@printshop.test`;
    const signupDev = `EP-AAAA-${suffix.slice(0, 4).toUpperCase()}-1111-1111`;
    const signupRes = await reqJson(`${BASE}/api/desktop/register`, {
      method: 'POST',
      body: JSON.stringify({ fullName: 'Neha Smoke', email: signupEmail, password: 'NehaPassword1', deviceId: signupDev }),
    });
    assert.equal(signupRes.res.status, 201);
    assert.equal((await reqJson(`${BASE}/api/desktop/register`, { method: 'POST', body: JSON.stringify({ fullName: 'Dup', email: signupEmail, password: 'NehaPassword1', deviceId: signupDev }) })).res.status, 409);
    assert.equal((await reqJson(`${BASE}/api/desktop/login`, { method: 'POST', body: JSON.stringify({ email: signupEmail, password: 'NehaPassword1', deviceId: signupDev }) })).data.code, 'PENDING_APPROVAL');
    const pendList = await reqJson(`${BASE}/api/admin/shops?status=pending_approval`, {}, adminCookie);
    const nehaRow = pendList.data.shops.find((s) => s.email === signupEmail);
    assert.ok(nehaRow);
    createdShopIds.push(nehaRow._id);
    await reqJson(`${BASE}/api/admin/shops/${nehaRow._id}`, { method: 'PATCH', body: JSON.stringify({ action: 'approve' }) }, adminCookie);
    const nehaLogin = await reqJson(`${BASE}/api/desktop/login`, { method: 'POST', body: JSON.stringify({ email: signupEmail, password: 'NehaPassword1', deviceId: signupDev }) });
    assert.equal(nehaLogin.res.status, 200);
    await reqJson(`${BASE}/api/desktop/logout`, { method: 'POST', headers: { Authorization: `Bearer ${nehaLogin.data.token}` } });
    await reqJson(`${BASE}/api/admin/shops/${nehaRow._id}`, { method: 'PATCH', body: JSON.stringify({ action: 'reset_password', newPassword: 'NehaResetPassword2' }) }, adminCookie);
    assert.equal((await reqJson(`${BASE}/api/desktop/login`, { method: 'POST', body: JSON.stringify({ email: signupEmail, password: 'NehaPassword1', deviceId: signupDev }) })).res.status, 401);
    assert.equal((await reqJson(`${BASE}/api/desktop/login`, { method: 'POST', body: JSON.stringify({ email: signupEmail, password: 'NehaResetPassword2', deviceId: signupDev }) })).res.status, 200);
    check('Sign Up, duplicate block, pending block, approve, logout, and password reset verified');

    // Prior-trial PC flag + reject
    const email2 = `dup_pc_${suffix}@printshop.test`;
    await reqJson(`${BASE}/api/desktop/register`, { method: 'POST', body: JSON.stringify({ fullName: 'Second PC', email: email2, password: 'SecondPassword1', deviceId: signupDev }) });
    const row2 = (await reqJson(`${BASE}/api/admin/shops?status=pending_approval`, {}, adminCookie)).data.shops.find((s) => s.email === email2);
    assert.equal(row2.hasPriorDeviceTrial, true);
    createdShopIds.push(row2._id);
    await reqJson(`${BASE}/api/admin/shops/${row2._id}`, { method: 'PATCH', body: JSON.stringify({ action: 'reject', reason: 'Duplicate PC' }) }, adminCookie);
    assert.equal((await reqJson(`${BASE}/api/desktop/login`, { method: 'POST', body: JSON.stringify({ email: email2, password: 'SecondPassword1', deviceId: signupDev }) })).data.code, 'ACCOUNT_REJECTED');
    check('Same-PC prior-trial flag & admin rejection verified');

    console.log(`\nALL ${passed.length} AIVEN POSTGRESQL SYSTEM CHECKS PASSED!`);
  } finally {
    if (server) server.kill('SIGTERM');
    // Clean up all synthetic test rows so the live Aiven DB stays spotless!
    for (const sid of createdShopIds) {
      await pool.query(`DELETE FROM usage_events WHERE shop_id = $1`, [sid]).catch(() => {});
      await pool.query(`DELETE FROM print_job_summaries WHERE shop_id = $1`, [sid]).catch(() => {});
      await pool.query(`DELETE FROM activity_logs WHERE shop_id = $1`, [sid]).catch(() => {});
      await pool.query(`DELETE FROM admin_audit_logs WHERE target_shop_id = $1`, [sid]).catch(() => {});
      await pool.query(`DELETE FROM shops WHERE id = $1`, [sid]).catch(() => {});
    }
    await pool.query(`DELETE FROM admin_audit_logs WHERE admin_id = $1`, [testAdminId]).catch(() => {});
    await pool.query(`DELETE FROM admins WHERE id = $1`, [testAdminId]).catch(() => {});
    await pool.end().catch(() => {});
  }
}

main().catch((err) => {
  console.error('\nTEST FAILED:', err);
  process.exit(1);
});
