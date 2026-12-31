// Idempotent schema bootstrap for the site's D1, generated from migrations/
// 0001-0006. The real databases are migrated with `wrangler d1 migrations
// apply` (migrations/ is the record); this only heals a fresh or unmigrated
// D1 (QA's local smoke environment, a newly created binding) so /api answers
// instead of SQLITE_ERROR no-such-table. Best-effort: never throws, retries
// on the next /api call after a failure.
import { withTimeout } from "./util.mjs";

const DDL = [
  "CREATE TABLE IF NOT EXISTS shipsite_split_jobs ( id TEXT PRIMARY KEY, user_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued', stems INTEGER NOT NULL DEFAULT 2, prediction_id TEXT, stems_json TEXT, input_key TEXT, idempotency_key TEXT UNIQUE, tier TEXT, created_at TEXT NOT NULL, expires_at TEXT NOT NULL )",
  "CREATE INDEX IF NOT EXISTS idx_split_jobs_user ON shipsite_split_jobs (user_id, created_at)",
  "CREATE INDEX IF NOT EXISTS idx_split_jobs_expiry ON shipsite_split_jobs (expires_at)",
  "CREATE TABLE IF NOT EXISTS shipsite_usage ( subject TEXT NOT NULL, period TEXT NOT NULL, cloud_runs INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (subject, period) )",
  "CREATE TABLE IF NOT EXISTS shipsite_sessions ( id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, user_sub TEXT NOT NULL, user_email TEXT NOT NULL, expires_at TEXT NOT NULL )",
  "CREATE INDEX IF NOT EXISTS idx_sessions_user_sub ON shipsite_sessions (user_sub)",
  "CREATE TABLE IF NOT EXISTS shipsite_subscriptions ( user_sub TEXT PRIMARY KEY, tier TEXT NOT NULL DEFAULT 'free', billing_period TEXT, status TEXT NOT NULL DEFAULT 'free', current_period_end TEXT, provider TEXT, provider_customer_id TEXT, amount_usd REAL, updated_at TEXT NOT NULL )",
  // path/payload are the platform's inbox row contract (0025-style rows other
  // routes and the Studio inbox read); name/email/message are the site's own
  // columns, written in the same row so a migrated database whose name/email
  // are NOT NULL accepts it too.
  "CREATE TABLE IF NOT EXISTS shipsite_contact_messages ( id TEXT PRIMARY KEY, path TEXT, payload TEXT, name TEXT, email TEXT, topic TEXT, message TEXT, ip_hash TEXT, created_at TEXT NOT NULL )",
  "CREATE INDEX IF NOT EXISTS idx_contact_created ON shipsite_contact_messages (created_at)",
  "CREATE INDEX IF NOT EXISTS idx_contact_ip ON shipsite_contact_messages (ip_hash, created_at)",
  "CREATE TABLE IF NOT EXISTS shipsite_events ( id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT, props TEXT, visitor TEXT, occurred_at TEXT NOT NULL )",
  "CREATE INDEX IF NOT EXISTS idx_events_occurred ON shipsite_events (occurred_at)",
  "CREATE INDEX IF NOT EXISTS idx_events_visitor ON shipsite_events (visitor, occurred_at)",
  "CREATE TABLE IF NOT EXISTS shipsite_orders ( id TEXT PRIMARY KEY, provider TEXT NOT NULL DEFAULT 'waffo', provider_mode TEXT NOT NULL DEFAULT 'test', provider_payment_id TEXT NOT NULL UNIQUE, provider_session_id TEXT, tier TEXT, plan TEXT, billing_period TEXT, amount_usd REAL, currency TEXT NOT NULL DEFAULT 'USD', status TEXT NOT NULL DEFAULT 'paid', buyer_sub TEXT, buyer_email TEXT, test INTEGER NOT NULL DEFAULT 0, raw TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, paid_at TEXT )",
  "CREATE INDEX IF NOT EXISTS idx_orders_created ON shipsite_orders (created_at)",
  "CREATE INDEX IF NOT EXISTS idx_orders_session ON shipsite_orders (provider_session_id)",
  "CREATE INDEX IF NOT EXISTS idx_orders_buyer ON shipsite_orders (buyer_sub)",
];

const CONTACT_COLUMN_MIGRATIONS = [
  "ALTER TABLE shipsite_contact_messages ADD COLUMN path TEXT",
  "ALTER TABLE shipsite_contact_messages ADD COLUMN payload TEXT",
  "ALTER TABLE shipsite_contact_messages ADD COLUMN name TEXT",
  "ALTER TABLE shipsite_contact_messages ADD COLUMN email TEXT",
  "ALTER TABLE shipsite_contact_messages ADD COLUMN topic TEXT",
  "ALTER TABLE shipsite_contact_messages ADD COLUMN message TEXT",
  "ALTER TABLE shipsite_contact_messages ADD COLUMN ip_hash TEXT",
];

const ORDER_COLUMN_MIGRATIONS = [
  "ALTER TABLE shipsite_orders ADD COLUMN provider_mode TEXT NOT NULL DEFAULT 'test'",
  "ALTER TABLE shipsite_orders ADD COLUMN plan TEXT",
  "ALTER TABLE shipsite_orders ADD COLUMN buyer_sub TEXT",
  "ALTER TABLE shipsite_orders ADD COLUMN buyer_email TEXT",
  "ALTER TABLE shipsite_orders ADD COLUMN test INTEGER NOT NULL DEFAULT 0",
  "ALTER TABLE shipsite_orders ADD COLUMN raw TEXT",
  "ALTER TABLE shipsite_orders ADD COLUMN paid_at TEXT",
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_payment ON shipsite_orders (provider_payment_id)",
];

let ready = null;
export async function ensureSchema(env) {
  if (!env.DB) return;
  if (!ready) {
    // Bounded: a D1 binding that never answers must not hold every /api call
    // (and with it the account page's lookups) open past the page budget. On
    // a timeout the cache resets so the next call retries the bootstrap.
    ready = withTimeout(
      (async () => {
        await env.DB.batch(DDL.map((sql) => env.DB.prepare(sql)));
        // Heal pre-0008 migrated DBs where shipsite_contact_messages lacked path/payload
        // (or email-first DBs missing name/email/message/ip_hash), and pre-rebuild DBs
        // where shipsite_orders lacked provider_mode or the unique payment index.
        for (const sql of [...CONTACT_COLUMN_MIGRATIONS, ...ORDER_COLUMN_MIGRATIONS]) {
          await env.DB.prepare(sql).run().catch(() => {});
        }
        return true;
      })(),
      8000,
      "schema_bootstrap",
    ).catch((error) => {
      ready = null;
      console.warn(`schema-bootstrap-skipped: ${error?.message ?? error}`);
    });
  }
  await ready;
}
