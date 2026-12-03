// The /api/pay/* family: the visitor's plan entitlements, checkout for the
// pricing contract's four buyable tiers (Fast, Fast yearly, Studio, Studio
// yearly) on Waffo, the provider webhook that grants, renews, cancels and
// refunds plans, and the customer billing portal. Buying needs an account: a
// signed-out browser is sent to the Google sign-in start route with this
// route as where to return (and comes back straight on to checkout); a
// script gets 401 JSON. GET /api/pay/plan always answers: the caller's
// limits, and every plan's limits under "plans" (never null).

import { verifyWebhook, WaffoPancake } from "@waffo/pancake-ts";
import {
  json,
  TIERS,
  tierFor,
  sessionFor,
  monthPeriod,
  nextPeriodStartIso,
  withTimeout,
  isBrowserNavigation,
  nowIso,
} from "./util.mjs";

// The buyable tiers and the env var that carries each one's Waffo product id
// (per environment in wrangler.toml: test products on the preview, live
// products in production once the owner's live keys exist).
const TIER_PRODUCTS = [
  ["fast", "WAFFO_PRODUCT_FAST", "month", 9],
  ["fast-annual", "WAFFO_PRODUCT_FAST_ANNUAL", "year", 90],
  ["studio", "WAFFO_PRODUCT_STUDIO", "month", 19],
  ["studio-annual", "WAFFO_PRODUCT_STUDIO_ANNUAL", "year", 180],
];
const CHECKOUT_TIERS = TIER_PRODUCTS.map(([tier]) => tier);
const TIER_AMOUNTS = Object.fromEntries(TIER_PRODUCTS.map(([tier, , , amount]) => [tier, amount]));

function payConfig(env) {
  if (env.PAYMENT_PROVIDER !== "waffo") return null;
  const production = env.SHIPSITE_ENVIRONMENT === "production";
  const merchantId = production ? env.PAYMENT_MERCHANT_ID : env.PAYMENT_TEST_MERCHANT_ID;
  const privateKey = production ? env.PAYMENT_PRIVATE_KEY : env.PAYMENT_TEST_PRIVATE_KEY;
  if (!merchantId || !privateKey) return null;
  const products = {};
  for (const [tier, varName] of TIER_PRODUCTS) {
    if (env[varName]) products[tier] = env[varName];
  }
  return {
    client: new WaffoPancake({ merchantId, privateKey, environment: production ? "production" : "test" }),
    storeId: env.WAFFO_STORE_ID ?? null,
    products,
    introCouponFast: env.WAFFO_COUPON_FAST_INTRO ?? null,
    production,
  };
}

// A browser that clicked a link never meets raw JSON: it is sent to a page of
// this site that explains itself. Scripts keep machine answers.
function forBrowser(request, url, location) {
  if (!isBrowserNavigation(request)) return null;
  return new Response(null, { status: 302, headers: { location, "cache-control": "no-store" } });
}

function tierForProduct(cfg, productId) {
  if (!productId) return null;
  for (const [tier, id] of Object.entries(cfg.products)) {
    if (id === productId) return tier;
  }
  return null;
}

function periodEndFrom(billingPeriod, fromIso) {
  const base = fromIso && fromIso > nowIso() ? new Date(fromIso) : new Date();
  if (billingPeriod === "year") base.setUTCFullYear(base.getUTCFullYear() + 1);
  else base.setUTCMonth(base.getUTCMonth() + 1);
  return base.toISOString();
}

export async function handlePayPlan(request, env) {
  // Every lookup is bounded with a fallback to the anonymous free tier: the
  // account page reads this route, and an absent or slow dependency (D1 cold,
  // payment platform unconnected) must never hold it past the page budget.
  let session = null;
  try {
    session = await withTimeout(sessionFor(request, env), 5000, "plan_session");
  } catch {
    session = null;
  }
  let tier = "free";
  if (session) {
    try {
      tier = await withTimeout(tierFor(env, session.user_sub), 5000, "plan_tier");
    } catch {
      tier = "free";
    }
  }
  const limits = { ...TIERS[tier] };
  let used = 0;
  let resetsAt = null;
  if (env.DB && session) {
    try {
      const row = await withTimeout(
        env.DB
          .prepare("SELECT cloud_runs FROM shipsite_usage WHERE subject = ? AND period = ?")
          .bind(session.user_sub, monthPeriod())
          .first(),
        5000,
        "plan_usage",
      );
      used = row?.cloud_runs ?? 0;
      resetsAt = nextPeriodStartIso();
    } catch {
      used = 0;
      resetsAt = null;
    }
  }
  return json({
    paid: tier !== "free",
    plan: tier,
    tier,
    billing_period: null,
    limits: { ...limits, cloud_runs_remaining: Math.max(0, limits.cloud_runs_limit - used) },
    used: { cloud_runs: used },
    entitlement: {
      cloud_per_month: limits.cloud_runs_limit,
      cloud_split_minutes: limits.max_file_minutes,
      max_batch: limits.max_batch_files,
    },
    resets_at: resetsAt,
    plans: TIERS,
  });
}

export async function handlePayCheckout(request, env) {
  const url = new URL(request.url);
  const tier = url.searchParams.get("plan") ?? "";
  const cfg = payConfig(env);
  if (!cfg) {
    return (
      forBrowser(request, url, `${url.origin}/pricing/?error=checkout_unavailable`) ??
      json({ error: "payment_not_connected", detail: "Paid plans aren't open yet — the free tool needs no account." }, 503)
    );
  }
  if (!CHECKOUT_TIERS.includes(tier)) {
    return (
      forBrowser(request, url, `${url.origin}/pricing/`) ??
      json({ error: "invalid_plan", detail: `Unknown plan; the buyable plans are ${CHECKOUT_TIERS.join(", ")}.` }, 400)
    );
  }
  const session = await sessionFor(request, env);
  if (!session) {
    // Buying belongs to an account (the contract's sign-in-then-pay rule):
    // the signed-out browser signs in first and is brought straight back to
    // this checkout; a script gets the machine answer, never a redirect.
    if (isBrowserNavigation(request)) {
      const back = `/api/pay/checkout?plan=${encodeURIComponent(tier)}`;
      return new Response(null, {
        status: 302,
        headers: {
          location: `${url.origin}/api/auth/google/start?return=${encodeURIComponent(back)}`,
          "cache-control": "no-store",
        },
      });
    }
    return json({ error: "not_signed_in", detail: "Sign in with Google to buy a plan." }, 401);
  }
  const productId = cfg.products[tier];
  if (!cfg.storeId || !productId || !env.DB) {
    return (
      forBrowser(request, url, `${url.origin}/pricing/?error=checkout_unavailable`) ??
      json({ error: "payment_not_ready", detail: "This plan's checkout isn't set up on this copy yet." }, 503)
    );
  }
  // The pricing contract's intro: Fast's first month at $4.50, once, for a
  // first-time buyer only. The Worker decides who gets it; the coupon does
  // the math at the provider.
  let couponId = null;
  if (tier === "fast" && cfg.introCouponFast) {
    const everPaid = await env.DB
      .prepare("SELECT 1 AS ok FROM shipsite_orders WHERE user_sub = ? AND status IN ('paid', 'refunded') LIMIT 1")
      .bind(session.user_sub)
      .first();
    if (!everPaid) couponId = cfg.introCouponFast;
  }
  const orderId = `ord_${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`;
  try {
    await env.DB
      .prepare(
        "INSERT INTO shipsite_orders (id, user_sub, tier, billing_period, provider, status, amount_usd, currency, created_at, updated_at) VALUES (?, ?, ?, ?, 'waffo', 'pending', ?, 'USD', ?, ?)",
      )
      .bind(orderId, session.user_sub, tier, tier.endsWith("-annual") ? "year" : "month", TIER_AMOUNTS[tier], nowIso(), nowIso())
      .run();
  } catch {
    return (
      forBrowser(request, url, `${url.origin}/pricing/?error=checkout_unavailable`) ??
      json({ error: "payment_storage_failed", detail: "The order could not be recorded." }, 503)
    );
  }
  let checkoutUrl = null;
  try {
    const result = await cfg.client.checkout.authenticated.create({
      productId,
      currency: "USD",
      buyerIdentity: session.user_email,
      buyerEmail: session.user_email,
      lockBuyerEmail: true,
      successUrl: `${url.origin}/account/?checkout=success`,
      cancelUrl: `${url.origin}/pricing/?checkout=cancelled`,
      metadata: {
        shipsite_account: session.user_sub,
        shipsite_tier: tier,
        shipsite_order: orderId,
      },
      orderMerchantExternalId: orderId,
      ...(couponId ? { couponId } : {}),
    });
    checkoutUrl = result?.checkoutUrl ?? null;
  } catch (error) {
    await env.DB.prepare("UPDATE shipsite_orders SET status = 'failed', updated_at = ? WHERE id = ?").bind(nowIso(), orderId).run();
    return (
      forBrowser(request, url, `${url.origin}/pricing/?error=checkout_failed`) ??
      json(
        {
          error: "checkout_failed",
          detail: "The payment provider refused the checkout session.",
          provider_status: error?.status ?? null,
        },
        502,
      )
    );
  }
  if (!checkoutUrl) {
    return (
      forBrowser(request, url, `${url.origin}/pricing/?error=checkout_failed`) ??
      json({ error: "checkout_failed", detail: "The payment provider returned no checkout address." }, 502)
    );
  }
  return new Response(null, {
    status: 302,
    headers: { location: checkoutUrl, "cache-control": "no-store", "referrer-policy": "no-referrer" },
  });
}

// Each event applies once: its id is remembered even when its handler matched
// nothing (a refund that matches nothing is logged in the answer, never
// silently dropped).
const PLAN_ACTIVE_EVENTS = new Set([
  "subscription.activated",
  "subscription.renewed",
  "subscription.recovered",
  "subscription.uncanceled",
  "subscription.payment_succeeded",
]);
const PLAN_END_EVENTS = new Set(["subscription.canceling", "subscription.canceled"]);
const PAID_ORDER_EVENTS = new Set([
  "checkout.completed",
  "order.completed",
  "subscription.activated",
  "subscription.payment_succeeded",
]);

function orderStatusFor(eventType, data) {
  if (eventType === "refund.succeeded") return "refunded";
  if (eventType === "refund.failed") return data.orderStatus ?? "paid";
  if (PAID_ORDER_EVENTS.has(eventType)) {
    const status = String(data.orderStatus ?? "paid").toLowerCase();
    return status === "paid" || status === "completed" || status === "active" ? "paid" : status || "paid";
  }
  return null;
}

async function upsertSubscription(env, userSub, { tier, billingPeriod, status, currentPeriodEnd, customer, amountUsd }) {
  await env.DB.prepare(
    `INSERT INTO shipsite_subscriptions (user_sub, tier, billing_period, status, current_period_end, provider, provider_customer_id, amount_usd, updated_at)
     VALUES (?, ?, ?, ?, ?, 'waffo', ?, ?, ?)
     ON CONFLICT (user_sub) DO UPDATE SET
       tier = excluded.tier,
       billing_period = excluded.billing_period,
       status = excluded.status,
       current_period_end = COALESCE(excluded.current_period_end, shipsite_subscriptions.current_period_end),
       provider = 'waffo',
       provider_customer_id = COALESCE(excluded.provider_customer_id, shipsite_subscriptions.provider_customer_id),
       amount_usd = COALESCE(excluded.amount_usd, shipsite_subscriptions.amount_usd),
       updated_at = excluded.updated_at`,
  )
    .bind(userSub, tier, billingPeriod, status, currentPeriodEnd, customer, amountUsd, nowIso())
    .run();
}

async function applyPayEvent(env, cfg, eventType, event) {
  const data = event?.data ?? {};
  const meta = data.orderMetadata ?? {};
  const external = data.orderMerchantExternalId ?? meta.shipsite_order ?? null;
  const idColumns = [
    ["provider_order_id", data.orderId ?? data.originOrderId ?? null],
    ["provider_subscription_id", data.subscriptionId ?? null],
    ["provider_payment_id", data.paymentId ?? null],
    ["provider_invoice_id", data.invoiceId ?? null],
    ["provider_session_id", data.checkoutSessionId ?? null],
  ];
  // The order this event belongs to: by the external id we set at checkout,
  // by any provider id it carries, or by the account named in its metadata.
  let order = null;
  if (external) {
    order = await env.DB.prepare("SELECT * FROM shipsite_orders WHERE id = ?").bind(String(external)).first();
  }
  if (!order) {
    for (const [column, value] of idColumns) {
      if (!value) continue;
      order = await env.DB
        .prepare(`SELECT * FROM shipsite_orders WHERE ${column} = ? ORDER BY created_at LIMIT 1`)
        .bind(String(value))
        .first();
      if (order) break;
    }
  }
  if (!order && meta.shipsite_account) {
    order = await env.DB
      .prepare("SELECT * FROM shipsite_orders WHERE user_sub = ? ORDER BY created_at DESC LIMIT 1")
      .bind(String(meta.shipsite_account))
      .first();
  }
  const productTier = tierForProduct(cfg, data.productId ?? null);
  const tier = productTier ?? order?.tier ?? (meta.shipsite_tier ? String(meta.shipsite_tier) : null);
  const accountSub = order?.user_sub ?? (meta.shipsite_account ? String(meta.shipsite_account) : null);
  const amountUsd = Number(event?.amount ?? 0) || (order?.amount_usd ?? null);

  if (order) {
    // Keep every provider id the event carries; a later event is matched by
    // any of them (the contract's order-ids rule).
    await env.DB
      .prepare(
        `UPDATE shipsite_orders SET
           provider_order_id = COALESCE(provider_order_id, ?),
           provider_subscription_id = COALESCE(provider_subscription_id, ?),
           provider_payment_id = COALESCE(provider_payment_id, ?),
           provider_invoice_id = COALESCE(provider_invoice_id, ?),
           provider_customer_id = COALESCE(provider_customer_id, ?),
           status = COALESCE(?, status),
           amount_usd = COALESCE(?, amount_usd),
           updated_at = ?
         WHERE id = ?`,
      )
      .bind(
        data.orderId ?? data.originOrderId ?? null,
        data.subscriptionId ?? null,
        data.paymentId ?? null,
        data.invoiceId ?? null,
        data.buyerEmail ?? null,
        orderStatusFor(eventType, data),
        amountUsd,
        nowIso(),
        order.id,
      )
      .run();
  }

  if (!accountSub || !tier || !TIERS[tier]) {
    return { matched: false, detail: `${eventType} matched no site order or account (logged, not applied).` };
  }

  const billingPeriod = order?.billing_period ?? (tier.endsWith("-annual") ? "year" : "month");
  const customer = data.buyerEmail ?? null;
  if (eventType === "refund.succeeded") {
    // A refund ends the plan it paid for, now.
    await upsertSubscription(env, accountSub, { tier, billingPeriod, status: "refunded", currentPeriodEnd: null, customer, amountUsd });
    return { matched: true, detail: `${eventType}: plan ${tier} refunded for ${accountSub}.` };
  }
  if (PLAN_ACTIVE_EVENTS.has(eventType) || eventType === "subscription.plan_changed") {
    const periodEnd = data.currentPeriodEnd ?? periodEndFrom(billingPeriod, order?.current_period_end ?? null);
    await upsertSubscription(env, accountSub, { tier, billingPeriod, status: "active", currentPeriodEnd: periodEnd, customer, amountUsd });
    return { matched: true, detail: `${eventType}: plan ${tier} active for ${accountSub} until ${periodEnd}.` };
  }
  if (PLAN_END_EVENTS.has(eventType) || eventType === "subscription.past_due") {
    // Runs to the end of the paid period, then tierFor frees it.
    const existing = await env.DB
      .prepare("SELECT current_period_end FROM shipsite_subscriptions WHERE user_sub = ?")
      .bind(accountSub)
      .first();
    const periodEnd = data.currentPeriodEnd ?? existing?.current_period_end ?? null;
    await upsertSubscription(env, accountSub, { tier, billingPeriod, status: PLAN_END_EVENTS.has(eventType) ? "canceled" : "past_due", currentPeriodEnd: periodEnd, customer, amountUsd });
    return { matched: true, detail: `${eventType}: plan ${tier} for ${accountSub} runs to ${periodEnd ?? "its period end"}.` };
  }
  return { matched: Boolean(order), detail: `${eventType}: order bookkeeping only.` };
}

export async function handlePayWebhook(request, env) {
  const cfg = payConfig(env);
  if (!cfg) {
    return json({ error: "payment_not_connected", detail: "No payment platform is connected to this site yet." }, 503);
  }
  if (request.method !== "POST") return json({ error: "method_not_allowed", detail: "Webhooks POST here." }, 405);
  const raw = await request.text();
  const signature = request.headers.get("x-waffo-signature");
  let event = null;
  try {
    event = verifyWebhook(raw, signature, { environment: cfg.production ? "production" : "test" });
  } catch {
    return json({ error: "invalid_signature", detail: "The webhook signature did not verify; the event was not applied." }, 400);
  }
  const eventId = String(event?.id ?? "");
  const eventType = String(event?.eventType ?? event?.type ?? "");
  if (!eventId || !eventType) {
    return json({ error: "invalid_event", detail: "The event carries no id or type." }, 400);
  }
  if (!env.DB) return json({ ok: true, warning: "events_not_stored" });
  const applied = await env.DB.prepare("SELECT id FROM shipsite_webhook_events WHERE id = ?").bind(eventId).first();
  if (applied) return json({ ok: true, duplicate: true });
  const outcome = await applyPayEvent(env, cfg, eventType, event);
  await env.DB
    .prepare("INSERT INTO shipsite_webhook_events (id, type, applied_at) VALUES (?, ?, ?)")
    .bind(eventId, eventType, nowIso())
    .run();
  return json({ ok: true, matched: outcome.matched, detail: outcome.detail });
}

export async function handlePayPortal(request, env) {
  const url = new URL(request.url);
  const cfg = payConfig(env);
  if (!cfg) {
    return (
      forBrowser(request, url, `${url.origin}/pricing/?error=billing_unavailable`) ??
      json({ error: "payment_not_connected", detail: "Billing isn't open yet." }, 503)
    );
  }
  const session = await sessionFor(request, env);
  if (!session) {
    if (isBrowserNavigation(request)) {
      return new Response(null, {
        status: 302,
        headers: {
          location: `${url.origin}/api/auth/google/start?return=${encodeURIComponent("/api/pay/portal")}`,
          "cache-control": "no-store",
        },
      });
    }
    return json({ error: "not_signed_in", detail: "Sign in with Google to manage your plan." }, 401);
  }
  if (!cfg.storeId) {
    return (
      forBrowser(request, url, `${url.origin}/account/?error=billing_portal_failed`) ??
      json({ error: "payment_not_ready", detail: "The billing portal isn't set up on this copy yet." }, 503)
    );
  }
  try {
    const link = await cfg.client.auth.createCustomerPortalLink({
      storeId: cfg.storeId,
      buyerIdentity: session.user_email,
    });
    const portalUrl = link?.portalUrl ?? null;
    if (!portalUrl) throw new Error("no_portal_url");
    return new Response(null, {
      status: 302,
      headers: { location: portalUrl, "cache-control": "no-store", "referrer-policy": "no-referrer" },
    });
  } catch (error) {
    return (
      forBrowser(request, url, `${url.origin}/account/?error=billing_portal_failed`) ??
      json({ error: "portal_failed", detail: "The billing portal could not be opened.", provider_status: error?.status ?? null }, 502)
    );
  }
}
