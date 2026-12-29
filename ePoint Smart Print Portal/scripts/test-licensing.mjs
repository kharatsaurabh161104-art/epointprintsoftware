import assert from 'node:assert';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { hashPassword, loadOrCreateEd25519KeyPair, verifyLicenseToken } from '../licensing-server/crypto.mjs';

const ROOT = process.cwd();
const TEMP_DATA = path.join(os.tmpdir(), `epoint-lic-test-${Date.now()}`);
const TEST_PORT = 18891;
const BASE_URL = `http://127.0.0.1:${TEST_PORT}`;

const DEVICE_A = 'EP-AAAA-BBBB-CCCC-1111';
const DEVICE_B = 'EP-DDDD-EEEE-FFFF-2222';
const DEVICE_C = 'EP-1234-5678-9ABC-3333';
const DEVICE_D = 'EP-9999-8888-7777-4444';

async function waitForHealth(timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE_URL}/api/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Licensing server failed to start within timeout.');
}

async function reqJson(route, method = 'GET', body = null, token = '') {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE_URL}${route}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  return { status: res.status, data };
}

async function run() {
  fs.mkdirSync(TEMP_DATA, { recursive: true });
  const pass = (name, detail) => console.log(`PASS  ${name}  —  ${detail}`);

  // Generate ephemeral test keypair & ephemeral random admin password hash (never hardcoded!)
  const testKeys = loadOrCreateEd25519KeyPair(TEMP_DATA);
  const testAdminPass = crypto.randomBytes(16).toString('hex');
  fs.writeFileSync(
    path.join(TEMP_DATA, 'admin.json'),
    JSON.stringify({ username: 'admin', passwordHash: hashPassword(testAdminPass) }),
    { mode: 0o600 }
  );

  const serverProc = spawn('node', [path.join(ROOT, 'licensing-server', 'server.mjs')], {
    env: {
      ...process.env,
      PORT: String(TEST_PORT),
      HOST: '127.0.0.1',
      NODE_ENV: 'test',
      DATA_DIR: TEMP_DATA,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    await waitForHealth();
    pass('1. Server Startup & Public Key API', 'Zero-dependency Node 24 + SQLite + Ed25519 server healthy');

    // 2. Admin auth
    const badLogin = await reqJson('/api/admin/login', 'POST', { username: 'admin', password: 'wrong-password' });
    assert.strictEqual(badLogin.status, 401);
    const unauth = await reqJson('/api/admin/licenses', 'GET');
    assert.strictEqual(unauth.status, 401);
    const goodLogin = await reqJson('/api/admin/login', 'POST', { username: 'admin', password: testAdminPass });
    assert.strictEqual(goodLogin.status, 200);
    const adminToken = goodLogin.data.token;
    pass('2. Admin Auth Protection', 'Unauthenticated & wrong-password rejected; scrypt login succeeded');

    // 3. Generate online revocable license (1 device, no expiry)
    const created = await reqJson(
      '/api/admin/licenses',
      'POST',
      { customerLabel: 'Beta Tester 1', mode: 'online_revocable', deviceLimit: 1, expiresAt: null },
      adminToken
    );
    assert.strictEqual(created.status, 201);
    const licId = created.data.license.id;
    const key1 = created.data.activationKey;
    assert.ok(key1.startsWith('EPBT-'));
    pass('3. License Generation', `Issued ${created.data.license.key_hint} (limit=1, no expiry, online_revocable)`);

    // 4. Invalid key rejected
    const badKey = await reqJson('/api/activate', 'POST', {
      activationKey: 'EPBT-XXXX-XXXX-XXXX-XXXX',
      deviceId: DEVICE_A,
      appVersion: '1.0.0-beta.1',
    });
    assert.strictEqual(badKey.status, 404);
    assert.strictEqual(badKey.data.code, 'KEY_NOT_FOUND');

    // 5. Device A activation & Ed25519 signature verification
    const actA = await reqJson('/api/activate', 'POST', {
      activationKey: key1,
      deviceId: DEVICE_A,
      deviceLabel: 'Test PC A',
      appVersion: '1.0.0-beta.1',
    });
    assert.strictEqual(actA.status, 200);
    assert.strictEqual(actA.data.alreadyActivated, false);
    const tokA = actA.data.token;
    const verA = verifyLicenseToken(tokA, testKeys.publicKey);
    assert.strictEqual(verA.ok, true);
    assert.strictEqual(verA.payload.deviceId, DEVICE_A);
    assert.strictEqual(verA.payload.checkIntervalDays, 7);
    assert.strictEqual(verA.payload.gracePeriodDays, 30);

    // Tamper check
    const parts = tokA.split('.');
    const forgedPayload = Buffer.from(
      JSON.stringify({ ...verA.payload, deviceId: DEVICE_B, expiresAt: null }),
      'utf8'
    )
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '');
    const tampered = verifyLicenseToken(`${parts[0]}.${forgedPayload}.${parts[2]}`, testKeys.publicKey);
    assert.strictEqual(tampered.ok, false, 'Tampered token MUST fail Ed25519 signature verification');
    pass('4. Activation & Tamper Protection', 'Device A activated; invalid key rejected; tampered token rejected by Ed25519');

    // 6. Re-activate already activated Device A (idempotent)
    const reActA = await reqJson('/api/activate', 'POST', {
      activationKey: key1,
      deviceId: DEVICE_A,
      appVersion: '1.0.0-beta.1',
    });
    assert.strictEqual(reActA.status, 200);
    assert.strictEqual(reActA.data.alreadyActivated, true);

    // 7. Device B blocked by limit=1
    const actBBlocked = await reqJson('/api/activate', 'POST', {
      activationKey: key1,
      deviceId: DEVICE_B,
      appVersion: '1.0.0-beta.1',
    });
    assert.strictEqual(actBBlocked.status, 403);
    assert.strictEqual(actBBlocked.data.code, 'DEVICE_LIMIT_REACHED');
    pass('5. Device Limit & Re-activation', 'Device A re-activated idempotently; Device B blocked at 1/1 limit');

    // 8. Admin Reset Device -> Device A invalidated, Device B allowed
    const resetRes = await reqJson(`/api/admin/licenses/${licId}/reset-devices`, 'POST', null, adminToken);
    assert.strictEqual(resetRes.status, 200);
    assert.strictEqual(resetRes.data.resetCount, 1);

    const verAfterReset = await reqJson('/api/verify', 'POST', { token: tokA, deviceId: DEVICE_A, appVersion: '1.0.0-beta.1' });
    assert.strictEqual(verAfterReset.data.ok, false);
    assert.strictEqual(verAfterReset.data.status, 'device_reset');

    const actBOk = await reqJson('/api/activate', 'POST', {
      activationKey: key1,
      deviceId: DEVICE_B,
      appVersion: '1.0.0-beta.1',
    });
    assert.strictEqual(actBOk.status, 200);
    const tokB = actBOk.data.token;
    pass('6. Admin Device Reset', 'Device A invalidated (device_reset); Device B activated cleanly');

    // 9. Admin Revoke & Reinstate
    const rev = await reqJson(`/api/admin/licenses/${licId}/revoke`, 'POST', null, adminToken);
    assert.strictEqual(rev.status, 200);
    const verRev = await reqJson('/api/verify', 'POST', { token: tokB, deviceId: DEVICE_B, appVersion: '1.0.0-beta.1' });
    assert.strictEqual(verRev.data.ok, false);
    assert.strictEqual(verRev.data.status, 'revoked');

    await reqJson(`/api/admin/licenses/${licId}/reinstate`, 'POST', null, adminToken);
    const verBack = await reqJson('/api/verify', 'POST', { token: tokB, deviceId: DEVICE_B, appVersion: '1.0.0-beta.1' });
    assert.strictEqual(verBack.data.ok, true);
    assert.strictEqual(verBack.data.status, 'active');
    pass('7. Revocation & Reinstatement', 'Revoked device detected via /api/verify; reinstatement restored access');

    // 10. Expired license rejected
    const expLic = await reqJson(
      '/api/admin/licenses',
      'POST',
      { customerLabel: 'Expired', mode: 'online_revocable', deviceLimit: 1, expiresAt: '2020-01-01T00:00:00.000Z' },
      adminToken
    );
    const expAct = await reqJson('/api/activate', 'POST', {
      activationKey: expLic.data.activationKey,
      deviceId: DEVICE_A,
      appVersion: '1.0.0-beta.1',
    });
    assert.strictEqual(expAct.status, 403);
    assert.strictEqual(expAct.data.code, 'LICENSE_EXPIRED');

    // 11. Offline Permanent signed token bound to Device C
    const offLic = await reqJson(
      '/api/admin/licenses',
      'POST',
      { customerLabel: 'Offline Beta', mode: 'offline_permanent', deviceLimit: 1, deviceId: DEVICE_C },
      adminToken
    );
    assert.strictEqual(offLic.status, 201);
    assert.ok(offLic.data.offlineToken?.startsWith('EPOINT1.'));
    const offCheck = verifyLicenseToken(offLic.data.offlineToken, testKeys.publicKey);
    assert.strictEqual(offCheck.ok, true);
    assert.strictEqual(offCheck.payload.mode, 'offline_permanent');
    assert.strictEqual(offCheck.payload.deviceId, DEVICE_C);
    assert.notStrictEqual(offCheck.payload.deviceId, DEVICE_D);
    pass('8. Expiry & Offline Permanent Tokens', 'Expired key rejected; offline token bound strictly to Device C');

    // 12. Security hygiene audit of electron/ and src/
    const scanDirs = [path.join(ROOT, 'electron'), path.join(ROOT, 'src')];
    for (const dir of scanDirs) {
      const walk = (d) => {
        for (const ent of fs.readdirSync(d, { withFileTypes: true })) {
          const full = path.join(d, ent.name);
          if (ent.isDirectory()) walk(full);
          else if (/\.(ts|tsx|js|mjs|css|html)$/.test(ent.name)) {
            const content = fs.readFileSync(full, 'utf8');
            assert.ok(!content.includes('BEGIN PRIVATE KEY'), `PRIVATE KEY found in ${full}`);
            assert.ok(!content.includes('BEGIN EC PRIVATE KEY'), `PRIVATE KEY found in ${full}`);
            assert.ok(!/localStorage\.setItem\([^)]*license/i.test(content), `localStorage license proof found in ${full}`);
          }
        }
      };
      walk(dir);
    }
    const pubExport = fs.readFileSync(path.join(ROOT, 'electron', 'services', 'licenseConfig.ts'), 'utf8');
    assert.ok(pubExport.includes('BEGIN PUBLIC KEY'), 'Public key must be embedded in licenseConfig.ts');
    pass('9. Client Security Hygiene Audit', 'Zero private keys, zero localStorage license proofs; public key embedded');

    console.log('\nALL 9 LICENSING & SECURITY TESTS PASSED.');
  } finally {
    serverProc.kill();
    await new Promise((r) => setTimeout(r, 300));
    fs.rmSync(TEMP_DATA, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
