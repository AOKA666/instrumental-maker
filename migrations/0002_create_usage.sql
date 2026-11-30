-- Metered cloud usage (backend contract 0002): one row per account per month.
CREATE TABLE IF NOT EXISTS shipsite_usage (
  subject TEXT NOT NULL,
  period TEXT NOT NULL,
  cloud_runs INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (subject, period)
);
