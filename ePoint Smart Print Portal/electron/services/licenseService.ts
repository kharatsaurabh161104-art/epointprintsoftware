import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { app, BrowserWindow, safeStorage } from 'electron';
import type { LicenseMode, LicenseState, LicenseStatusInfo } from '../types';
import { getDeviceId, getSafeDeviceLabel } from './deviceId';
import {
  DEFAULT_LICENSE_SERVER_URL,
  LICENSE_CHECK_INTERVAL_DAYS,
  LICENSE_GRACE_PERIOD_DAYS,
  LICENSE_PUBLIC_KEY_PEM,
  LICENSING_ENABLED,
} from './licenseConfig';

const TOKEN_PREFIX = 'EPOINT1';
const DAY_MS = 24 * 60 * 60 * 1000;
const CLOCK_ROLLBACK_TOLERANCE_MS = 10 * 60 * 1000;

export interface SignedLicensePayload {
  v: number;
  jti: string;
  lid: string;
  keyHint: string;
  type: string;
  mode: LicenseMode;
  deviceId: string;
  deviceLimit: number;
  customerLabel: string;
  issuedAt: string;
  expiresAt: string | null;
  checkIntervalDays: number;
  gracePeriodDays: number;
  nextCheckAt: string | null;
  serverUrl?: string;
}

interface StoredLicenseEnvelope {
  v: 1;
  token: string;
  serverUrl: string;
  lastVerifiedAt: string;
  lastSeenUtc: string;
  integrityHash: string;
}

let cachedPublicKey: crypto.KeyObject | null = null;
let backgroundCheckInFlight = false;

function getPublicKey(): crypto.KeyObject {
  if (!cachedPublicKey) {
    cachedPublicKey = crypto.createPublicKey(LICENSE_PUBLIC_KEY_PEM);
  }
  return cachedPublicKey;
}

function getLicenseFilePath(): string {
  return path.join(app.getPath('userData'), 'license.dat');
}

function base64UrlDecode(str: string): Buffer {
  const norm = String(str).replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4));
  return Buffer.from(norm + pad, 'base64');
}

function computeEnvelopeIntegrity(env: Omit<StoredLicenseEnvelope, 'integrityHash'>, deviceId: string): string {
  return crypto
    .createHash('sha256')
    .update(`epoint-env-v1|${deviceId}|${env.token}|${env.serverUrl}|${env.lastVerifiedAt}|${env.lastSeenUtc}`)
    .digest('hex');
}

export function verifySignedLicenseToken(
  token: string,
  expectedPublicKey?: crypto.KeyObject
): { ok: true; payload: SignedLicensePayload } | { ok: false; error: string } {
  if (typeof token !== 'string') return { ok: false, error: 'License token is invalid.' };
  const trimmed = token.trim();
  const parts = trimmed.split('.');
  if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX) {
    return { ok: false, error: 'Unrecognized license token format.' };
  }
  const [, body, sigB64] = parts;
  let sig: Buffer;
  try {
    sig = base64UrlDecode(sigB64);
  } catch {
    return { ok: false, error: 'Corrupted license signature encoding.' };
  }
  const msg = Buffer.from(`${TOKEN_PREFIX}.${body}`, 'utf8');
  let valid = false;
  try {
    valid = crypto.verify(null, msg, expectedPublicKey ?? getPublicKey(), sig);
  } catch {
    return { ok: false, error: 'Unable to verify license signature.' };
  }
  if (!valid) {
    return { ok: false, error: 'License signature check failed — token is invalid or tampered.' };
  }
  try {
    const payload = JSON.parse(base64UrlDecode(body).toString('utf8')) as SignedLicensePayload;
    if (!payload || payload.v !== 1 || !payload.deviceId || !payload.lid) {
      return { ok: false, error: 'License token payload is incomplete.' };
    }
    return { ok: true, payload };
  } catch {
    return { ok: false, error: 'License token payload could not be parsed.' };
  }
}

function readStoredEnvelope(): StoredLicenseEnvelope | null {
  const filePath = getLicenseFilePath();
  if (!fs.existsSync(filePath)) return null;
  try {
    const raw = fs.readFileSync(filePath);
    const jsonStr = safeStorage.isEncryptionAvailable()
      ? safeStorage.decryptString(raw)
      : raw.toString('utf8');
    const env = JSON.parse(jsonStr) as StoredLicenseEnvelope;
    if (!env || env.v !== 1 || typeof env.token !== 'string') return null;

    const deviceId = getDeviceId();
    const expectedHash = computeEnvelopeIntegrity(
      {
        v: 1,
        token: env.token,
        serverUrl: env.serverUrl || '',
        lastVerifiedAt: env.lastVerifiedAt,
        lastSeenUtc: env.lastSeenUtc,
      },
      deviceId
    );
    if (expectedHash !== env.integrityHash) {
      // Tampered or copied from another device!
      return null;
    }
    return env;
  } catch {
    return null;
  }
}

function writeStoredEnvelope(token: string, serverUrl: string, lastVerifiedAt: string): void {
  const filePath = getLicenseFilePath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const deviceId = getDeviceId();
  const base = {
    v: 1 as const,
    token: token.trim(),
    serverUrl: serverUrl.trim(),
    lastVerifiedAt,
    lastSeenUtc: new Date().toISOString(),
  };
  const env: StoredLicenseEnvelope = {
    ...base,
    integrityHash: computeEnvelopeIntegrity(base, deviceId),
  };
  const json = JSON.stringify(env);
  const data = safeStorage.isEncryptionAvailable()
    ? safeStorage.encryptString(json)
    : Buffer.from(json, 'utf8');
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, data, { mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
}

function clearStoredEnvelope(): void {
  try {
    const filePath = getLicenseFilePath();
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // ignore cleanup error
  }
}

function emitLicenseStatus(status: LicenseStatusInfo): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send('license:updated', status);
    }
  }
}

function normalizeAndValidateServerUrl(rawUrl: string): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = (rawUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) {
    return {
      ok: false,
      error: 'Licensing server HTTPS URL is required for online activation keys (or paste an offline signed EPOINT1 token).',
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Invalid licensing server URL.' };
  }
  const host = parsed.hostname.toLowerCase();
  const isLocalDev = host === '127.0.0.1' || host === 'localhost';
  if (parsed.protocol !== 'https:' && !(isLocalDev && parsed.protocol === 'http:')) {
    return { ok: false, error: 'HTTPS is strictly required for licensing server communication.' };
  }
  return { ok: true, url: parsed.origin + parsed.pathname.replace(/\/+$/, '') };
}

function postJson(
  fullUrl: string,
  body: Record<string, unknown>,
  timeoutMs = 12000
): Promise<{ status: number; data: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    let parsed: URL;
    try {
      parsed = new URL(fullUrl);
    } catch {
      reject(new Error('Invalid URL.'));
      return;
    }
    const payload = Buffer.from(JSON.stringify(body), 'utf8');
    const lib = parsed.protocol === 'https:' ? https : http;
    const req = lib.request(
      parsed,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': payload.length,
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          try {
            const data = JSON.parse(text) as Record<string, unknown>;
            resolve({ status: res.statusCode ?? 0, data });
          } catch {
            reject(new Error(`Unexpected response from licensing server (HTTP ${res.statusCode}).`));
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(new Error('Licensing server connection timed out.'));
    });
    req.on('error', (err) => reject(err));
    req.write(payload);
    req.end();
  });
}

function makeUnlicensed(state: LicenseState, message: string, serverUrl?: string): LicenseStatusInfo {
  return {
    licensed: false,
    state,
    deviceId: getDeviceId(),
    serverUrl: serverUrl || DEFAULT_LICENSE_SERVER_URL || '',
    message,
  };
}

function makeTestingDisabledStatus(): LicenseStatusInfo {
  return {
    licensed: true,
    state: 'testing_disabled',
    deviceId: '',
    serverUrl: '',
    message: 'Temporary Testing Build — Activation Key, device binding, and license verification are disabled.',
  };
}

export function getLicenseStatus(options?: { skipBackgroundCheck?: boolean }): LicenseStatusInfo {
  if (!LICENSING_ENABLED) {
    return makeTestingDisabledStatus();
  }
  const deviceId = getDeviceId();
  const env = readStoredEnvelope();
  if (!env) {
    return makeUnlicensed(
      'unactivated',
      'Activate ePoint Smart Print Portal with a key from SK Tech Services & Solutions.'
    );
  }

  const verified = verifySignedLicenseToken(env.token);
  if (!verified.ok) {
    return makeUnlicensed('invalid', verified.error, env.serverUrl);
  }

  const p = verified.payload;
  if (p.deviceId !== deviceId) {
    return makeUnlicensed(
      'device_mismatch',
      'This license belongs to a different Windows installation. Contact admin to reset your device.',
      env.serverUrl
    );
  }

  const nowMs = Date.now();
  const lastSeenMs = new Date(env.lastSeenUtc).getTime();
  const clockRolledBack = Number.isFinite(lastSeenMs) && nowMs + CLOCK_ROLLBACK_TOLERANCE_MS < lastSeenMs;

  if (p.expiresAt) {
    const expMs = new Date(p.expiresAt).getTime();
    if (Number.isFinite(expMs) && nowMs > expMs) {
      return {
        ...makeUnlicensed('expired', `License expired on ${p.expiresAt.slice(0, 10)}.`, env.serverUrl),
        mode: p.mode,
        licenseType: p.type,
        keyHint: p.keyHint,
        customerLabel: p.customerLabel,
        expiresAt: p.expiresAt,
      };
    }
  }

  // Advance lastSeenUtc when clock moves forward normally
  if (!clockRolledBack && nowMs > lastSeenMs + 60_000) {
    writeStoredEnvelope(env.token, env.serverUrl, env.lastVerifiedAt);
  }

  if (p.mode === 'offline_permanent') {
    return {
      licensed: true,
      state: 'active',
      mode: 'offline_permanent',
      licenseType: p.type,
      deviceId,
      keyHint: p.keyHint,
      customerLabel: p.customerLabel,
      issuedAt: p.issuedAt,
      expiresAt: p.expiresAt,
      lastVerifiedAt: env.lastVerifiedAt,
      nextCheckAt: null,
      graceDaysRemaining: null,
      serverUrl: env.serverUrl,
      message: 'Permanent Offline Activation — valid locally without internet (not remotely revocable).',
    };
  }

  const checkDays = p.checkIntervalDays || LICENSE_CHECK_INTERVAL_DAYS;
  const graceDays = p.gracePeriodDays || LICENSE_GRACE_PERIOD_DAYS;
  const lastVerifiedMs = new Date(env.lastVerifiedAt).getTime();
  const ageDays = Number.isFinite(lastVerifiedMs) ? (nowMs - lastVerifiedMs) / DAY_MS : graceDays + 1;
  const nextCheckAt = new Date(lastVerifiedMs + checkDays * DAY_MS).toISOString();
  const graceRemaining = Math.max(0, Math.ceil(graceDays - ageDays));

  if (clockRolledBack) {
    if (!options?.skipBackgroundCheck) void runBackgroundVerify();
    return {
      licensed: false,
      state: 'clock_tampered',
      mode: 'online_revocable',
      licenseType: p.type,
      deviceId,
      keyHint: p.keyHint,
      customerLabel: p.customerLabel,
      issuedAt: p.issuedAt,
      expiresAt: p.expiresAt,
      lastVerifiedAt: env.lastVerifiedAt,
      nextCheckAt,
      graceDaysRemaining: 0,
      serverUrl: env.serverUrl,
      message: 'System clock appears to have moved backward. Connect briefly to re-verify your license online.',
    };
  }

  if (ageDays >= checkDays && !options?.skipBackgroundCheck) {
    void runBackgroundVerify();
  }

  if (ageDays > graceDays) {
    return {
      licensed: false,
      state: 'grace_expired',
      mode: 'online_revocable',
      licenseType: p.type,
      deviceId,
      keyHint: p.keyHint,
      customerLabel: p.customerLabel,
      issuedAt: p.issuedAt,
      expiresAt: p.expiresAt,
      lastVerifiedAt: env.lastVerifiedAt,
      nextCheckAt,
      graceDaysRemaining: 0,
      serverUrl: env.serverUrl,
      message: `Offline grace period (${graceDays} days) ended. Connect to the internet briefly to re-verify your license.`,
    };
  }

  if (ageDays >= checkDays) {
    return {
      licensed: true,
      state: 'grace',
      mode: 'online_revocable',
      licenseType: p.type,
      deviceId,
      keyHint: p.keyHint,
      customerLabel: p.customerLabel,
      issuedAt: p.issuedAt,
      expiresAt: p.expiresAt,
      lastVerifiedAt: env.lastVerifiedAt,
      nextCheckAt,
      graceDaysRemaining: graceRemaining,
      serverUrl: env.serverUrl,
      message: `Offline grace period active (${graceRemaining} day${graceRemaining === 1 ? '' : 's'} remaining before online re-verification is required). Local printing continues normally.`,
    };
  }

  return {
    licensed: true,
    state: 'active',
    mode: 'online_revocable',
    licenseType: p.type,
    deviceId,
    keyHint: p.keyHint,
    customerLabel: p.customerLabel,
    issuedAt: p.issuedAt,
    expiresAt: p.expiresAt,
    lastVerifiedAt: env.lastVerifiedAt,
    nextCheckAt,
    graceDaysRemaining: graceRemaining,
    serverUrl: env.serverUrl,
    message: `Online Revocable License active — checks every ${checkDays} days (${graceDays}-day offline grace).`,
  };
}

export async function activateLicense(
  rawKeyOrToken: string,
  rawServerUrl?: string
): Promise<{ ok: boolean; status: LicenseStatusInfo; error?: string }> {
  if (!LICENSING_ENABLED) {
    return { ok: true, status: makeTestingDisabledStatus() };
  }
  const input = String(rawKeyOrToken || '').trim();
  const deviceId = getDeviceId();

  if (!input) {
    const status = getLicenseStatus({ skipBackgroundCheck: true });
    return { ok: false, status, error: 'Please enter your activation key or signed offline token.' };
  }

  // Case 1: Offline signed Ed25519 token pasted directly (verified 100% locally!)
  if (input.startsWith(`${TOKEN_PREFIX}.`)) {
    const verified = verifySignedLicenseToken(input);
    if (!verified.ok) {
      return { ok: false, status: getLicenseStatus({ skipBackgroundCheck: true }), error: verified.error };
    }
    const p = verified.payload;
    if (p.deviceId !== deviceId) {
      return {
        ok: false,
        status: getLicenseStatus({ skipBackgroundCheck: true }),
        error: `This token is bound to Device ID ${p.deviceId}, not this computer (${deviceId}).`,
      };
    }
    if (p.expiresAt && new Date(p.expiresAt).getTime() <= Date.now()) {
      return {
        ok: false,
        status: getLicenseStatus({ skipBackgroundCheck: true }),
        error: `This license token expired on ${p.expiresAt.slice(0, 10)}.`,
      };
    }
    writeStoredEnvelope(input, p.serverUrl || '', new Date().toISOString());
    const status = getLicenseStatus({ skipBackgroundCheck: true });
    emitLicenseStatus(status);
    return { ok: true, status };
  }

  // Case 2: Short activation key (EPBT-XXXX-XXXX-XXXX-XXXX) verified via HTTPS licensing server
  const serverCheck = normalizeAndValidateServerUrl(rawServerUrl || DEFAULT_LICENSE_SERVER_URL);
  if (!serverCheck.ok) {
    return { ok: false, status: getLicenseStatus({ skipBackgroundCheck: true }), error: serverCheck.error };
  }

  try {
    const resp = await postJson(`${serverCheck.url}/api/activate`, {
      activationKey: input.toUpperCase(),
      deviceId,
      deviceLabel: getSafeDeviceLabel(),
      appVersion: app.getVersion(),
    });
    if (!resp.data.ok || typeof resp.data.token !== 'string') {
      return {
        ok: false,
        status: getLicenseStatus({ skipBackgroundCheck: true }),
        error: String(resp.data.error || 'Activation rejected by licensing server.'),
      };
    }

    // ALWAYS verify server response signature against embedded Ed25519 public key!
    const verified = verifySignedLicenseToken(resp.data.token);
    if (!verified.ok) {
      return {
        ok: false,
        status: getLicenseStatus({ skipBackgroundCheck: true }),
        error: `Server returned an invalid license signature: ${verified.error}`,
      };
    }
    if (verified.payload.deviceId !== deviceId) {
      return {
        ok: false,
        status: getLicenseStatus({ skipBackgroundCheck: true }),
        error: 'Server returned a token bound to a different device.',
      };
    }

    writeStoredEnvelope(resp.data.token, serverCheck.url, new Date().toISOString());
    const status = getLicenseStatus({ skipBackgroundCheck: true });
    emitLicenseStatus(status);
    return { ok: true, status };
  } catch (err) {
    return {
      ok: false,
      status: getLicenseStatus({ skipBackgroundCheck: true }),
      error: `Could not reach licensing server: ${err instanceof Error ? err.message : 'Network error'}.`,
    };
  }
}

export async function verifyLicenseNow(): Promise<{ ok: boolean; status: LicenseStatusInfo; error?: string }> {
  if (!LICENSING_ENABLED) {
    return { ok: true, status: makeTestingDisabledStatus() };
  }
  const env = readStoredEnvelope();
  const deviceId = getDeviceId();
  if (!env) {
    const st = getLicenseStatus({ skipBackgroundCheck: true });
    return { ok: false, status: st, error: 'No license installed on this device.' };
  }
  const verifiedLocal = verifySignedLicenseToken(env.token);
  if (!verifiedLocal.ok) {
    return { ok: false, status: getLicenseStatus({ skipBackgroundCheck: true }), error: verifiedLocal.error };
  }
  if (verifiedLocal.payload.mode === 'offline_permanent') {
    return { ok: true, status: getLicenseStatus({ skipBackgroundCheck: true }) };
  }

  const serverCheck = normalizeAndValidateServerUrl(env.serverUrl || verifiedLocal.payload.serverUrl || DEFAULT_LICENSE_SERVER_URL);
  if (!serverCheck.ok) {
    return { ok: false, status: getLicenseStatus({ skipBackgroundCheck: true }), error: serverCheck.error };
  }

  try {
    const resp = await postJson(`${serverCheck.url}/api/verify`, {
      token: env.token,
      deviceId,
      appVersion: app.getVersion(),
    });

    if (resp.data.ok && typeof resp.data.token === 'string') {
      const fresh = verifySignedLicenseToken(resp.data.token);
      if (!fresh.ok || fresh.payload.deviceId !== deviceId) {
        return { ok: false, status: getLicenseStatus({ skipBackgroundCheck: true }), error: 'Server returned invalid refreshed signature.' };
      }
      writeStoredEnvelope(resp.data.token, serverCheck.url, new Date().toISOString());
      const st = getLicenseStatus({ skipBackgroundCheck: true });
      emitLicenseStatus(st);
      return { ok: true, status: st };
    }

    const remoteStatus = String(resp.data.status || '');
    if (remoteStatus === 'revoked' || remoteStatus === 'device_reset' || remoteStatus === 'expired') {
      clearStoredEnvelope();
      const mappedState: LicenseState =
        remoteStatus === 'revoked' ? 'revoked' : remoteStatus === 'device_reset' ? 'device_reset' : 'expired';
      const st = makeUnlicensed(mappedState, String(resp.data.error || 'License is no longer valid.'), serverCheck.url);
      emitLicenseStatus(st);
      return { ok: false, status: st, error: st.message };
    }

    return { ok: false, status: getLicenseStatus({ skipBackgroundCheck: true }), error: String(resp.data.error || 'Verification failed.') };
  } catch (err) {
    // Temporary internet disconnection is handled gracefully — DO NOT clear valid license!
    return {
      ok: false,
      status: getLicenseStatus({ skipBackgroundCheck: true }),
      error: `Offline or unreachable (${err instanceof Error ? err.message : 'network error'}). Existing offline grace period remains intact.`,
    };
  }
}

async function runBackgroundVerify(): Promise<void> {
  if (backgroundCheckInFlight) return;
  backgroundCheckInFlight = true;
  try {
    await verifyLicenseNow();
  } finally {
    backgroundCheckInFlight = false;
  }
}

export function deactivateLocalLicense(): LicenseStatusInfo {
  if (!LICENSING_ENABLED) {
    return makeTestingDisabledStatus();
  }
  clearStoredEnvelope();
  const st = getLicenseStatus({ skipBackgroundCheck: true });
  emitLicenseStatus(st);
  return st;
}

export function assertLicenseActiveForNewJob(): void {
  if (!LICENSING_ENABLED) {
    return;
  }
  const st = getLicenseStatus({ skipBackgroundCheck: true });
  if (!st.licensed) {
    throw new Error(`Activation required: ${st.message}`);
  }
}
