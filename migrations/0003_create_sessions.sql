-- Sign-in sessions: the cookie carries the raw token, this row its SHA-256
-- (QA inserts rows directly and sends the token in the shipsite_session cookie).
CREATE TABLE IF NOT EXISTS shipsite_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_sub TEXT NOT NULL,
  user_email TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user_sub ON shipsite_sessions (user_sub);
