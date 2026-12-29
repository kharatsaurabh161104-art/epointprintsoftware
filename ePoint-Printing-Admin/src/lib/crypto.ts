import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SignedTrialLeasePayload } from './types';

export const LEASE_PREFIX = 'EPOINT_TRIAL1';

function base64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlDecode(str: string): Buffer {
  const norm = str.replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4));
  return Buffer.from(norm + pad, 'base64');
}

export function hashPassword(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(plain: string, storedHash: string): boolean {
  if (!plain || !storedHash) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  const derived = crypto.scryptSync(plain, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

let cachedPrivateKey: crypto.KeyObject | null = null;
let cachedPublicKey: crypto.KeyObject | null = null;
let cachedPublicPem: string | null = null;

function normalizePem(raw: string): string {
  return raw.replace(/\\n/g, '\n').trim() + '\n';
}

export function loadSigningKeys(): {
  privateKey: crypto.KeyObject;
  publicKey: crypto.KeyObject;
  publicKeyPem: string;
} {
  if (cachedPrivateKey && cachedPublicKey && cachedPublicPem) {
    return { privateKey: cachedPrivateKey, publicKey: cachedPublicKey, publicKeyPem: cachedPublicPem };
  }

  let privPem = process.env.TRIAL_SIGNING_PRIVATE_KEY_PEM
    ? normalizePem(process.env.TRIAL_SIGNING_PRIVATE_KEY_PEM)
    : '';
  let pubPem = process.env.TRIAL_SIGNING_PUBLIC_KEY_PEM
    ? normalizePem(process.env.TRIAL_SIGNING_PUBLIC_KEY_PEM)
    : '';

  if (!privPem || !pubPem) {
    const dataDir = path.join(process.cwd(), 'data');
    const privPath = path.join(dataDir, 'trial-ed25519-private.pem');
    const pubPath = path.join(dataDir, 'trial-ed25519-public.pem');
    if (fs.existsSync(privPath) && fs.existsSync(pubPath)) {
      privPem = fs.readFileSync(privPath, 'utf8');
      pubPem = fs.readFileSync(pubPath, 'utf8');
    } else {
      throw new Error(
        'Missing Ed25519 trial signing keys. Set TRIAL_SIGNING_PRIVATE_KEY_PEM and TRIAL_SIGNING_PUBLIC_KEY_PEM or run "npm run keys:generate".'
      );
    }
  }

  cachedPrivateKey = crypto.createPrivateKey(privPem);
  cachedPublicKey = crypto.createPublicKey(pubPem);
  cachedPublicPem = pubPem;
  return { privateKey: cachedPrivateKey, publicKey: cachedPublicKey, publicKeyPem: cachedPublicPem };
}

export function signTrialLease(payload: SignedTrialLeasePayload): string {
  const { privateKey } = loadSigningKeys();
  const body = base64UrlEncode(JSON.stringify(payload));
  const msg = Buffer.from(`${LEASE_PREFIX}.${body}`, 'utf8');
  const sig = crypto.sign(null, msg, privateKey);
  return `${LEASE_PREFIX}.${body}.${base64UrlEncode(sig)}`;
}

export function verifyTrialLease(
  token: string
): { ok: true; payload: SignedTrialLeasePayload } | { ok: false; error: string } {
  if (typeof token !== 'string') return { ok: false, error: 'Missing authorization lease.' };
  const parts = token.trim().split('.');
  if (parts.length !== 3 || parts[0] !== LEASE_PREFIX) {
    return { ok: false, error: 'Invalid lease format.' };
  }
  const [, body, sigB64] = parts;
  let sig: Buffer;
  try {
    sig = base64UrlDecode(sigB64);
  } catch {
    return { ok: false, error: 'Corrupted lease signature.' };
  }
  const { publicKey } = loadSigningKeys();
  const msg = Buffer.from(`${LEASE_PREFIX}.${body}`, 'utf8');
  if (!crypto.verify(null, msg, publicKey, sig)) {
    return { ok: false, error: 'Authorization lease signature verification failed.' };
  }
  try {
    const payload = JSON.parse(base64UrlDecode(body).toString('utf8')) as SignedTrialLeasePayload;
    if (!payload || payload.v !== 1 || !payload.shopId || !payload.deviceId) {
      return { ok: false, error: 'Incomplete authorization lease payload.' };
    }
    return { ok: true, payload };
  } catch {
    return { ok: false, error: 'Invalid authorization lease payload.' };
  }
}

export interface AdminSessionPayload {
  v: 1;
  adminId: string;
  username: string;
  email: string;
  name: string;
  role: 'super_admin';
  iat: number;
  exp: number;
}

function getSessionSecret(): Buffer {
  const raw = process.env.SESSION_SECRET || '';
  if (raw.length >= 16) {
    return crypto.createHash('sha256').update(raw).digest();
  }
  // Safe fallback ONLY for local dev/test — production MUST set SESSION_SECRET!
  if (process.env.NODE_ENV === 'production' && !process.env.ALLOW_EPHEMERAL_SECRET) {
    throw new Error('SESSION_SECRET environment variable must be set (min 16 characters).');
  }
  return crypto.createHash('sha256').update(`dev-ephemeral-${process.cwd()}`).digest();
}

export function createAdminSessionToken(admin: {
  _id: string;
  username: string;
  email: string;
  name: string;
  role: 'super_admin';
}): string {
  const now = Math.floor(Date.now() / 1000);
  const payload: AdminSessionPayload = {
    v: 1,
    adminId: admin._id,
    username: admin.username,
    email: admin.email,
    name: admin.name,
    role: admin.role,
    iat: now,
    exp: now + 60 * 60 * 24, // 24-hour session
  };
  const body = base64UrlEncode(JSON.stringify(payload));
  const sig = crypto.createHmac('sha256', getSessionSecret()).update(body).digest();
  return `${body}.${base64UrlEncode(sig)}`;
}

export function verifyAdminSessionToken(token: string | undefined): AdminSessionPayload | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sigB64] = parts;
  let actualSig: Buffer;
  try {
    actualSig = base64UrlDecode(sigB64);
  } catch {
    return null;
  }
  const expectedSig = crypto.createHmac('sha256', getSessionSecret()).update(body).digest();
  if (actualSig.length !== expectedSig.length || !crypto.timingSafeEqual(actualSig, expectedSig)) {
    return null;
  }
  try {
    const payload = JSON.parse(base64UrlDecode(body).toString('utf8')) as AdminSessionPayload;
    if (!payload || payload.v !== 1 || !payload.adminId) return null;
    if (payload.exp <= Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}
