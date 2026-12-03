-- 0007: the payment tables the Waffo checkout flow keeps (the pricing
-- contract's orders and webhook idempotency).
CREATE TABLE IF NOT EXISTS shipsite_orders (
  id TEXT PRIMARY KEY,
  user_sub TEXT,
  tier TEXT NOT NULL,
  billing_period TEXT,
  provider TEXT NOT NULL DEFAULT 'waffo',
  provider_session_id TEXT,
  provider_order_id TEXT,
  provider_customer_id TEXT,
  provider_subscription_id TEXT,
  provider_payment_id TEXT,
  provider_invoice_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  amount_usd REAL,
  currency TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orders_user ON shipsite_orders (user_sub);
CREATE INDEX IF NOT EXISTS idx_orders_provider_order ON shipsite_orders (provider_order_id);
CREATE INDEX IF NOT EXISTS idx_orders_provider_subscription ON shipsite_orders (provider_subscription_id);
CREATE INDEX IF NOT EXISTS idx_orders_provider_payment ON shipsite_orders (provider_payment_id);
CREATE TABLE IF NOT EXISTS shipsite_webhook_events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  applied_at TEXT NOT NULL
);
