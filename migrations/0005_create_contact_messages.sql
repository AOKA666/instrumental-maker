-- Contact form messages (the site has no mail provider; the inbox is this
-- table, rate-limited by ip_hash).
CREATE TABLE IF NOT EXISTS shipsite_contact_messages (
  id TEXT PRIMARY KEY,
  name TEXT,
  email TEXT NOT NULL,
  topic TEXT,
  message TEXT NOT NULL,
  ip_hash TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_contact_created ON shipsite_contact_messages (created_at);
CREATE INDEX IF NOT EXISTS idx_contact_ip ON shipsite_contact_messages (ip_hash, created_at);
