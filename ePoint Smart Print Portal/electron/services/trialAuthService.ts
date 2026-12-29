import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, safeStorage } from 'electron';
import type { TrialAuthStatusInfo } from '../types';
import { getDeviceId, getSafeDeviceLabel } from './deviceId';
import {
  DEFAULT_TRIAL_SERVER_URL,
  TRIAL_AUTH_ENABLED,
  TRIAL_CHECK_INTERVAL_HOURS,
  TRIAL_GRACE_PERIOD_HOURS,
  TRIAL_LEASE_PREFIX,
  TRIAL_PUBLIC_KEY_PEM,
} from './trialAuthConfig';

export type TrialModuleId =
  | 'document'
  | 'image'
  | 'passport'
  | 'aadhaar'
  | 'pan'
  | 'ayushman'
  | 'voter'
  | 'general';

export interface SignedTrialLeasePayload {
  v: 1;
  jti: string;
  shopId: string;
  shopCode: string;
  shopName: string;
  username: string;
  deviceId: string;
  status: 'active' | 'blocked' | 'revoked' | 'expired';
  trialDurationDays: number;
  trialStartedAt: string;
  trialExpiresAt: string;
  serverTimeUtc: string;
  checkIntervalHours: number;
  gracePeriodHours: number;
  nextCheckAt: string;
  graceExpiresAt: string;
}

interface StoredLeaseEnvelope {
  token: string;
  serverUrl: string;
  lastVerifiedUtc: string;
  lastSeenUtc: string;
  integrityHash: string;
}

interface QueuedUsageEvent {
  eventType: string;
  module: TrialModuleId;
  timestamp: string;
  status: string;
  metadata?: Record<string, string | number | boolean>;
}

interface QueuedJobSummary {
  jobShortId: string;
  module: TrialModuleId;
  fileFormat?: string;
  documentsCount: number;
  pagesCount: number;
  sheetsCount: number;
  copies: number;
  printSides: 'single' | 'duplex';
  paperSize: string;
  printerModel: string;
  scanMode?: string;
  photoSize?: string;
  photoQty?: number;
  cardCategory?: '' | 'aadhaar' | 'pan' | 'ayushman' | 'voter';
  cardsCount?: number;
  status: 'waiting' | 'processing' | 'submitted' | 'completed' | 'failed' | 'cancelled';
  errorCode?: string;
  spoolerConfirmed: boolean;
  submittedAt: string;
  completedAt: string | null;
}

interface TelemetryQueueFile {
  events: QueuedUsageEvent[];
  jobs: QueuedJobSummary[];
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const MAX_QUEUED_EVENTS = 500;
const MAX_QUEUED_JOBS = 120;
const REQUEST_TIMEOUT_MS = 10_000;

let cachedPublicKey: crypto.KeyObject | null = null;
let periodicTimer: NodeJS.Timeout | null = null;
let flushTimer: NodeJS.Timeout | null = null;
let flushing = false;
let currentStatusCache: TrialAuthStatusInfo | null = null;

function getPublicKey(): crypto.KeyObject {
  if (!cachedPublicKey) {
    cachedPublicKey = crypto.createPublicKey(TRIAL_PUBLIC_KEY_PEM);
  }
  return cachedPublicKey;
}

function getLeaseFilePath(): string {
  return path.join(app.getPath('userData'), 'trial-lease.dat');
}

function getTelemetryFilePath(): string {
  return path.join(app.getPath('userData'), 'trial-events-queue.json');
}

function getIntegrityHash(token: string, serverUrl: string, lastVerifiedUtc: string): string {
  return crypto
    .createHash('sha256')
    .update(`ep-trial-env-v1|${getDeviceId()}|${serverUrl}|${lastVerifiedUtc}|${token}`)
    .digest('hex');
}

function base64UrlDecode(str: string): Buffer {
  const norm = str.replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4));
  return Buffer.from(norm + pad, 'base64');
}

export function normalizeServerUrl(raw: string | undefined): { ok: true; url: string } | { ok: false; error: string } {
  const trimmed = (raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) {
    return { ok: false, error: 'Please enter the ePoint Trial Server HTTPS URL.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Invalid server URL format.' };
  }
  const isLocalHost = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocalHost)) {
    return { ok: false, error: 'Trial server URL must use HTTPS (http:// is allowed only for localhost testing).' };
  }
  return { ok: true, url: `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '') };
}

export function verifySignedLeaseToken(
  token: string,
  expectedDeviceId: string
): { ok: true; payload: SignedTrialLeasePayload } | { ok: false; error: string } {
  if (!token || typeof token !== 'string') return { ok: false, error: 'Missing trial lease token.' };
  const parts = token.trim().split('.');
  if (parts.length !== 3 || parts[0] !== TRIAL_LEASE_PREFIX) {
    return { ok: false, error: 'Invalid trial lease format.' };
  }
  const [, body, sigB64] = parts;
  let sig: Buffer;
  try {
    sig = base64UrlDecode(sigB64);
  } catch {
    return { ok: false, error: 'Corrupted trial lease signature.' };
  }

  const msg = Buffer.from(`${TRIAL_LEASE_PREFIX}.${body}`, 'utf8');
  if (!crypto.verify(null, msg, getPublicKey(), sig)) {
    return { ok: false, error: 'Trial lease signature verification failed.' };
  }

  let payload: SignedTrialLeasePayload;
  try {
    payload = JSON.parse(base64UrlDecode(body).toString('utf8')) as SignedTrialLeasePayload;
  } catch {
    return { ok: false, error: 'Invalid trial lease payload.' };
  }

  if (!payload || payload.v !== 1 || !payload.shopId || !payload.deviceId) {
    return { ok: false, error: 'Incomplete trial lease payload.' };
  }
  if (payload.deviceId.toUpperCase() !== expectedDeviceId.toUpperCase()) {
    return { ok: false, error: 'This authorization lease belongs to a different computer.' };
  }
  return { ok: true, payload };
}

function readEnvelope(): StoredLeaseEnvelope | null {
  try {
    const filePath = getLeaseFilePath();
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath);
    const jsonText = safeStorage.isEncryptionAvailable()
      ? safeStorage.decryptString(raw)
      : raw.toString('utf8');
    const env = JSON.parse(jsonText) as StoredLeaseEnvelope;
    if (!env || !env.token || !env.serverUrl || !env.lastVerifiedUtc || !env.integrityHash) {
      return null;
    }
    const expected = getIntegrityHash(env.token, env.serverUrl, env.lastVerifiedUtc);
    if (expected !== env.integrityHash) {
      return null;
    }
    return env;
  } catch {
    return null;
  }
}

function writeEnvelope(token: string, serverUrl: string, lastVerifiedUtc: string, lastSeenUtc: string): void {
  const filePath = getLeaseFilePath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const env: StoredLeaseEnvelope = {
    token,
    serverUrl,
    lastVerifiedUtc,
    lastSeenUtc,
    integrityHash: getIntegrityHash(token, serverUrl, lastVerifiedUtc),
  };
  const jsonText = JSON.stringify(env);
  const data = safeStorage.isEncryptionAvailable()
    ? safeStorage.encryptString(jsonText)
    : Buffer.from(jsonText, 'utf8');
  fs.writeFileSync(filePath, data, { mode: 0o600 });
}

function clearEnvelope(): void {
  try {
    const p = getLeaseFilePath();
    if (fs.existsSync(p)) fs.unlinkSync(p);
  } catch {
    // ignore
  }
}

function computeRemainingDays(expiresIso: string, referenceMs: number): number {
  const diff = new Date(expiresIso).getTime() - referenceMs;
  if (diff <= 0) return 0;
  return Math.ceil(diff / DAY_MS);
}

function sanitizeSafeToken(raw: unknown, maxLen = 48): string {
  if (typeof raw !== 'string') return '';
  let clean = raw.replace(/[A-Za-z]:\\[^\s]+/g, '').replace(/\/[^\s]+\/[^\s]+/g, '');
  clean = clean.replace(/\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g, '[redacted]');
  clean = clean.replace(/\b[A-Z]{5}\d{4}[A-Z]\b/g, '[redacted]');
  clean = clean.replace(/[^\w .+\-×/()]/g, '').trim();
  return clean.slice(0, maxLen);
}

function sanitizeEventMetadata(
  raw: Record<string, unknown> | undefined
): Record<string, string | number | boolean> | undefined {
  if (!raw) return undefined;
  const out: Record<string, string | number | boolean> = {};
  const allowedStr = ['fileFormat', 'printSides', 'paperSize', 'printerModel', 'scanMode', 'photoSize', 'panOutputType', 'cardCategory', 'exportType', 'errorCode', 'appVersion'];
  const allowedNum = ['documentsCount', 'imagesCount', 'pagesCount', 'sheetsCount', 'copies', 'photoQty', 'cardsCount', 'sidesCount'];
  for (const k of allowedStr) {
    if (typeof raw[k] === 'string' && raw[k]) {
      out[k] = sanitizeSafeToken(raw[k], k === 'printerModel' ? 56 : k === 'errorCode' ? 32 : 24);
    }
  }
  for (const k of allowedNum) {
    if (typeof raw[k] === 'number' && Number.isFinite(raw[k]) && (raw[k] as number) >= 0) {
      out[k] = Math.round(raw[k] as number);
    }
  }
  if (typeof raw.enhancementUsed === 'boolean') out.enhancementUsed = raw.enhancementUsed;
  return Object.keys(out).length > 0 ? out : undefined;
}

function readTelemetryQueue(): TelemetryQueueFile {
  try {
    const p = getTelemetryFilePath();
    if (!fs.existsSync(p)) return { events: [], jobs: [] };
    const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as TelemetryQueueFile;
    return {
      events: Array.isArray(parsed.events) ? parsed.events.slice(-MAX_QUEUED_EVENTS) : [],
      jobs: Array.isArray(parsed.jobs) ? parsed.jobs.slice(-MAX_QUEUED_JOBS) : [],
    };
  } catch {
    return { events: [], jobs: [] };
  }
}

function writeTelemetryQueue(queue: TelemetryQueueFile): void {
  try {
    const p = getTelemetryFilePath();
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(
      p,
      JSON.stringify({
        events: queue.events.slice(-MAX_QUEUED_EVENTS),
        jobs: queue.jobs.slice(-MAX_QUEUED_JOBS),
      }),
      { mode: 0o600 }
    );
  } catch {
    // ignore disk failure for non-critical telemetry buffer
  }
}

function emitStatusUpdate(status: TrialAuthStatusInfo): void {
  currentStatusCache = status;
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send('trial:updated', status);
    }
  }
}

function evaluateEnvelopeLocally(env: StoredLeaseEnvelope | null, serverReachable = true): TrialAuthStatusInfo {
  const deviceId = getDeviceId();
  if (!TRIAL_AUTH_ENABLED) {
    return {
      enabled: false,
      authorized: true,
      state: 'disabled',
      deviceId,
      serverUrl: DEFAULT_TRIAL_SERVER_URL,
      online: true,
      message: 'Shop testing login is disabled.',
    };
  }

  if (!env) {
    return {
      enabled: true,
      authorized: false,
      state: 'logged_out',
      deviceId,
      serverUrl: DEFAULT_TRIAL_SERVER_URL,
      online: serverReachable,
      message: 'Please sign in with your shop testing credentials.',
    };
  }

  const verified = verifySignedLeaseToken(env.token, deviceId);
  if (!verified.ok) {
    return {
      enabled: true,
      authorized: false,
      state: 'invalid',
      deviceId,
      serverUrl: env.serverUrl,
      online: serverReachable,
      message: verified.error,
    };
  }

  const p = verified.payload;
  const nowMs = Date.now();
  const lastSeenMs = new Date(env.lastSeenUtc).getTime();
  const serverTimeMs = new Date(p.serverTimeUtc).getTime();

  // Detect significant system clock rollback (> 10 minutes behind last observed time)
  if (nowMs + 10 * 60_000 < Math.max(lastSeenMs, serverTimeMs)) {
    return {
      enabled: true,
      authorized: false,
      state: 'clock_tampered',
      deviceId,
      shopCode: p.shopCode,
      shopName: p.shopName,
      username: p.username,
      trialStartedAt: p.trialStartedAt,
      trialExpiresAt: p.trialExpiresAt,
      remainingDays: 0,
      lastVerifiedAt: env.lastVerifiedUtc,
      nextCheckAt: p.nextCheckAt,
      graceExpiresAt: p.graceExpiresAt,
      serverUrl: env.serverUrl,
      online: false,
      message: 'System clock appears rolled back. Connect to the internet to verify with server time.',
    };
  }

  // Advance high-water lastSeenUtc to resist clock rewind across restarts
  const newLastSeenIso = new Date(Math.max(nowMs, lastSeenMs, serverTimeMs)).toISOString();
  if (newLastSeenIso !== env.lastSeenUtc && nowMs > lastSeenMs + 60_000) {
    writeEnvelope(env.token, env.serverUrl, env.lastVerifiedUtc, newLastSeenIso);
  }

  const refMs = Math.max(nowMs, serverTimeMs, lastSeenMs);

  if (p.status === 'revoked') {
    return {
      enabled: true,
      authorized: false,
      state: 'revoked',
      deviceId,
      shopCode: p.shopCode,
      shopName: p.shopName,
      username: p.username,
      trialExpiresAt: p.trialExpiresAt,
      remainingDays: 0,
      serverUrl: env.serverUrl,
      online: serverReachable,
      message: 'Your shop access has been permanently revoked by the ePoint administrator.',
    };
  }

  if (p.status === 'blocked') {
    return {
      enabled: true,
      authorized: false,
      state: 'blocked',
      deviceId,
      shopCode: p.shopCode,
      shopName: p.shopName,
      username: p.username,
      trialExpiresAt: p.trialExpiresAt,
      remainingDays: computeRemainingDays(p.trialExpiresAt, refMs),
      serverUrl: env.serverUrl,
      online: serverReachable,
      message: 'Your shop account is temporarily blocked. Please contact the ePoint administrator.',
    };
  }

  const expiresMs = new Date(p.trialExpiresAt).getTime();
  if (p.status === 'expired' || refMs >= expiresMs) {
    return {
      enabled: true,
      authorized: false,
      state: 'expired',
      deviceId,
      shopCode: p.shopCode,
      shopName: p.shopName,
      username: p.username,
      trialStartedAt: p.trialStartedAt,
      trialExpiresAt: p.trialExpiresAt,
      remainingDays: 0,
      lastVerifiedAt: env.lastVerifiedUtc,
      serverUrl: env.serverUrl,
      online: serverReachable,
      message: 'Your 15-day testing period has expired. Please contact the ePoint administrator.',
    };
  }

  const nextCheckMs = new Date(p.nextCheckAt).getTime();
  const graceExpiresMs = new Date(p.graceExpiresAt).getTime();
  const remainingDays = computeRemainingDays(p.trialExpiresAt, refMs);
  const graceHoursRemaining = Math.max(0, Math.ceil((graceExpiresMs - refMs) / HOUR_MS));

  if (refMs > graceExpiresMs) {
    return {
      enabled: true,
      authorized: false,
      state: 'grace_expired',
      deviceId,
      shopCode: p.shopCode,
      shopName: p.shopName,
      username: p.username,
      trialStartedAt: p.trialStartedAt,
      trialExpiresAt: p.trialExpiresAt,
      remainingDays,
      lastVerifiedAt: env.lastVerifiedUtc,
      nextCheckAt: p.nextCheckAt,
      graceExpiresAt: p.graceExpiresAt,
      graceHoursRemaining: 0,
      serverUrl: env.serverUrl,
      online: false,
      message: `Offline grace period (${TRIAL_GRACE_PERIOD_HOURS} hours) expired. Please reconnect to the internet to verify shop access.`,
    };
  }

  if (!serverReachable || refMs > nextCheckMs) {
    return {
      enabled: true,
      authorized: true,
      state: 'grace',
      deviceId,
      shopCode: p.shopCode,
      shopName: p.shopName,
      username: p.username,
      trialStartedAt: p.trialStartedAt,
      trialExpiresAt: p.trialExpiresAt,
      remainingDays,
      lastVerifiedAt: env.lastVerifiedUtc,
      nextCheckAt: p.nextCheckAt,
      graceExpiresAt: p.graceExpiresAt,
      graceHoursRemaining,
      serverUrl: env.serverUrl,
      online: false,
      message: `Offline mode — ${graceHoursRemaining} hour(s) of offline grace remaining. Connect to sync status.`,
    };
  }

  return {
    enabled: true,
    authorized: true,
    state: 'active',
    deviceId,
    shopCode: p.shopCode,
    shopName: p.shopName,
    username: p.username,
    trialStartedAt: p.trialStartedAt,
    trialExpiresAt: p.trialExpiresAt,
    remainingDays,
    lastVerifiedAt: env.lastVerifiedUtc,
    nextCheckAt: p.nextCheckAt,
    graceExpiresAt: p.graceExpiresAt,
    graceHoursRemaining,
    serverUrl: env.serverUrl,
    online: true,
    message: `${remainingDays} day(s) remaining in your testing period.`,
  };
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { ok: res.ok, status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

export function getTrialAuthStatus(): TrialAuthStatusInfo {
  const status = evaluateEnvelopeLocally(readEnvelope(), currentStatusCache?.online ?? true);
  currentStatusCache = status;
  return status;
}

export function assertTrialAuthorizedForNewJob(): void {
  if (!TRIAL_AUTH_ENABLED) return;
  const st = getTrialAuthStatus();
  if (!st.authorized) {
    throw new Error(st.message || 'Shop testing account is not authorized to start new print jobs.');
  }
}

export async function registerShop(params: {
  fullName: string;
  email: string;
  password: string;
  serverUrl?: string;
}): Promise<{ ok: boolean; status: TrialAuthStatusInfo; message?: string; error?: string }> {
  const deviceId = getDeviceId();
  const fullName = params.fullName.trim();
  const email = params.email.trim().toLowerCase();
  const password = params.password;

  if (fullName.length < 2) {
    const status = getTrialAuthStatus();
    return { ok: false, status, error: 'Please enter your full name (at least 2 characters).' };
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    const status = getTrialAuthStatus();
    return { ok: false, status, error: 'Please enter a valid email address.' };
  }
  if (password.length < 8 || !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[0-9]/.test(password)) {
    const status = getTrialAuthStatus();
    return {
      ok: false,
      status,
      error: 'Password must be at least 8 characters and include uppercase, lowercase, and a number.',
    };
  }

  const rawUrl = params.serverUrl?.trim() || readEnvelope()?.serverUrl || DEFAULT_TRIAL_SERVER_URL;
  const urlCheck = normalizeServerUrl(rawUrl);
  if (!urlCheck.ok) {
    const status: TrialAuthStatusInfo = {
      enabled: true,
      authorized: false,
      state: 'logged_out',
      deviceId,
      serverUrl: rawUrl,
      online: false,
      message: urlCheck.error,
    };
    return { ok: false, status, error: urlCheck.error };
  }

  try {
    const res = await fetchJsonWithTimeout(`${urlCheck.url}/api/desktop/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName,
        email,
        password,
        deviceId,
        deviceName: getSafeDeviceLabel(),
        platform: process.platform,
        appVersion: app.getVersion(),
      }),
    });

    if (!res.ok || !res.data.ok) {
      const msg = String(res.data.error || 'Registration failed. Please check your details.');
      const status: TrialAuthStatusInfo = {
        enabled: true,
        authorized: false,
        state: 'logged_out',
        deviceId,
        serverUrl: urlCheck.url,
        online: true,
        message: msg,
      };
      return { ok: false, status, error: msg };
    }

    const msg = String(res.data.message || 'Registration successful. Please wait for admin approval.');
    const status: TrialAuthStatusInfo = {
      enabled: true,
      authorized: false,
      state: 'pending_approval',
      deviceId,
      serverUrl: urlCheck.url,
      online: true,
      message: msg,
    };
    emitStatusUpdate(status);
    return { ok: true, status, message: msg };
  } catch {
    const err = 'Unable to connect to the ePoint Trial server. Check internet connection and server URL.';
    const status: TrialAuthStatusInfo = {
      enabled: true,
      authorized: false,
      state: 'logged_out',
      deviceId,
      serverUrl: urlCheck.url,
      online: false,
      message: err,
    };
    return { ok: false, status, error: err };
  }
}

export async function loginShop(params: {
  email?: string;
  username?: string;
  password: string;
  serverUrl?: string;
}): Promise<{ ok: boolean; status: TrialAuthStatusInfo; error?: string }> {
  const deviceId = getDeviceId();
  const identifier = (params.email || params.username || '').trim();
  const rawUrl = params.serverUrl?.trim() || readEnvelope()?.serverUrl || DEFAULT_TRIAL_SERVER_URL;
  const urlCheck = normalizeServerUrl(rawUrl);
  if (!urlCheck.ok) {
    const status: TrialAuthStatusInfo = {
      enabled: true,
      authorized: false,
      state: 'logged_out',
      deviceId,
      serverUrl: rawUrl,
      online: false,
      message: urlCheck.error,
    };
    return { ok: false, status, error: urlCheck.error };
  }

  try {
    const res = await fetchJsonWithTimeout(`${urlCheck.url}/api/desktop/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: identifier,
        username: identifier,
        password: params.password,
        deviceId,
        deviceName: getSafeDeviceLabel(),
        platform: process.platform,
        appVersion: app.getVersion(),
      }),
    });

    if (!res.ok || !res.data.ok || typeof res.data.token !== 'string') {
      const msg = String(res.data.error || 'Login failed. Check your email address and password.');
      const code = String(res.data.code || '');
      const state: TrialAuthStatusInfo['state'] =
        code === 'PENDING_APPROVAL'
          ? 'pending_approval'
          : code === 'ACCOUNT_REJECTED'
            ? 'rejected'
            : code === 'TRIAL_EXPIRED'
              ? 'expired'
              : code === 'SHOP_BLOCKED'
                ? 'blocked'
                : code === 'SHOP_REVOKED'
                  ? 'revoked'
                  : 'logged_out';
      const status: TrialAuthStatusInfo = {
        enabled: true,
        authorized: false,
        state,
        deviceId,
        serverUrl: urlCheck.url,
        online: true,
        message: msg,
      };
      emitStatusUpdate(status);
      return { ok: false, status, error: msg };
    }

    const verified = verifySignedLeaseToken(res.data.token, deviceId);
    if (!verified.ok) {
      const status: TrialAuthStatusInfo = {
        enabled: true,
        authorized: false,
        state: 'invalid',
        deviceId,
        serverUrl: urlCheck.url,
        online: true,
        message: verified.error,
      };
      emitStatusUpdate(status);
      return { ok: false, status, error: verified.error };
    }

    const serverNow = verified.payload.serverTimeUtc;
    writeEnvelope(res.data.token, urlCheck.url, serverNow, serverNow);
    const status = evaluateEnvelopeLocally(readEnvelope(), true);
    emitStatusUpdate(status);
    recordUsageEvent('app_launch', 'general', 'ok', { appVersion: app.getVersion() });
    void flushTelemetryQueue();
    return { ok: true, status };
  } catch {
    const err = 'Unable to connect to the ePoint Trial server. Check internet connection and server URL.';
    const status: TrialAuthStatusInfo = {
      enabled: true,
      authorized: false,
      state: 'logged_out',
      deviceId,
      serverUrl: urlCheck.url,
      online: false,
      message: err,
    };
    return { ok: false, status, error: err };
  }
}

export async function verifyTrialNow(): Promise<{ ok: boolean; status: TrialAuthStatusInfo; error?: string }> {
  const env = readEnvelope();
  if (!TRIAL_AUTH_ENABLED || !env) {
    const status = getTrialAuthStatus();
    emitStatusUpdate(status);
    return { ok: status.authorized, status };
  }

  try {
    const res = await fetchJsonWithTimeout(`${env.serverUrl}/api/desktop/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.token}`,
      },
      body: JSON.stringify({ appVersion: app.getVersion() }),
    });

    if (!res.ok) {
      const code = String(res.data.code || '');
      const msg = String(res.data.error || 'Authorization revoked.');
      if (['PENDING_APPROVAL', 'ACCOUNT_REJECTED', 'SHOP_REVOKED', 'SHOP_BLOCKED', 'TRIAL_EXPIRED', 'DEVICE_DEACTIVATED', 'DEVICE_RELEASED', 'SHOP_DELETED'].includes(code)) {
        const mappedState: TrialAuthStatusInfo['state'] =
          code === 'PENDING_APPROVAL'
            ? 'pending_approval'
            : code === 'ACCOUNT_REJECTED'
              ? 'rejected'
              : code === 'TRIAL_EXPIRED'
                ? 'expired'
                : code === 'SHOP_BLOCKED'
                  ? 'blocked'
                  : code === 'SHOP_REVOKED'
                    ? 'revoked'
                    : 'device_revoked';
        // Preserve lease info? Clearing prevents further printing immediately on revoked/released device!
        if (['DEVICE_DEACTIVATED', 'DEVICE_RELEASED', 'SHOP_DELETED'].includes(code)) {
          clearEnvelope();
        }
        const status: TrialAuthStatusInfo = {
          enabled: true,
          authorized: false,
          state: mappedState,
          deviceId: getDeviceId(),
          serverUrl: env.serverUrl,
          online: true,
          message: msg,
        };
        emitStatusUpdate(status);
        return { ok: false, status, error: msg };
      }
      // Transient 5xx — fall back to offline grace check
      const graceStatus = evaluateEnvelopeLocally(env, false);
      emitStatusUpdate(graceStatus);
      return { ok: graceStatus.authorized, status: graceStatus, error: msg };
    }

    if (typeof res.data.token === 'string') {
      const verified = verifySignedLeaseToken(res.data.token, getDeviceId());
      if (verified.ok) {
        const serverNow = verified.payload.serverTimeUtc;
        writeEnvelope(res.data.token, env.serverUrl, serverNow, serverNow);
        const status = evaluateEnvelopeLocally(readEnvelope(), true);
        emitStatusUpdate(status);
        return { ok: status.authorized, status };
      }
    }
    const status = evaluateEnvelopeLocally(env, true);
    emitStatusUpdate(status);
    return { ok: status.authorized, status };
  } catch {
    // Network unreachable — enforce 12-hour offline grace safely
    const graceStatus = evaluateEnvelopeLocally(env, false);
    emitStatusUpdate(graceStatus);
    return { ok: graceStatus.authorized, status: graceStatus, error: graceStatus.message };
  }
}

export async function logoutShop(): Promise<TrialAuthStatusInfo> {
  const env = readEnvelope();
  if (env) {
    try {
      await flushTelemetryQueue();
      await fetchJsonWithTimeout(`${env.serverUrl}/api/desktop/logout`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.token}` },
      });
    } catch {
      // Best effort logout log — always clear local session
    }
  }
  clearEnvelope();
  const status = getTrialAuthStatus();
  emitStatusUpdate(status);
  return status;
}

export function recordUsageEvent(
  eventType: string,
  module: TrialModuleId,
  status = 'ok',
  metadata?: Record<string, unknown>
): void {
  if (!TRIAL_AUTH_ENABLED) return;
  const safeEvent = eventType.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 48);
  if (safeEvent.length < 2) return;
  const queue = readTelemetryQueue();
  queue.events.push({
    eventType: safeEvent,
    module,
    timestamp: new Date().toISOString(),
    status: status.slice(0, 24),
    metadata: sanitizeEventMetadata(metadata),
  });
  writeTelemetryQueue(queue);
  scheduleFlush();
}

export function recordPrintJobSummary(summary: QueuedJobSummary): void {
  if (!TRIAL_AUTH_ENABLED) return;
  const queue = readTelemetryQueue();
  const cleanSummary: QueuedJobSummary = {
    jobShortId: summary.jobShortId.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 24),
    module: summary.module,
    fileFormat: sanitizeSafeToken(summary.fileFormat || '', 12),
    documentsCount: Math.max(0, Math.round(summary.documentsCount || 1)),
    pagesCount: Math.max(0, Math.round(summary.pagesCount || 0)),
    sheetsCount: Math.max(0, Math.round(summary.sheetsCount || 0)),
    copies: Math.max(1, Math.round(summary.copies || 1)),
    printSides: summary.printSides === 'duplex' ? 'duplex' : 'single',
    paperSize: sanitizeSafeToken(summary.paperSize || 'A4', 24) || 'A4',
    printerModel: sanitizeSafeToken(summary.printerModel || '', 56),
    scanMode: sanitizeSafeToken(summary.scanMode || '', 24),
    photoSize: sanitizeSafeToken(summary.photoSize || '', 24),
    photoQty: Math.max(0, Math.round(summary.photoQty || 0)),
    cardCategory: summary.cardCategory || '',
    cardsCount: Math.max(0, Math.round(summary.cardsCount || 0)),
    status: summary.status,
    errorCode: sanitizeSafeToken(summary.errorCode || '', 32),
    spoolerConfirmed: Boolean(summary.spoolerConfirmed),
    submittedAt: summary.submittedAt,
    completedAt: summary.completedAt,
  };
  const idx = queue.jobs.findIndex((j) => j.jobShortId === cleanSummary.jobShortId);
  if (idx >= 0) queue.jobs[idx] = cleanSummary;
  else queue.jobs.push(cleanSummary);
  writeTelemetryQueue(queue);
  scheduleFlush();
}

function scheduleFlush(): void {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushTelemetryQueue();
  }, 2500);
}

export async function flushTelemetryQueue(): Promise<boolean> {
  if (!TRIAL_AUTH_ENABLED || flushing) return false;
  const env = readEnvelope();
  if (!env) return false;

  const queue = readTelemetryQueue();
  if (queue.events.length === 0 && queue.jobs.length === 0) return true;

  flushing = true;
  try {
    const eventsBatch = queue.events.slice(0, 100);
    const jobsBatch = queue.jobs.slice(0, 50);

    const res = await fetchJsonWithTimeout(`${env.serverUrl}/api/desktop/events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.token}`,
      },
      body: JSON.stringify({
        events: eventsBatch,
        jobs: jobsBatch,
        appVersion: app.getVersion(),
      }),
    });

    if (res.ok && res.data.ok) {
      const remaining = readTelemetryQueue();
      writeTelemetryQueue({
        events: remaining.events.slice(eventsBatch.length),
        jobs: remaining.jobs.slice(jobsBatch.length),
      });
      if (typeof res.data.shopStatus === 'string' && res.data.shopStatus !== 'active') {
        void verifyTrialNow();
      }
      return true;
    }
    return false;
  } catch {
    return false;
  } finally {
    flushing = false;
  }
}

export function startTrialAuthService(): void {
  if (!TRIAL_AUTH_ENABLED) return;
  const status = getTrialAuthStatus();
  emitStatusUpdate(status);

  // Immediately verify on startup if signed in
  if (readEnvelope()) {
    void verifyTrialNow().then((res) => {
      if (res.ok) {
        recordUsageEvent('app_launch', 'general', 'ok', { appVersion: app.getVersion() });
        void flushTelemetryQueue();
      }
    });
  }

  // Periodic online check every 6 hours while running
  if (periodicTimer) clearInterval(periodicTimer);
  periodicTimer = setInterval(() => {
    if (readEnvelope()) {
      void verifyTrialNow().then(() => flushTelemetryQueue());
    }
  }, TRIAL_CHECK_INTERVAL_HOURS * HOUR_MS);
}

export function stopTrialAuthService(): void {
  if (periodicTimer) {
    clearInterval(periodicTimer);
    periodicTimer = null;
  }
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
}
