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

export function normalizePem(raw: string, varName = 'PEM'): string {
  let s = raw.trim();
  // Strip accidental surrounding quote pairs (e.g. "..." or '...') from env UI paste
  while (
    s.length >= 2 &&
    ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))
  ) {
    s = s.slice(1, -1).trim();
  }

  // Handle double-escaped (\\r\\n, \\n), single-escaped (\r\n, \n), and Windows CRLF
  s = s
    .replace(/\\\\r\\\\n/g, '\n')
    .replace(/\\\\n/g, '\n')
    .replace(/\\\\r/g, '\n')
    .replace(/\\r\\n/g, '\n')
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\n')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();

  // Re-wrap PEM cleanly at 64-char lines (fixes space-collapsed single-line paste in cloud UIs)
  const pemMatch = s.match(/^-----(BEGIN [A-Z0-9 ]+)-----\s*([\s\S]+?)\s*-----(END [A-Z0-9 ]+)-----$/);
  if (!pemMatch) {
    throw new Error(`Invalid PEM format in ${varName}: expected BEGIN/END PEM headers.`);
  }
  const [, beginLabel, rawBody, endLabel] = pemMatch;
  if (beginLabel.replace(/^BEGIN /, '') !== endLabel.replace(/^END /, '')) {
    throw new Error(`Invalid PEM format in ${varName}: mismatched BEGIN/END headers.`);
  }

  const base64Body = rawBody.replace(/\s+/g, '');
  if (!base64Body || !/^[A-Za-z0-9+/=]+$/.test(base64Body)) {
    throw new Error(`Invalid PEM base64 content in ${varName}.`);
  }

  const wrappedLines = base64Body.match(/.{1,64}/g) || [base64Body];
  return `-----${beginLabel}-----\n${wrappedLines.join('\n')}\n-----${endLabel}-----\n`;
}

export function loadSigningKeys(): {
  privateKey: crypto.KeyObject;
  publicKey: crypto.KeyObject;
  publicKeyPem: string;
} {
  if (cachedPrivateKey && cachedPublicKey && cachedPublicPem) {
    return { privateKey: cachedPrivateKey, publicKey: cachedPublicKey, publicKeyPem: cachedPublicPem };
  }

  const rawPriv = process.env.TRIAL_SIGNING_PRIVATE_KEY_PEM || '';
  const rawPub = process.env.TRIAL_SIGNING_PUBLIC_KEY_PEM || '';

  let privPem = '';
  let pubPem = '';

  if (rawPriv.trim() || rawPub.trim()) {
    if (!rawPriv.trim() || !rawPub.trim()) {
      const missing = !rawPriv.trim() ? 'TRIAL_SIGNING_PRIVATE_KEY_PEM' : 'TRIAL_SIGNING_PUBLIC_KEY_PEM';
      throw new Error(`Missing Ed25519 trial signing key: ${missing} is not set.`);
    }
    privPem = normalizePem(rawPriv, 'TRIAL_SIGNING_PRIVATE_KEY_PEM');
    pubPem = normalizePem(rawPub, 'TRIAL_SIGNING_PUBLIC_KEY_PEM');
  } else {
    const dataDir = path.join(process.cwd(), 'data');
    const privPath = path.join(dataDir, 'trial-ed25519-private.pem');
    const pubPath = path.join(dataDir, 'trial-ed25519-public.pem');
    if (fs.existsSync(privPath) && fs.existsSync(pubPath)) {
      privPem = normalizePem(fs.readFileSync(privPath, 'utf8'), 'data/trial-ed25519-private.pem');
      pubPem = normalizePem(fs.readFileSync(pubPath, 'utf8'), 'data/trial-ed25519-public.pem');
    } else {
      throw new Error(
        'Missing Ed25519 trial signing keys. Set TRIAL_SIGNING_PRIVATE_KEY_PEM and TRIAL_SIGNING_PUBLIC_KEY_PEM or run "npm run keys:generate".'
      );
    }
  }

  let privateKey: crypto.KeyObject;
  let publicKey: crypto.KeyObject;
  try {
    privateKey = crypto.createPrivateKey({ key: privPem, format: 'pem', type: 'pkcs8' });
  } catch {
    throw new Error('TRIAL_SIGNING_PRIVATE_KEY_PEM could not be decoded as a valid PKCS#8 Ed25519 private key.');
  }
  try {
    publicKey = crypto.createPublicKey({ key: pubPem, format: 'pem', type: 'spki' });
  } catch {
    throw new Error('TRIAL_SIGNING_PUBLIC_KEY_PEM could not be decoded as a valid SPKI Ed25519 public key.');
  }

  if (privateKey.asymmetricKeyType !== 'ed25519') {
    throw new Error('TRIAL_SIGNING_PRIVATE_KEY_PEM must be an Ed25519 key.');
  }
  if (publicKey.asymmetricKeyType !== 'ed25519') {
    throw new Error('TRIAL_SIGNING_PUBLIC_KEY_PEM must be an Ed25519 key.');
  }

  const derivedDer = crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'der' });
  const providedDer = publicKey.export({ type: 'spki', format: 'der' });
  if (!derivedDer.equals(providedDer)) {
    throw new Error('TRIAL_SIGNING_PRIVATE_KEY_PEM and TRIAL_SIGNING_PUBLIC_KEY_PEM do not match the same keypair.');
  }

  cachedPrivateKey = privateKey;
  cachedPublicKey = publicKey;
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
