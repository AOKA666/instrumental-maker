-- The contact inbox carries the platform's row contract as well as the site's
-- own columns: path (where the form was sent from) and payload (the JSON a
-- Studio inbox reads: name, email, message). Created with IF NOT EXISTS so a
-- database where worker.mjs's email handler already made the table is left
-- alone, and stored in that shape (id "msg_" + 16 hex, path, payload,
-- name/email/message as their own columns, created_at in ISO 8601 with
-- milliseconds — the format created_at > ? comparisons rely on).
CREATE TABLE IF NOT EXISTS shipsite_contact_messages (
  id TEXT PRIMARY KEY,
  path TEXT,
  payload TEXT,
  name TEXT,
  email TEXT,
  topic TEXT,
  message TEXT,
  ip_hash TEXT,
  created_at TEXT NOT NULL
);
