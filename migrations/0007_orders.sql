-- One row per checkout / paid / refunded order from the payment platform
-- (Waffo). provider_payment_id is the idempotency key: the checkout writes a
-- 'pending' row keyed ref:<checkout reference>, the webhook settles it under
-- the provider's payment id and marks it paid, so a replayed delivery writes
-- nothing twice. /api/pay/webhook and the owner's revenue read here.
--
-- An earlier build created this table with a Stripe-era column set, and a
-- straight CREATE TABLE IF NOT EXISTS + ALTER TABLE ADD COLUMN could not fit
-- both shapes (on a fresh database the CREATE makes the columns the ALTER then
-- refuses as duplicates). The table is therefore rebuilt to one canonical
-- shape: this file is the only definition of it, every environment ends up
-- identical, and the table carried no rows when it was written (sales had not
-- opened), so the rebuild loses nothing on the databases that already ran it.
DROP INDEX IF EXISTS idx_orders_payment;
DROP INDEX IF EXISTS idx_orders_created;
DROP INDEX IF EXISTS idx_orders_session;
DROP INDEX IF EXISTS idx_orders_buyer;
DROP TABLE IF EXISTS shipsite_orders;

CREATE TABLE shipsite_orders (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL DEFAULT 'waffo',
  provider_mode TEXT NOT NULL DEFAULT 'test',
  provider_payment_id TEXT NOT NULL UNIQUE,
  provider_session_id TEXT,
  tier TEXT,
  plan TEXT,
  billing_period TEXT,
  amount_usd REAL,
  currency TEXT NOT NULL DEFAULT 'USD',
  status TEXT NOT NULL DEFAULT 'paid',
  buyer_sub TEXT,
  buyer_email TEXT,
  test INTEGER NOT NULL DEFAULT 0,
  raw TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  paid_at TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_payment ON shipsite_orders (provider_payment_id);
CREATE INDEX IF NOT EXISTS idx_orders_created ON shipsite_orders (created_at);
CREATE INDEX IF NOT EXISTS idx_orders_session ON shipsite_orders (provider_session_id);
CREATE INDEX IF NOT EXISTS idx_orders_buyer ON shipsite_orders (buyer_sub);
