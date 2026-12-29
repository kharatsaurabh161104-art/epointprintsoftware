import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const TOKEN_PREFIX = 'EPOINT1';
export const KEY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no ambiguous 0/O/1/I

export function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input, 'utf8');
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlDecode(str) {
  const norm = String(str).replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4));
  return Buffer.from(norm + pad, 'base64');
}

export function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

export function generateActivationKey(prefix = 'EPBT') {
  const group = () => {
    let out = '';
    const bytes = crypto.randomBytes(4);
    for (let i = 0; i < 4; i++) {
      out += KEY_ALPHABET[bytes[i] % KEY_ALPHABET.length];
    }
    return out;
  };
  return `${prefix}-${group()}-${group()}-${group()}-${group()}`;
}

export function normalizeActivationKey(raw) {
  return String(raw || '').trim().toUpperCase().replace(/\s+/g, '');
}

export function normalizeDeviceId(raw) {
  return String(raw || '').trim().toUpperCase().replace(/\s+/g, '');
}

export function isValidDeviceId(raw) {
  return /^EP-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/.test(normalizeDeviceId(raw));
}

export function keyHintFromKey(key) {
  const norm = normalizeActivationKey(key);
  const parts = norm.split('-');
  if (parts.length >= 3) {
    return `${parts[0]}-${parts[1]}-••••-${parts[parts.length - 1]}`;
  }
  return norm.slice(0, 6) + '••••';
}

export function hashPassword(plainPassword) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(plainPassword), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(plainPassword, storedHash) {
  if (!plainPassword || !storedHash || !storedHash.includes(':')) return false;
  const [salt, hexHash] = storedHash.split(':');
  const derived = crypto.scryptSync(String(plainPassword), salt, 64);
  const expected = Buffer.from(hexHash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function normalizeEnvPem(raw) {
  if (!raw) return '';
  return raw.includes('BEGIN ') ? raw.replace(/\\n/g, '\n') : Buffer.from(raw, 'base64').toString('utf8');
}

export function loadOrCreateEd25519KeyPair(dataDir) {
  const envPriv = normalizeEnvPem(process.env.LICENSE_PRIVATE_KEY_PEM || '');
  const envPub = normalizeEnvPem(process.env.LICENSE_PUBLIC_KEY_PEM || '');
  if (envPriv) {
    const privateKey = crypto.createPrivateKey(envPriv);
    const publicKey = envPub
      ? crypto.createPublicKey(envPub)
      : crypto.createPublicKey(privateKey);
    const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
    return { privateKey, publicKey, publicKeyPem, source: 'env' };
  }

  fs.mkdirSync(dataDir, { recursive: true });
  const privPath = path.join(dataDir, 'ed25519-private.pem');
  const pubPath = path.join(dataDir, 'ed25519-public.pem');

  if (fs.existsSync(privPath) && fs.existsSync(pubPath)) {
    const privateKeyPem = fs.readFileSync(privPath, 'utf8');
    const publicKeyPem = fs.readFileSync(pubPath, 'utf8');
    return {
      privateKey: crypto.createPrivateKey(privateKeyPem),
      publicKey: crypto.createPublicKey(publicKeyPem),
      publicKeyPem,
      source: 'file',
      privPath,
      pubPath,
    };
  }

  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  fs.writeFileSync(privPath, privateKeyPem, { mode: 0o600 });
  fs.writeFileSync(pubPath, publicKeyPem, { mode: 0o644 });
  return { privateKey, publicKey, publicKeyPem, source: 'generated', privPath, pubPath };
}

export function signLicenseToken(payload, privateKey) {
  const body = base64UrlEncode(JSON.stringify(payload));
  const message = Buffer.from(`${TOKEN_PREFIX}.${body}`, 'utf8');
  const sig = crypto.sign(null, message, privateKey);
  return `${TOKEN_PREFIX}.${body}.${base64UrlEncode(sig)}`;
}

export function verifyLicenseToken(token, publicKey) {
  if (typeof token !== 'string') return { ok: false, error: 'Token must be a string.' };
  const trimmed = token.trim();
  const parts = trimmed.split('.');
  if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX) {
    return { ok: false, error: 'Invalid license token format.' };
  }
  const [, body, sigB64] = parts;
  let sig;
  try {
    sig = base64UrlDecode(sigB64);
  } catch {
    return { ok: false, error: 'Malformed license signature encoding.' };
  }
  const message = Buffer.from(`${TOKEN_PREFIX}.${body}`, 'utf8');
  const valid = crypto.verify(null, message, publicKey, sig);
  if (!valid) {
    return { ok: false, error: 'License signature verification failed.' };
  }
  try {
    const payload = JSON.parse(base64UrlDecode(body).toString('utf8'));
    if (!payload || payload.v !== 1) {
      return { ok: false, error: 'Unsupported license token version.' };
    }
    return { ok: true, payload };
  } catch {
    return { ok: false, error: 'Malformed license payload.' };
  }
}

export function randomId(bytes = 12) {
  return crypto.randomBytes(bytes).toString('hex');
}
