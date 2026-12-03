// Idempotent schema bootstrap for the site's D1, generated from migrations/
// 0001-0006. The real databases are migrated with `wrangler d1 migrations
// apply` (migrations/ is the record); this only heals a fresh or unmigrated
// D1 (QA's local smoke environment, a newly created binding) so /api answers
// instead of SQLITE_ERROR no-such-table. Best-effort: never throws, retries
// on the next /api call after a failure.
import { withTimeout } from "./util.mjs";

const DDL = [
  "CREATE TABLE IF NOT EXISTS shipsite_split_jobs ( id TEXT PRIMARY KEY, user_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued', stems INTEGER NOT NULL DEFAULT 2, prediction_id TEXT, stems_json TEXT, input_key TEXT, idempotency_key TEXT UNIQUE, created_at TEXT NOT NULL, expires_at TEXT NOT NULL )",
  "CREATE INDEX IF NOT EXISTS idx_split_jobs_user ON shipsite_split_jobs (user_id, created_at)",
  "CREATE INDEX IF NOT EXISTS idx_split_jobs_expiry ON shipsite_split_jobs (expires_at)",
  "CREATE TABLE IF NOT EXISTS shipsite_usage ( subject TEXT NOT NULL, period TEXT NOT NULL, cloud_runs INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (subject, period) )",
  "CREATE TABLE IF NOT EXISTS shipsite_sessions ( id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, user_sub TEXT NOT NULL, user_email TEXT NOT NULL, user_name TEXT, expires_at TEXT NOT NULL )",
  "CREATE INDEX IF NOT EXISTS idx_sessions_user_sub ON shipsite_sessions (user_sub)",
  "CREATE TABLE IF NOT EXISTS shipsite_subscriptions ( user_sub TEXT PRIMARY KEY, tier TEXT NOT NULL DEFAULT 'free', billing_period TEXT, status TEXT NOT NULL DEFAULT 'free', current_period_end TEXT, provider TEXT, provider_customer_id TEXT, amount_usd REAL, updated_at TEXT NOT NULL )",
  "CREATE TABLE IF NOT EXISTS shipsite_contact_messages ( id TEXT PRIMARY KEY, name TEXT, email TEXT NOT NULL, topic TEXT, message TEXT NOT NULL, ip_hash TEXT, created_at TEXT NOT NULL )",
  "CREATE INDEX IF NOT EXISTS idx_contact_created ON shipsite_contact_messages (created_at)",
  "CREATE INDEX IF NOT EXISTS idx_contact_ip ON shipsite_contact_messages (ip_hash, created_at)",
  "CREATE TABLE IF NOT EXISTS shipsite_events ( id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT, props TEXT, visitor TEXT, occurred_at TEXT NOT NULL )",
  "CREATE INDEX IF NOT EXISTS idx_events_occurred ON shipsite_events (occurred_at)",
  "CREATE INDEX IF NOT EXISTS idx_events_visitor ON shipsite_events (visitor, occurred_at)",
];

let ready = null;
export async function ensureSchema(env) {
  if (!env.DB) return;
  if (!ready) {
    // Bounded: a D1 binding that never answers must not hold every /api call
    // (and with it the account page's lookups) open past the page budget. On
    // a timeout the cache resets so the next call retries the bootstrap.
    ready = (async () => {
      // Heal a table created before migrations/0007 (no user_name column):
      // refused when the column already exists, failed when the table does
      // not exist yet — both fine, the batch below covers either state.
      await env.DB.prepare("ALTER TABLE shipsite_sessions ADD COLUMN user_name TEXT").run().catch(() => null);
      await withTimeout(env.DB.batch(DDL.map((sql) => env.DB.prepare(sql))), 8000, "schema_bootstrap");
      return true;
    })().catch((error) => {
      ready = null;
      console.warn(`schema-bootstrap-skipped: ${error?.message ?? error}`);
    });
  }
  await ready;
}
