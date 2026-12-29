import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import initSqlJs, { Database, SqlValue } from 'sql.js';
import { SCHEMA_SQL } from './migrations';

let dbInstance: Database | null = null;
let dbFilePath = '';

function locateWasmFile(): string {
  const candidates = [
    path.join(process.resourcesPath || '', 'sql-wasm.wasm'),
    path.join(app.getAppPath(), 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm'),
    path.join(process.resourcesPath || '', 'app.asar.unpacked', 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm'),
    path.join(__dirname, '..', 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm'),
  ];
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error('Could not locate sql-wasm.wasm for SQLite database.');
}

export async function initDatabase(): Promise<string> {
  if (dbInstance) return dbFilePath;

  const userDataDir = app.getPath('userData');
  fs.mkdirSync(userDataDir, { recursive: true });
  dbFilePath = path.join(userDataDir, 'epoint-print.db');

  const wasmPath = locateWasmFile();
  const wasmBinary = fs.readFileSync(wasmPath);

  const SQL = await initSqlJs({ wasmBinary: wasmBinary.buffer.slice(wasmBinary.byteOffset, wasmBinary.byteOffset + wasmBinary.byteLength) });

  if (fs.existsSync(dbFilePath)) {
    try {
      const existing = fs.readFileSync(dbFilePath);
      dbInstance = new SQL.Database(existing);
    } catch (err) {
      // Back up corrupt file and start clean rather than crashing the print desk
      const backupPath = `${dbFilePath}.corrupt-${Date.now()}`;
      try {
        fs.renameSync(dbFilePath, backupPath);
      } catch {
        // ignore backup failure
      }
      dbInstance = new SQL.Database();
      console.error('Failed to load existing SQLite DB, created fresh DB:', err);
    }
  } else {
    dbInstance = new SQL.Database();
  }

  dbInstance.run(SCHEMA_SQL);
  persistDatabase();
  return dbFilePath;
}

export function getDbPath(): string {
  return dbFilePath || path.join(app.getPath('userData'), 'epoint-print.db');
}

export function getDb(): Database {
  if (!dbInstance) {
    throw new Error('Database not initialized. Call initDatabase() first.');
  }
  return dbInstance;
}

export function persistDatabase(): void {
  if (!dbInstance || !dbFilePath) return;
  const data = dbInstance.export();
  const buffer = Buffer.from(data);
  const tmpPath = `${dbFilePath}.tmp`;
  fs.writeFileSync(tmpPath, buffer);
  fs.renameSync(tmpPath, dbFilePath);
}

export function runSql(sql: string, params: SqlValue[] = [], persist = true): void {
  const db = getDb();
  const stmt = db.prepare(sql);
  try {
    stmt.bind(params);
    stmt.step();
  } finally {
    stmt.free();
  }
  if (persist) {
    persistDatabase();
  }
}

export function queryAll<T extends Record<string, unknown>>(sql: string, params: SqlValue[] = []): T[] {
  const db = getDb();
  const stmt = db.prepare(sql);
  const rows: T[] = [];
  try {
    stmt.bind(params);
    while (stmt.step()) {
      rows.push(stmt.getAsObject() as T);
    }
  } finally {
    stmt.free();
  }
  return rows;
}

export function queryOne<T extends Record<string, unknown>>(sql: string, params: SqlValue[] = []): T | null {
  const rows = queryAll<T>(sql, params);
  return rows.length > 0 ? rows[0] : null;
}

export function closeDatabase(): void {
  if (!dbInstance) return;
  try {
    persistDatabase();
  } finally {
    dbInstance.close();
    dbInstance = null;
  }
}
