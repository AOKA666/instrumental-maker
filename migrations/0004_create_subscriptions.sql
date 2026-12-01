-- The signed-in visitor's plan (what the payment webhook keeps up to date).
CREATE TABLE IF NOT EXISTS shipsite_subscriptions (
  user_sub TEXT PRIMARY KEY,
  tier TEXT NOT NULL DEFAULT 'free',
  billing_period TEXT,
  status TEXT NOT NULL DEFAULT 'free',
  current_period_end TEXT,
  provider TEXT,
  provider_customer_id TEXT,
  amount_usd REAL,
  updated_at TEXT NOT NULL
);
