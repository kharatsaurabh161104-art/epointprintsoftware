export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS print_jobs (
  id TEXT PRIMARY KEY,
  short_id TEXT NOT NULL,
  document_name TEXT NOT NULL,
  document_type TEXT NOT NULL,
  file_paths_json TEXT NOT NULL,
  file_count INTEGER NOT NULL DEFAULT 1,
  total_pages INTEGER NOT NULL DEFAULT 1,
  printed_pages INTEGER NOT NULL DEFAULT 1,
  page_range TEXT NOT NULL DEFAULT 'all',
  printer_name TEXT NOT NULL,
  copies INTEGER NOT NULL DEFAULT 1,
  print_sides TEXT NOT NULL DEFAULT 'single',
  duplex_binding TEXT NOT NULL DEFAULT 'none',
  paper_size TEXT NOT NULL DEFAULT 'Default',
  orientation TEXT NOT NULL DEFAULT 'auto',
  status TEXT NOT NULL,
  spooler_job_id INTEGER,
  spooler_status TEXT NOT NULL DEFAULT '',
  physical_verification_note TEXT NOT NULL DEFAULT '',
  error_code TEXT,
  error_message TEXT,
  warnings_json TEXT NOT NULL DEFAULT '[]',
  fingerprint TEXT NOT NULL,
  submitted_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_print_jobs_submitted_at ON print_jobs(submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_print_jobs_status ON print_jobs(status);
CREATE INDEX IF NOT EXISTS idx_print_jobs_document_name ON print_jobs(document_name);
CREATE INDEX IF NOT EXISTS idx_print_jobs_fingerprint ON print_jobs(fingerprint);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`;
