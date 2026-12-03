// The /api/pay/* family: the site's own checkout on the owner's Stripe
// account, /api/pay/return (the checkout's success URL), the webhook that
// keeps entitlements up to date, and the billing portal.
//
// While the owner's payment platform is not connected (no PAYMENT_PROVIDER +
// PAYMENT_SECRET_KEY, and no test key either), the contract's not-connected
// answers hold: a visitor's browser is redirected to the pricing page, which
// says payments are being switched on ("Payments are being switched on —
// check back shortly."); scripts get 409 payments_not_configured. Never a
// raw error page and never a broken spinner.
//
// GET /api/pay/plan always answers: the visitor's limits and every plan's
// limits under "plans" (never null).
//
// Buying needs sign-in first: a signed-out visitor who presses buy is sent
// to the sign-in start route with this checkout as where to return, and
// once signed in goes straight on to checkout for the same plan.

import {
  json,
  TIERS,
  tierFor,
  sessionFor,
  monthPeriod,
  nextPeriodStartIso,
  nowIso,
  randomHex,
  withTimeout,
  wantsHtml,
} from "./util.mjs";

/**
 * The four products the approved pricing contract sells, at its exact
 * prices. `tier` is the entitlement table's tier id; `intro` is the
 * first-period offer (first-time customers only, one billing period — the
 * Fast card's "$4.50 for your first month, then $9/mo").
 */
const PRODUCTS = {
  fast: { tier: "fast", period: "month", amount_usd: 9, name: "Instrumental Maker Fast", intro: { percent_off: 50 } },
  "fast-annual": { tier: "fast", period: "year", amount_usd: 90, name: "Instrumental Maker Fast (yearly)" },
  studio: { tier: "studio", period: "month", amount_usd: 19, name: "Instrumental Maker Studio" },
  "studio-annual": { tier: "studio", period: "year", amount_usd: 180, name: "Instrumental Maker Studio (yearly)" },
};

const INTRO_COUPON_ID = "intro-first-month-half";

function payConfigured(env) {
  return Boolean(env.PAYMENT_PROVIDER && (env.PAYMENT_SECRET_KEY || env.PAYMENT_TEST_SECRET_KEY));
}

/** The working Stripe key: live on production, the platform's test key where
 * only that is bound (QA's checkout then runs in Stripe test mode and the
 * funnel rows say so). */
function secretKey(env) {
  return env.PAYMENT_SECRET_KEY ?? env.PAYMENT_TEST_SECRET_KEY ?? null;
}

/** Stripe's form encoding for nested params (a[b][c]=d, arrays a[0][x]=v). */
function encodeStripeParams(params, prefix = "", out = new URLSearchParams()) {
  for (const [key, value] of Object.entries(params)) {
    if (value === null || value === undefined) continue;
    const name = prefix ? `${prefix}[${key}]` : key;
    if (Array.isArray(value)) {
      value.forEach((item, i) => {
        const itemName = `${name}[${i}]`;
        if (item && typeof item === "object") encodeStripeParams(item, itemName, out);
        else out.append(itemName, String(item));
      });
    } else if (typeof value === "object") {
      encodeStripeParams(value, name, out);
    } else {
      out.append(name, String(value));
    }
  }
  return out;
}

async function stripeRequest(env, method, path, params) {
  const key = secretKey(env);
  if (!key) return { ok: false, status: 0, body: null };
  const init = {
    method,
    headers: { authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(15000),
  };
  if (params) {
    init.headers["content-type"] = "application/x-www-form-urlencoded";
    init.body = encodeStripeParams(params).toString();
  }
  try {
    const res = await fetch(`https://api.stripe.com/v1/${path}`, init);
    const body = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, body };
  } catch {
    return { ok: false, status: 0, body: null };
  }
}

async function hmacHex(secret, payload) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Stripe's signature check over the raw body (t=…,v1=…). */
async function verifyStripeSignature(secret, payload, header) {
  const parts = {};
  for (const chunk of header.split(",")) {
    const eq = chunk.indexOf("=");
    if (eq > 0) parts[chunk.slice(0, eq).trim()] = chunk.slice(eq + 1).trim();
  }
  const t = parts.t;
  const v1 = parts.v1;
  if (!t || !v1) return false;
  const expected = await hmacHex(secret, `${t}.${payload}`);
  if (expected.length !== v1.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ v1.charCodeAt(i);
  return diff === 0;
}

/**
 * The Worker-only funnel rows (checkout_started, checkout_completed,
 * purchase, refund): written straight into shipsite_events with an "evs_" id
 * of 16 lowercase hex characters — never "evt_". POST /api/_site/events
 * refuses these four names, so only this code can write them.
 */
function evsId() {
  return `evs_${randomHex(8)}`;
}

async function writeServerEvent(env, name, props) {
  if (!env.DB) return;
  try {
    await withTimeout(
      env.DB.prepare("INSERT INTO shipsite_events (id, name, path, props, visitor, occurred_at) VALUES (?, ?, NULL, ?, NULL, ?)")
        .bind(evsId(), name, JSON.stringify(props), nowIso())
        .run(),
      5000,
      "server_event",
    );
  } catch {
    // a lost revenue row must never hold a checkout or webhook open
  }
}

/** Create the account's own Stripe customer once, keep its id on the account. */
async function ensureCustomer(env, session) {
  const existing = await env.DB.prepare("SELECT provider_customer_id FROM shipsite_subscriptions WHERE user_sub = ?")
    .bind(session.user_sub)
    .first()
    .catch(() => null);
  if (existing?.provider_customer_id) return existing.provider_customer_id;
  const created = await stripeRequest(env, "POST", "customers", {
    email: session.user_email,
    metadata: { user_sub: session.user_sub },
  });
  const customerId = created.ok ? created.body?.id ?? null : null;
  if (customerId) {
    // keep the id on the account even before any purchase grants a row
    await env.DB.prepare(
      `INSERT INTO shipsite_subscriptions (user_sub, tier, status, provider, provider_customer_id, updated_at)
       VALUES (?, 'free', 'free', 'stripe', ?, ?)
       ON CONFLICT (user_sub) DO UPDATE SET provider_customer_id = excluded.provider_customer_id, updated_at = excluded.updated_at`,
    )
      .bind(session.user_sub, customerId, nowIso())
      .run()
      .catch(() => null);
  }
  return customerId;
}

/** The intro first-month price is for first-time customers only: an account
 * that has ever held a plan (a cancelled one included) pays the regular
 * price, exactly as the pricing page promises. */
async function isFirstPurchase(env, userSub) {
  const row = await env.DB.prepare("SELECT status, tier FROM shipsite_subscriptions WHERE user_sub = ?")
    .bind(userSub)
    .first()
    .catch(() => null);
  if (!row) return true;
  return row.status === "free" && (!row.tier || row.tier === "free");
}

/** The $4.50 first month is a coupon for one billing period, found or created
 * once and reused; the checkout applies it only to a first purchase. */
async function ensureIntroCoupon(env) {
  const got = await stripeRequest(env, "GET", `coupons/${INTRO_COUPON_ID}`, null);
  if (got.ok && got.body && !got.body.deleted) return got.body.id;
  const created = await stripeRequest(env, "POST", "coupons", {
    id: INTRO_COUPON_ID,
    name: "First month half price",
    percent_off: 50,
    duration: "once",
  });
  return created.ok ? created.body?.id ?? null : null;
}

function periodEndIso(period) {
  const ms = period === "year" ? 365 * 24 * 3_600_000 : 31 * 24 * 3_600_000;
  return new Date(Date.now() + ms).toISOString();
}

async function grantSubscription(env, { userSub, tier, period, amountUsd, customerId, currentPeriodEnd }) {
  if (!env.DB || !userSub) return;
  await withTimeout(
    env.DB.prepare(
      `INSERT INTO shipsite_subscriptions (user_sub, tier, billing_period, status, current_period_end, provider, provider_customer_id, amount_usd, updated_at)
       VALUES (?, ?, ?, 'active', ?, 'stripe', ?, ?, ?)
       ON CONFLICT (user_sub) DO UPDATE SET
         tier = excluded.tier, billing_period = excluded.billing_period, status = 'active',
         current_period_end = excluded.current_period_end, provider = 'stripe',
         provider_customer_id = COALESCE(excluded.provider_customer_id, shipsite_subscriptions.provider_customer_id),
         amount_usd = COALESCE(excluded.amount_usd, shipsite_subscriptions.amount_usd), updated_at = excluded.updated_at`,
    )
      .bind(userSub, tier, period, currentPeriodEnd, customerId, amountUsd, nowIso())
      .run(),
    8000,
    "grant_subscription",
  );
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
        env.DB.prepare("SELECT cloud_runs FROM shipsite_usage WHERE subject = ? AND period = ?")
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
    tier,
    billing_period: null,
    limits: { ...limits, cloud_runs_remaining: Math.max(0, limits.cloud_runs_limit - used) },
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
  const planId = url.searchParams.get("plan") ?? "";
  const product = PRODUCTS[planId];
  if (!product) {
    // A mangled or forged plan id: scripts get the validation error, a
    // browser goes back to the pricing page it came from.
    if (wantsHtml(request)) return Response.redirect(`${url.origin}/pricing/`, 302);
    return json({ error: "invalid_plan", detail: "Unknown plan id." }, 400);
  }
  // Buying needs sign-in first (contract): the checkout URL is where the
  // sign-in start route returns to, so a signed-out press comes straight
  // back here once signed in — never a raw 401 page, never the provider's
  // page before sign-in.
  const session = await withTimeout(sessionFor(request, env), 5000, "checkout_session").catch(() => null);
  if (!session) {
    if (wantsHtml(request)) {
      const start = `/api/auth/google/start?return=${encodeURIComponent(`/api/pay/checkout?plan=${planId}`)}`;
      return new Response(null, { status: 302, headers: { location: start, "cache-control": "no-store" } });
    }
    return json({ error: "not_signed_in", detail: "Sign in to buy a plan." }, 401);
  }
  if (!payConfigured(env) || !secretKey(env)) {
    // The owner's payment platform is not connected yet: a browser gets a
    // page of the site that says payments are being switched on, a script
    // the stable 409. Never a broken spinner.
    if (wantsHtml(request)) return Response.redirect(`${url.origin}/pricing/?billing=switching-on`, 302);
    return json({ error: "payments_not_configured", message: "Payments are being switched on — check back shortly." }, 409);
  }
  const customerId = await ensureCustomer(env, session);
  const first = await isFirstPurchase(env, session.user_sub);
  const discounts = [];
  if (product.intro && first) {
    const couponId = await ensureIntroCoupon(env);
    if (couponId) discounts.push({ coupon: couponId });
  }
  const metadata = {
    user_sub: session.user_sub,
    user_email: session.user_email,
    tier: product.tier,
    period: product.period,
    plan: planId,
    return_path: "/pricing/",
    ...(env.SHIPSITE_PROJECT_ID ? { shipsite_project_id: env.SHIPSITE_PROJECT_ID } : {}),
  };
  const created = await stripeRequest(env, "POST", "checkout/sessions", {
    mode: "subscription",
    client_reference_id: session.user_sub,
    ...(customerId ? { customer: customerId } : { customer_email: session.user_email }),
    success_url: `${url.origin}/api/pay/return?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${url.origin}/pricing/?billing=cancelled`,
    metadata,
    subscription_data: { metadata },
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: "usd",
          unit_amount: product.amount_usd * 100,
          recurring: { interval: product.period },
          product_data: { name: product.name },
        },
      },
    ],
    ...(discounts.length ? { discounts } : { allow_promotion_codes: true }),
  });
  if (!created.ok || !created.body?.url) {
    console.warn(`stripe-checkout-failed: status=${created.status}`);
    if (wantsHtml(request)) return Response.redirect(`${url.origin}/pricing/?billing=switching-on`, 302);
    return json({ error: "checkout_failed", detail: "The checkout could not be started; try again shortly." }, 502);
  }
  await writeServerEvent(env, "checkout_started", { plan: planId, tier: product.tier });
  if (wantsHtml(request)) {
    return new Response(null, { status: 303, headers: { location: created.body.url, "cache-control": "no-store" } });
  }
  return json({ url: created.body.url, id: created.body.id }, 201);
}

/** The checkout's success URL: it sends the buyer back to the page they
 * bought from (the pricing page, where the buy controls live) with the
 * payment state in the query — never to a separate success page. The
 * webhook grants the plan; the page reads GET /api/pay/plan to show it. */
export async function handlePayReturn(request, env) {
  const url = new URL(request.url);
  const sessionId = url.searchParams.get("session_id") ?? "";
  let paid = false;
  if (payConfigured(env) && secretKey(env) && sessionId.startsWith("cs_")) {
    const got = await stripeRequest(env, "GET", `checkout/sessions/${sessionId}`, null);
    paid = Boolean(got.ok && (got.body?.payment_status === "paid" || got.body?.status === "complete"));
  }
  return Response.redirect(`${url.origin}/pricing/?payment=${paid ? "success" : "pending"}`, 302);
}

export async function handlePayWebhook(request, env) {
  if (!payConfigured(env) || !secretKey(env)) {
    return json({ error: "payments_not_configured", message: "Payments are being switched on — check back shortly." }, 400);
  }
  const raw = await request.text().catch(() => "");
  const secret = env.PAYMENT_WEBHOOK_SECRET ?? env.STRIPE_WEBHOOK_SECRET ?? "";
  const sigHeader = request.headers.get("stripe-signature") ?? "";
  const verified = secret ? await verifyStripeSignature(secret, raw, sigHeader) : false;
  if (!verified) return json({ error: "invalid_signature", detail: "The webhook signature did not verify." }, 400);
  let event = null;
  try {
    event = JSON.parse(raw);
  } catch {
    return json({ error: "invalid_payload" }, 400);
  }
  const type = event?.type ?? "";
  const obj = event?.data?.object ?? {};
  const testMode = secretKey(env).startsWith("sk_test") ? true : undefined;

  if (type === "checkout.session.completed" || type === "checkout.session.async_payment_succeeded") {
    const userSub = String(obj.client_reference_id || obj.metadata?.user_sub || "");
    const tier = String(obj.metadata?.tier ?? "");
    const period = String(obj.metadata?.period ?? "month");
    const plan = String(obj.metadata?.plan ?? tier);
    const amountUsd = typeof obj.amount_total === "number" ? obj.amount_total / 100 : null;
    if (userSub && TIERS[tier]) {
      await grantSubscription(env, {
        userSub,
        tier,
        period,
        amountUsd,
        customerId: obj.customer ?? null,
        currentPeriodEnd: periodEndIso(period),
      });
      // once per checkout: the funnel row, then the revenue row
      await writeServerEvent(env, "checkout_completed", {
        plan,
        tier,
        amount_usd: amountUsd,
        ...(testMode ? { test: true } : {}),
      });
      await writeServerEvent(env, "purchase", { tier, plan, period, amount_usd: amountUsd });
    }
    return json({ received: true });
  }

  if (type === "invoice.payment_succeeded") {
    // a renewal: extend the paid period and record the period's purchase
    const meta = obj.subscription_details?.metadata ?? obj.metadata ?? {};
    const userSub = String(meta.user_sub || "");
    let tier = String(meta.tier || "");
    let userSubResolved = userSub;
    if ((!userSubResolved || !tier) && obj.customer) {
      const row = await env.DB.prepare("SELECT user_sub, tier FROM shipsite_subscriptions WHERE provider_customer_id = ?")
        .bind(obj.customer)
        .first()
        .catch(() => null);
      userSubResolved = userSubResolved || row?.user_sub || "";
      tier = tier || row?.tier || "";
    }
    if (userSubResolved && env.DB) {
      const period = String(meta.period ?? "month");
      const amountUsd = typeof obj.amount_paid === "number" ? obj.amount_paid / 100 : null;
      await env.DB.prepare(
        "UPDATE shipsite_subscriptions SET status = 'active', current_period_end = ?, amount_usd = COALESCE(?, amount_usd), updated_at = ? WHERE user_sub = ?",
      )
        .bind(periodEndIso(period), amountUsd, nowIso(), userSubResolved)
        .run()
        .catch(() => null);
      await writeServerEvent(env, "purchase", { tier: tier || null, period, renewal: true, amount_usd: amountUsd });
    }
    return json({ received: true });
  }

  if (type === "customer.subscription.deleted") {
    const userSub = String(obj.metadata?.user_sub || "");
    if (userSub && env.DB) {
      await env.DB.prepare("UPDATE shipsite_subscriptions SET status = 'canceled', updated_at = ? WHERE user_sub = ?")
        .bind(nowIso(), userSub)
        .run()
        .catch(() => null);
    } else if (obj.customer && env.DB) {
      await env.DB.prepare("UPDATE shipsite_subscriptions SET status = 'canceled', updated_at = ? WHERE provider_customer_id = ?")
        .bind(nowIso(), obj.customer)
        .run()
        .catch(() => null);
    }
    return json({ received: true });
  }

  if (type === "charge.refunded") {
    const amountUsd = typeof obj.amount_refunded === "number" ? obj.amount_refunded / 100 : null;
    const row = obj.customer
      ? await env.DB.prepare("SELECT tier FROM shipsite_subscriptions WHERE provider_customer_id = ?")
          .bind(obj.customer)
          .first()
          .catch(() => null)
      : null;
    await writeServerEvent(env, "refund", { tier: row?.tier ?? obj.metadata?.tier ?? null, amount_usd: amountUsd });
    return json({ received: true });
  }

  return json({ received: true });
}

export async function handlePayPortal(request, env) {
  if (!payConfigured(env) || !secretKey(env)) {
    if (wantsHtml(request)) return Response.redirect(`${new URL(request.url).origin}/pricing/?billing=switching-on`, 302);
    return json({ error: "payments_not_configured", message: "Payments are being switched on — check back shortly." }, 409);
  }
  const session = await withTimeout(sessionFor(request, env), 5000, "portal_session").catch(() => null);
  if (!session) {
    if (wantsHtml(request)) {
      const origin = new URL(request.url).origin;
      return new Response(null, {
        status: 302,
        headers: { location: `/api/auth/google/start?return=${encodeURIComponent("/account/")}`, "cache-control": "no-store" },
      });
    }
    return json({ error: "not_signed_in" }, 401);
  }
  const customerId = await ensureCustomer(env, session);
  if (!customerId) return json({ error: "portal_failed", detail: "The billing portal could not be opened." }, 502);
  const origin = new URL(request.url).origin;
  const created = await stripeRequest(env, "POST", "billing_portal/sessions", {
    customer: customerId,
    return_url: `${origin}/account/`,
  });
  if (!created.ok || !created.body?.url) return json({ error: "portal_failed", detail: "The billing portal could not be opened." }, 502);
  if (wantsHtml(request)) return new Response(null, { status: 303, headers: { location: created.body.url, "cache-control": "no-store" } });
  return json({ url: created.body.url });
}
