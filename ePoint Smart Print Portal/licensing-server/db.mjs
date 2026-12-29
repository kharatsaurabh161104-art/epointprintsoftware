import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { sha256Hex, randomId } from './crypto.mjs';

export function openLicenseDb(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(dataDir, 'licenses.db');
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS licenses (
      id TEXT PRIMARY KEY,
      key_hash TEXT UNIQUE NOT NULL,
      key_hint TEXT NOT NULL,
      license_type TEXT NOT NULL DEFAULT 'private_personal_beta',
      mode TEXT NOT NULL DEFAULT 'online_revocable',
      customer_label TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      device_limit INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'active',
      expires_at TEXT,
      check_interval_days INTEGER NOT NULL DEFAULT 7,
      grace_period_days INTEGER NOT NULL DEFAULT 30,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      revoked_at TEXT
    );

    CREATE TABLE IF NOT EXISTS activations (
      id TEXT PRIMARY KEY,
      license_id TEXT NOT NULL,
      device_id TEXT NOT NULL,
      device_label TEXT NOT NULL DEFAULT '',
      app_version TEXT NOT NULL DEFAULT '',
      first_activated_at TEXT NOT NULL,
      last_verified_at TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      reset_at TEXT,
      UNIQUE(license_id, device_id),
      FOREIGN KEY (license_id) REFERENCES licenses(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_type TEXT NOT NULL,
      license_id TEXT,
      device_id TEXT,
      detail TEXT NOT NULL DEFAULT '',
      ip_hash TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admin_sessions (
      token_hash TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_licenses_status ON licenses(status);
    CREATE INDEX IF NOT EXISTS idx_activations_license ON activations(license_id, is_active);
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at DESC);
  `);

  const writeAudit = (eventType, licenseId, deviceId, detail, ip = '') => {
    const stmt = db.prepare(`
      INSERT INTO audit_log (event_type, license_id, device_id, detail, ip_hash, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      eventType,
      licenseId || null,
      deviceId || null,
      String(detail || '').slice(0, 400),
      ip ? sha256Hex(ip).slice(0, 16) : '',
      new Date().toISOString()
    );
  };

  const createSession = (ttlHours = 12) => {
    const token = randomId(32);
    const now = new Date();
    const exp = new Date(now.getTime() + ttlHours * 3600 * 1000);
    db.prepare('INSERT INTO admin_sessions (token_hash, created_at, expires_at) VALUES (?, ?, ?)').run(
      sha256Hex(token),
      now.toISOString(),
      exp.toISOString()
    );
    return { token, expiresAt: exp.toISOString() };
  };

  const validateSession = (token) => {
    if (!token) return false;
    const row = db
      .prepare('SELECT token_hash, expires_at FROM admin_sessions WHERE token_hash = ?')
      .get(sha256Hex(token));
    if (!row) return false;
    if (new Date(row.expires_at).getTime() <= Date.now()) {
      db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').run(row.token_hash);
      return false;
    }
    return true;
  };

  const deleteSession = (token) => {
    if (!token) return;
    db.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').run(sha256Hex(token));
  };

  return { db, dbPath, writeAudit, createSession, validateSession, deleteSession };
}
