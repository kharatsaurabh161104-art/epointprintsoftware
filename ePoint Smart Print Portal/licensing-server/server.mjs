import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  generateActivationKey,
  isValidDeviceId,
  keyHintFromKey,
  loadOrCreateEd25519KeyPair,
  normalizeActivationKey,
  normalizeDeviceId,
  randomId,
  sha256Hex,
  signLicenseToken,
  verifyLicenseToken,
  verifyPassword,
} from './crypto.mjs';
import { openLicenseDb } from './db.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number.parseInt(process.env.PORT || '8787', 10);
const HOST = process.env.HOST || '127.0.0.1';
const IS_PROD = process.env.NODE_ENV === 'production';
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const CHECK_DAYS = Math.max(1, Number.parseInt(process.env.CHECK_INTERVAL_DAYS || '7', 10));
const GRACE_DAYS = Math.max(CHECK_DAYS, Number.parseInt(process.env.GRACE_PERIOD_DAYS || '30', 10));
const PUBLIC_BASE_URL = (process.env.PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
const TLS_CERT_PATH = process.env.TLS_CERT_PATH || '';
const TLS_KEY_PATH = process.env.TLS_KEY_PATH || '';
const HAS_DIRECT_TLS = Boolean(TLS_CERT_PATH && TLS_KEY_PATH && fs.existsSync(TLS_CERT_PATH) && fs.existsSync(TLS_KEY_PATH));

const keys = loadOrCreateEd25519KeyPair(DATA_DIR);
const { db, writeAudit, createSession, validateSession, deleteSession } = openLicenseDb(DATA_DIR);

// Simple in-memory sliding-window rate limiter per IP
const rateBuckets = new Map();
function allowRate(ip, bucket, maxPerMin) {
  const k = `${bucket}:${ip}`;
  const now = Date.now();
  const cutoff = now - 60_000;
  const arr = (rateBuckets.get(k) || []).filter((t) => t > cutoff);
  if (arr.length >= maxPerMin) {
    rateBuckets.set(k, arr);
    return false;
  }
  arr.push(now);
  rateBuckets.set(k, arr);
  return true;
}

function loadAdminRecord() {
  if (process.env.ADMIN_USERNAME && process.env.ADMIN_PASSWORD_HASH) {
    return { username: process.env.ADMIN_USERNAME, passwordHash: process.env.ADMIN_PASSWORD_HASH };
  }
  const p = path.join(DATA_DIR, 'admin.json');
  if (!fs.existsSync(p)) return null;
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
}

function getClientIp(req) {
  if (TRUST_PROXY) {
    const fwd = req.headers['x-forwarded-for'];
    if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function isSecureRequest(req) {
  if (req.socket.encrypted) return true;
  if (TRUST_PROXY && req.headers['x-forwarded-proto'] === 'https') return true;
  const host = String(req.headers.host || '').toLowerCase();
  return host.startsWith('127.0.0.1') || host.startsWith('localhost');
}

function parseCookies(req) {
  const raw = req.headers.cookie || '';
  const map = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0) map[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return map;
}

function getAdminToken(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  const cookies = parseCookies(req);
  return cookies.ep_lic_session || '';
}

function sendJson(res, status, body, extraHeaders = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(payload);
}

async function readJsonBody(req, maxBytes = 64 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) throw new Error('Request payload too large.');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

function issueSignedTokenFor(licenseRow, deviceId) {
  const now = new Date();
  const nextCheckAt = new Date(now.getTime() + licenseRow.check_interval_days * 86400 * 1000).toISOString();
  const payload = {
    v: 1,
    jti: randomId(12),
    lid: licenseRow.id,
    keyHint: licenseRow.key_hint,
    type: licenseRow.license_type,
    mode: licenseRow.mode,
    deviceId,
    deviceLimit: licenseRow.device_limit,
    customerLabel: licenseRow.customer_label,
    issuedAt: now.toISOString(),
    expiresAt: licenseRow.expires_at || null,
    checkIntervalDays: licenseRow.check_interval_days,
    gracePeriodDays: licenseRow.grace_period_days,
    nextCheckAt: licenseRow.mode === 'offline_permanent' ? null : nextCheckAt,
    serverUrl: PUBLIC_BASE_URL || undefined,
  };
  return { token: signLicenseToken(payload, keys.privateKey), payload };
}

function isLicenseExpired(row) {
  if (!row.expires_at) return false;
  return new Date(row.expires_at).getTime() <= Date.now();
}

const adminHtmlPath = path.join(__dirname, 'admin.html');
const logoCandidates = [
  path.join(__dirname, 'logo.png'),
  path.join(__dirname, '..', 'assets', 'logo.png'),
];

const serverHandler = async (req, res) => {
  const ip = getClientIp(req);
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;
  const method = (req.method || 'GET').toUpperCase();

  try {
    // Public static assets for admin dashboard
    if (method === 'GET' && (pathname === '/' || pathname === '/admin')) {
      const html = fs.readFileSync(adminHtmlPath, 'utf8');
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data:;",
      });
      res.end(html);
      return;
    }

    if (method === 'GET' && pathname === '/logo.png') {
      const found = logoCandidates.find((p) => fs.existsSync(p));
      if (!found) {
        res.writeHead(404);
        res.end();
        return;
      }
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' });
      res.end(fs.readFileSync(found));
      return;
    }

    if (method === 'GET' && pathname === '/api/health') {
      sendJson(res, 200, { ok: true, service: 'epoint-licensing-server', time: new Date().toISOString() });
      return;
    }

    if (method === 'GET' && pathname === '/api/public-key') {
      sendJson(res, 200, { ok: true, algorithm: 'Ed25519', publicKeyPem: keys.publicKeyPem });
      return;
    }

    // Enforce HTTPS for sensitive endpoints in production (localhost allowed for dev/testing)
    if (IS_PROD && pathname.startsWith('/api/') && !isSecureRequest(req)) {
      sendJson(res, 426, { ok: false, error: 'HTTPS is required for licensing communication.' });
      return;
    }

    // ───────── CLIENT: ACTIVATE ─────────
    if (method === 'POST' && pathname === '/api/activate') {
      if (!allowRate(ip, 'activate', 20)) {
        sendJson(res, 429, { ok: false, code: 'RATE_LIMITED', error: 'Too many activation attempts. Please wait a minute.' });
        return;
      }
      const body = await readJsonBody(req);
      const activationKey = normalizeActivationKey(body.activationKey);
      const deviceId = normalizeDeviceId(body.deviceId);
      const appVersion = String(body.appVersion || '').slice(0, 40);
      const deviceLabel = String(body.deviceLabel || '').slice(0, 80);

      if (!activationKey || activationKey.length < 10) {
        sendJson(res, 400, { ok: false, code: 'INVALID_KEY', error: 'Activation key format is invalid.' });
        return;
      }
      if (!isValidDeviceId(deviceId)) {
        sendJson(res, 400, { ok: false, code: 'INVALID_DEVICE_ID', error: 'Invalid Device ID format.' });
        return;
      }

      const row = db.prepare('SELECT * FROM licenses WHERE key_hash = ?').get(sha256Hex(activationKey));
      if (!row) {
        writeAudit('activate_invalid', null, deviceId, 'Key not found', ip);
        sendJson(res, 404, { ok: false, code: 'KEY_NOT_FOUND', error: 'Activation key not recognized.' });
        return;
      }
      if (row.status === 'revoked') {
        writeAudit('activate_revoked', row.id, deviceId, 'Attempt on revoked license', ip);
        sendJson(res, 403, { ok: false, code: 'LICENSE_REVOKED', error: 'This license has been revoked by SK Tech Services & Solutions.' });
        return;
      }
      if (isLicenseExpired(row)) {
        writeAudit('activate_expired', row.id, deviceId, 'Attempt on expired license', ip);
        sendJson(res, 403, { ok: false, code: 'LICENSE_EXPIRED', error: 'This license has expired.' });
        return;
      }

      const now = new Date().toISOString();
      const existing = db
        .prepare('SELECT * FROM activations WHERE license_id = ? AND device_id = ?')
        .get(row.id, deviceId);

      if (existing && existing.is_active === 1) {
        // Idempotent re-activation on the already-bound device
        db.prepare('UPDATE activations SET last_verified_at = ?, app_version = ?, device_label = ? WHERE id = ?').run(
          now,
          appVersion || existing.app_version,
          deviceLabel || existing.device_label,
          existing.id
        );
        const { token, payload } = issueSignedTokenFor(row, deviceId);
        writeAudit('reactivate_same_device', row.id, deviceId, `Re-activated (${appVersion})`, ip);
        sendJson(res, 200, { ok: true, status: 'active', alreadyActivated: true, token, license: payload });
        return;
      }

      const activeCount = db
        .prepare('SELECT COUNT(*) AS cnt FROM activations WHERE license_id = ? AND is_active = 1')
        .get(row.id).cnt;

      if (activeCount >= row.device_limit) {
        writeAudit('activate_limit', row.id, deviceId, `Limit ${row.device_limit} reached`, ip);
        sendJson(res, 403, {
          ok: false,
          code: 'DEVICE_LIMIT_REACHED',
          error: `Activation limit reached (${activeCount}/${row.device_limit} device${row.device_limit === 1 ? '' : 's'}). Contact administrator to reset your device.`,
        });
        return;
      }

      if (existing) {
        db.prepare('UPDATE activations SET is_active = 1, last_verified_at = ?, reset_at = NULL, app_version = ?, device_label = ? WHERE id = ?').run(
          now,
          appVersion,
          deviceLabel,
          existing.id
        );
      } else {
        db.prepare(`
          INSERT INTO activations (id, license_id, device_id, device_label, app_version, first_activated_at, last_verified_at, is_active)
          VALUES (?, ?, ?, ?, ?, ?, ?, 1)
        `).run(randomId(10), row.id, deviceId, deviceLabel, appVersion, now, now);
      }

      const { token, payload } = issueSignedTokenFor(row, deviceId);
      writeAudit('activate_ok', row.id, deviceId, `Activated (${row.mode}, ${appVersion})`, ip);
      sendJson(res, 200, { ok: true, status: 'active', alreadyActivated: false, token, license: payload });
      return;
    }

    // ───────── CLIENT: PERIODIC VERIFY ─────────
    if (method === 'POST' && pathname === '/api/verify') {
      if (!allowRate(ip, 'verify', 60)) {
        sendJson(res, 429, { ok: false, code: 'RATE_LIMITED', error: 'Rate limit exceeded.' });
        return;
      }
      const body = await readJsonBody(req);
      const deviceId = normalizeDeviceId(body.deviceId);
      const appVersion = String(body.appVersion || '').slice(0, 40);
      const verified = verifyLicenseToken(body.token, keys.publicKey);
      if (!verified.ok) {
        sendJson(res, 400, { ok: false, status: 'invalid_token', error: verified.error });
        return;
      }
      const p = verified.payload;
      if (p.deviceId !== deviceId) {
        sendJson(res, 403, { ok: false, status: 'device_mismatch', error: 'Token does not belong to this device.' });
        return;
      }

      const row = db.prepare('SELECT * FROM licenses WHERE id = ?').get(p.lid);
      if (!row) {
        sendJson(res, 404, { ok: false, status: 'revoked', error: 'License no longer exists.' });
        return;
      }
      if (row.status === 'revoked') {
        writeAudit('verify_revoked', row.id, deviceId, 'Reported revoked status', ip);
        sendJson(res, 200, { ok: false, status: 'revoked', error: 'This license has been revoked by the administrator.' });
        return;
      }
      if (isLicenseExpired(row)) {
        sendJson(res, 200, { ok: false, status: 'expired', error: 'This license has expired.' });
        return;
      }

      const act = db
        .prepare('SELECT * FROM activations WHERE license_id = ? AND device_id = ? AND is_active = 1')
        .get(row.id, deviceId);
      if (!act) {
        writeAudit('verify_device_reset', row.id, deviceId, 'Device binding removed', ip);
        sendJson(res, 200, { ok: false, status: 'device_reset', error: 'This device activation was reset by the administrator. Please activate again.' });
        return;
      }

      db.prepare('UPDATE activations SET last_verified_at = ?, app_version = ? WHERE id = ?').run(
        new Date().toISOString(),
        appVersion || act.app_version,
        act.id
      );

      const { token, payload } = issueSignedTokenFor(row, deviceId);
      writeAudit('verify_ok', row.id, deviceId, `Verified (${appVersion})`, ip);
      sendJson(res, 200, { ok: true, status: 'active', token, license: payload });
      return;
    }

    // ───────── ADMIN: AUTH ─────────
    if (method === 'POST' && pathname === '/api/admin/login') {
      if (!allowRate(ip, 'admin_login', 10)) {
        sendJson(res, 429, { ok: false, error: 'Too many login attempts. Wait a minute.' });
        return;
      }
      const admin = loadAdminRecord();
      if (!admin) {
        sendJson(res, 503, { ok: false, error: 'Admin account not initialized. Run `node setup-admin.mjs`.' });
        return;
      }
      const body = await readJsonBody(req);
      const userOk = String(body.username || '').trim() === admin.username;
      const passOk = verifyPassword(body.password || '', admin.passwordHash);
      if (!userOk || !passOk) {
        writeAudit('admin_login_fail', null, null, 'Failed admin login', ip);
        sendJson(res, 401, { ok: false, error: 'Invalid admin username or password.' });
        return;
      }
      const sess = createSession(12);
      const cookieFlags = `ep_lic_session=${encodeURIComponent(sess.token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${12 * 3600}${IS_PROD && (HAS_DIRECT_TLS || TRUST_PROXY) ? '; Secure' : ''}`;
      sendJson(res, 200, { ok: true, token: sess.token, expiresAt: sess.expiresAt }, { 'Set-Cookie': cookieFlags });
      return;
    }

    if (method === 'POST' && pathname === '/api/admin/logout') {
      deleteSession(getAdminToken(req));
      sendJson(res, 200, { ok: true }, { 'Set-Cookie': 'ep_lic_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' });
      return;
    }

    // All remaining /api/admin/* endpoints require valid admin session
    if (pathname.startsWith('/api/admin/')) {
      if (!validateSession(getAdminToken(req))) {
        sendJson(res, 401, { ok: false, error: 'Admin authentication required.' });
        return;
      }

      if (method === 'GET' && pathname === '/api/admin/licenses') {
        const rows = db.prepare(`
          SELECT l.*,
            (SELECT COUNT(*) FROM activations a WHERE a.license_id = l.id AND a.is_active = 1) AS active_devices
          FROM licenses l
          ORDER BY l.created_at DESC
        `).all();
        sendJson(res, 200, { ok: true, licenses: rows, publicKeyPem: keys.publicKeyPem });
        return;
      }

      if (method === 'POST' && pathname === '/api/admin/licenses') {
        const body = await readJsonBody(req);
        const mode = body.mode === 'offline_permanent' ? 'offline_permanent' : 'online_revocable';
        const customerLabel = String(body.customerLabel || '').trim().slice(0, 120);
        const notes = String(body.notes || '').trim().slice(0, 300);
        const deviceLimit = Math.max(1, Math.min(100, Number.parseInt(body.deviceLimit ?? 1, 10) || 1));
        const expiresAt = body.expiresAt ? new Date(body.expiresAt).toISOString() : null;
        if (body.expiresAt && Number.isNaN(new Date(body.expiresAt).getTime())) {
          sendJson(res, 400, { ok: false, error: 'Invalid expiry date.' });
          return;
        }
        const checkDays = Math.max(1, Math.min(365, Number.parseInt(body.checkIntervalDays ?? CHECK_DAYS, 10) || CHECK_DAYS));
        const graceDays = Math.max(checkDays, Math.min(365, Number.parseInt(body.gracePeriodDays ?? GRACE_DAYS, 10) || GRACE_DAYS));

        const id = randomId(10);
        const activationKey = generateActivationKey('EPBT');
        const keyHint = keyHintFromKey(activationKey);
        const now = new Date().toISOString();

        let offlineToken = null;
        let boundDeviceId = null;
        if (mode === 'offline_permanent' && body.deviceId) {
          boundDeviceId = normalizeDeviceId(body.deviceId);
          if (!isValidDeviceId(boundDeviceId)) {
            sendJson(res, 400, { ok: false, error: 'Valid Device ID (EP-XXXX-XXXX-XXXX-XXXX) required for offline token.' });
            return;
          }
        }

        db.prepare(`
          INSERT INTO licenses (
            id, key_hash, key_hint, license_type, mode, customer_label, notes,
            device_limit, status, expires_at, check_interval_days, grace_period_days, created_at, updated_at
          ) VALUES (?, ?, ?, 'private_personal_beta', ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)
        `).run(id, sha256Hex(activationKey), keyHint, mode, customerLabel, notes, deviceLimit, expiresAt, checkDays, graceDays, now, now);

        const created = db.prepare('SELECT * FROM licenses WHERE id = ?').get(id);
        if (mode === 'offline_permanent' && boundDeviceId) {
          db.prepare(`
            INSERT INTO activations (id, license_id, device_id, device_label, app_version, first_activated_at, last_verified_at, is_active)
            VALUES (?, ?, ?, 'Offline Issued', '', ?, ?, 1)
          `).run(randomId(10), id, boundDeviceId, now, now);
          offlineToken = issueSignedTokenFor(created, boundDeviceId).token;
        }

        writeAudit('license_created', id, boundDeviceId, `${mode} limit=${deviceLimit} label=${customerLabel}`, ip);
        sendJson(res, 201, {
          ok: true,
          license: created,
          activationKey, // returned ONLY ONCE upon creation!
          offlineToken,
        });
        return;
      }

      const devMatch = pathname.match(/^\/api\/admin\/licenses\/([a-f0-9]+)\/devices$/);
      if (method === 'GET' && devMatch) {
        const devices = db
          .prepare('SELECT * FROM activations WHERE license_id = ? ORDER BY first_activated_at DESC')
          .all(devMatch[1]);
        sendJson(res, 200, { ok: true, devices });
        return;
      }

      const revMatch = pathname.match(/^\/api\/admin\/licenses\/([a-f0-9]+)\/revoke$/);
      if (method === 'POST' && revMatch) {
        const now = new Date().toISOString();
        const r = db.prepare(`UPDATE licenses SET status = 'revoked', revoked_at = ?, updated_at = ? WHERE id = ?`).run(now, now, revMatch[1]);
        if (r.changes === 0) {
          sendJson(res, 404, { ok: false, error: 'License not found.' });
          return;
        }
        writeAudit('license_revoked', revMatch[1], null, 'Revoked by admin', ip);
        sendJson(res, 200, { ok: true });
        return;
      }

      const reinMatch = pathname.match(/^\/api\/admin\/licenses\/([a-f0-9]+)\/reinstate$/);
      if (method === 'POST' && reinMatch) {
        const now = new Date().toISOString();
        const r = db.prepare(`UPDATE licenses SET status = 'active', revoked_at = NULL, updated_at = ? WHERE id = ?`).run(now, reinMatch[1]);
        if (r.changes === 0) {
          sendJson(res, 404, { ok: false, error: 'License not found.' });
          return;
        }
        writeAudit('license_reinstated', reinMatch[1], null, 'Reinstated by admin', ip);
        sendJson(res, 200, { ok: true });
        return;
      }

      const resetMatch = pathname.match(/^\/api\/admin\/licenses\/([a-f0-9]+)\/reset-devices$/);
      if (method === 'POST' && resetMatch) {
        const now = new Date().toISOString();
        const r = db.prepare('UPDATE activations SET is_active = 0, reset_at = ? WHERE license_id = ? AND is_active = 1').run(now, resetMatch[1]);
        db.prepare('UPDATE licenses SET updated_at = ? WHERE id = ?').run(now, resetMatch[1]);
        writeAudit('devices_reset', resetMatch[1], null, `Reset ${r.changes} active device(s)`, ip);
        sendJson(res, 200, { ok: true, resetCount: r.changes });
        return;
      }

      const patchMatch = pathname.match(/^\/api\/admin\/licenses\/([a-f0-9]+)$/);
      if (method === 'PATCH' && patchMatch) {
        const body = await readJsonBody(req);
        const existing = db.prepare('SELECT * FROM licenses WHERE id = ?').get(patchMatch[1]);
        if (!existing) {
          sendJson(res, 404, { ok: false, error: 'License not found.' });
          return;
        }
        const limit = body.deviceLimit !== undefined
          ? Math.max(1, Math.min(100, Number.parseInt(body.deviceLimit, 10) || existing.device_limit))
          : existing.device_limit;
        const label = body.customerLabel !== undefined ? String(body.customerLabel).trim().slice(0, 120) : existing.customer_label;
        const expiresAt = body.expiresAt === null
          ? null
          : body.expiresAt !== undefined
            ? new Date(body.expiresAt).toISOString()
            : existing.expires_at;
        db.prepare('UPDATE licenses SET device_limit = ?, customer_label = ?, expires_at = ?, updated_at = ? WHERE id = ?').run(
          limit,
          label,
          expiresAt,
          new Date().toISOString(),
          patchMatch[1]
        );
        writeAudit('license_updated', patchMatch[1], null, `limit=${limit} expires=${expiresAt || 'never'}`, ip);
        sendJson(res, 200, { ok: true });
        return;
      }

      if (method === 'GET' && pathname === '/api/admin/audit') {
        const rows = db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT 150').all();
        sendJson(res, 200, { ok: true, events: rows });
        return;
      }
    }

    sendJson(res, 404, { ok: false, error: 'Endpoint not found.' });
  } catch (err) {
    console.error('[licensing-server]', err);
    sendJson(res, 500, { ok: false, error: 'Internal server error.' });
  }
};

const server = HAS_DIRECT_TLS
  ? https.createServer(
      { cert: fs.readFileSync(TLS_CERT_PATH), key: fs.readFileSync(TLS_KEY_PATH) },
      serverHandler
    )
  : http.createServer(serverHandler);

server.listen(PORT, HOST, () => {
  const proto = HAS_DIRECT_TLS ? 'https' : 'http';
  console.log(`ePoint Licensing Server running at ${proto}://${HOST}:${PORT}`);
  console.log(`Ed25519 key source: ${keys.source} | Data dir: ${DATA_DIR}`);
  console.log(`Policy: re-check every ${CHECK_DAYS}d, offline grace ${GRACE_DAYS}d | Zero document data collected.`);
});

process.on('SIGINT', () => {
  server.close(() => {
    db.close();
    process.exit(0);
  });
});
