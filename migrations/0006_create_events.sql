-- Analytics events from lib/track.ts (90-day retention, pruned by the Worker).
CREATE TABLE IF NOT EXISTS shipsite_events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  path TEXT,
  props TEXT,
  visitor TEXT,
  occurred_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_occurred ON shipsite_events (occurred_at);
CREATE INDEX IF NOT EXISTS idx_events_visitor ON shipsite_events (visitor, occurred_at);
