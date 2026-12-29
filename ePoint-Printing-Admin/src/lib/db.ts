import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';

declare global {
  // eslint-disable-next-line no-var
  var __epointPgPool: Pool | undefined;
  // eslint-disable-next-line no-var
  var __epointPgSchemaReady: Promise<void> | undefined;
}

function buildPoolConfig() {
  const rawUrl = process.env.DATABASE_URL;
  if (!rawUrl) {
    throw new Error('DATABASE_URL environment variable is not configured.');
  }

  let ssl: false | { rejectUnauthorized: boolean; ca?: string } | undefined;
  const parsed = new URL(rawUrl);
  const sslMode = (parsed.searchParams.get('sslmode') || '').toLowerCase();
  const isLocal = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';

  // Strip sslmode so pg doesn't override our explicit ssl object behavior
  parsed.searchParams.delete('sslmode');

  if (process.env.DATABASE_CA_CERT) {
    ssl = {
      ca: process.env.DATABASE_CA_CERT.replace(/\\n/g, '\n'),
      rejectUnauthorized: true,
    };
  } else if (sslMode === 'require' || sslMode === 'verify-ca' || sslMode === 'verify-full' || (!isLocal && sslMode !== 'disable')) {
    ssl = { rejectUnauthorized: false };
  } else {
    ssl = false;
  }

  return {
    connectionString: parsed.toString(),
    ssl,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 12_000,
  };
}

export function getPool(): Pool {
  if (!global.__epointPgPool) {
    global.__epointPgPool = new Pool(buildPoolConfig());
  }
  return global.__epointPgPool;
}

export async function resetPgConnectionForTests(): Promise<void> {
  if (global.__epointPgPool) {
    await global.__epointPgPool.end().catch(() => {});
  }
  global.__epointPgPool = undefined;
  global.__epointPgSchemaReady = undefined;
}

const SCHEMA_SQL = `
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
);

CREATE TABLE IF NOT EXISTS shops (
  id TEXT PRIMARY KEY,
  shop_code TEXT NOT NULL UNIQUE,
  shop_name TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  mobile_number TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  trial_duration_days INTEGER NOT NULL DEFAULT 15,
  max_devices INTEGER NOT NULL DEFAULT 2,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_login_at TIMESTAMPTZ NULL,
  last_online_at TIMESTAMPTZ NULL,
  last_app_version TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  signup_device_id TEXT NULL,
  has_prior_device_trial BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_shops_email_unique
  ON shops (email)
  WHERE email <> '';
CREATE INDEX IF NOT EXISTS idx_shops_status ON shops (status);

CREATE TABLE IF NOT EXISTS shop_devices (
  id TEXT PRIMARY KEY,
  shop_id TEXT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  device_name TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'win32',
  app_version TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  registered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_online_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deactivated_at TIMESTAMPTZ NULL,
  released_at TIMESTAMPTZ NULL,
  UNIQUE (shop_id, device_id)
);

CREATE INDEX IF NOT EXISTS idx_shop_devices_shop_status ON shop_devices (shop_id, status);
CREATE INDEX IF NOT EXISTS idx_shop_devices_device_id ON shop_devices (device_id);

CREATE TABLE IF NOT EXISTS trial_subscriptions (
  id TEXT PRIMARY KEY,
  shop_id TEXT NOT NULL UNIQUE REFERENCES shops(id) ON DELETE CASCADE,
  duration_days INTEGER NOT NULL DEFAULT 15,
  trial_started_at TIMESTAMPTZ NULL,
  trial_expires_at TIMESTAMPTZ NULL,
  status TEXT NOT NULL DEFAULT 'pending_first_login',
  extended_days_total INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_trial_subs_status_expires ON trial_subscriptions (status, trial_expires_at);

CREATE TABLE IF NOT EXISTS usage_events (
  id TEXT PRIMARY KEY,
  shop_id TEXT NOT NULL,
  shop_code TEXT NOT NULL,
  shop_name TEXT NOT NULL,
  device_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  module TEXT NOT NULL,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  server_received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_usage_events_shop_ts ON usage_events (shop_id, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_usage_events_module_ts ON usage_events (module, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_usage_events_type_ts ON usage_events (event_type, timestamp DESC);

CREATE TABLE IF NOT EXISTS print_job_summaries (
  id TEXT PRIMARY KEY,
  shop_id TEXT NOT NULL,
  shop_code TEXT NOT NULL,
  shop_name TEXT NOT NULL,
  device_id TEXT NOT NULL,
  job_short_id TEXT NOT NULL,
  module TEXT NOT NULL,
  file_format TEXT NOT NULL DEFAULT '',
  documents_count INTEGER NOT NULL DEFAULT 1,
  pages_count INTEGER NOT NULL DEFAULT 0,
  sheets_count INTEGER NOT NULL DEFAULT 0,
  copies INTEGER NOT NULL DEFAULT 1,
  print_sides TEXT NOT NULL DEFAULT 'single',
  paper_size TEXT NOT NULL DEFAULT 'A4',
  printer_model TEXT NOT NULL DEFAULT '',
  scan_mode TEXT NOT NULL DEFAULT '',
  photo_size TEXT NOT NULL DEFAULT '',
  photo_qty INTEGER NOT NULL DEFAULT 0,
  card_category TEXT NOT NULL DEFAULT '',
  cards_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  error_code TEXT NOT NULL DEFAULT '',
  spooler_confirmed BOOLEAN NOT NULL DEFAULT FALSE,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ NULL,
  UNIQUE (shop_id, job_short_id)
);

CREATE INDEX IF NOT EXISTS idx_print_jobs_shop_sub ON print_job_summaries (shop_id, submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_print_jobs_mod_status ON print_job_summaries (module, status, submitted_at DESC);

CREATE TABLE IF NOT EXISTS activity_logs (
  id TEXT PRIMARY KEY,
  shop_id TEXT NOT NULL,
  shop_code TEXT NOT NULL,
  shop_name TEXT NOT NULL,
  device_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  module TEXT NOT NULL,
  status TEXT NOT NULL,
  message TEXT NOT NULL,
  timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_activity_logs_shop_ts ON activity_logs (shop_id, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_activity_logs_event_ts ON activity_logs (event_type, timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_activity_logs_device_ts ON activity_logs (device_id, timestamp DESC);

CREATE TABLE IF NOT EXISTS admin_audit_logs (
  id TEXT PRIMARY KEY,
  admin_id TEXT NOT NULL,
  admin_username TEXT NOT NULL,
  action TEXT NOT NULL,
  target_shop_id TEXT NULL,
  target_shop_code TEXT NULL,
  details TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_created ON admin_audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_audit_shop ON admin_audit_logs (target_shop_id, created_at DESC);
`;

export async function ensureSchema(): Promise<Pool> {
  const pool = getPool();
  if (!global.__epointPgSchemaReady) {
    global.__epointPgSchemaReady = pool.query(SCHEMA_SQL).then(() => undefined).catch((err) => {
      global.__epointPgSchemaReady = undefined;
      throw err;
    });
  }
  await global.__epointPgSchemaReady;
  return pool;
}

export async function dbQuery<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[]
): Promise<QueryResult<T>> {
  const pool = await ensureSchema();
  return pool.query<T>(text, params);
}

export async function withClient<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const pool = await ensureSchema();
  const client = await pool.connect();
  try {
    return await fn(client);
  } finally {
    client.release();
  }
}
