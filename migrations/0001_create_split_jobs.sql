-- Cloud split jobs (backend contract 0001): one row per paid cloud split.
CREATE TABLE IF NOT EXISTS shipsite_split_jobs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  stems INTEGER NOT NULL DEFAULT 2,
  prediction_id TEXT,
  stems_json TEXT,
  input_key TEXT,
  idempotency_key TEXT UNIQUE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_split_jobs_user ON shipsite_split_jobs (user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_split_jobs_expiry ON shipsite_split_jobs (expires_at);
