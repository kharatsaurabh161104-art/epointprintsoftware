/**
 * CLI Super Admin creator for Aiven / PostgreSQL — idempotent, NO public registration, NO hardcoded passwords.
 * Usage:
 *   ADMIN_USERNAME=admin ADMIN_EMAIL=admin@example.com ADMIN_NAME="Super Admin" ADMIN_PASSWORD="StrongPassword!" npm run admin:create
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';

function loadEnvLocal() {
  const envPath = path.join(process.cwd(), '.env.local');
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
  if (!rawUrl) {
    console.error('Error: DATABASE_URL must be set in .env.local or environment.');
    process.exit(1);
  }
  const parsed = new URL(rawUrl);
  const sslMode = (parsed.searchParams.get('sslmode') || '').toLowerCase();
  const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  parsed.searchParams.delete('sslmode');
  const ssl = process.env.DATABASE_CA_CERT
    ? { ca: process.env.DATABASE_CA_CERT.replace(/\\n/g, '\n'), rejectUnauthorized: true }
    : sslMode === 'require' || (!isLocal && sslMode !== 'disable')
      ? { rejectUnauthorized: false }
      : false;
  return new Pool({ connectionString: parsed.toString(), ssl });
}

loadEnvLocal();
const username = (process.env.ADMIN_USERNAME || '').trim().toLowerCase();
const email = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
const name = (process.env.ADMIN_NAME || 'ePoint Super Admin').trim();
const password = process.env.ADMIN_PASSWORD || '';

if (!username || !email || password.length < 8) {
  console.error('Error: Set ADMIN_USERNAME, ADMIN_EMAIL, and ADMIN_PASSWORD (min 8 characters).');
  process.exit(1);
}

const pool = makePool();
try {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS admins (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'super_admin',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_login_at TIMESTAMPTZ NULL
    )
  `);

  const existing = await pool.query(`SELECT id, username, email FROM admins WHERE username=$1 OR email=$2 LIMIT 1`, [username, email]);
  if (existing.rows.length > 0) {
    console.log(`Admin already exists: "${existing.rows[0].username}" (${existing.rows[0].email}) — skipped.`);
  } else {
    await pool.query(
      `INSERT INTO admins (id, username, email, name, password_hash, role, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,'super_admin',NOW(),NOW())`,
      [crypto.randomUUID(), username, email, name, hashPassword(password)]
    );
    console.log(`Super admin "${username}" (${email}) seeded successfully in PostgreSQL.`);
  }
} catch (err) {
  console.error('Failed to seed admin:', err.message);
  process.exit(1);
} finally {
  await pool.end();
}
