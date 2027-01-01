// The /api/pay/* family, on the owner's payment platform Waffo (never Stripe).
//
//   GET  /api/pay/plan      every plan's limits under "plans" (always answers)
//   POST /api/pay/checkout  a plan id -> a Waffo hosted checkout URL
//   POST /api/pay/webhook   Waffo's signed event -> the order + the entitlement
//   POST /api/pay/portal    billing help for a signed-in buyer
//
// The price catalog below mirrors the approved pricing contract
// (.shipsite/plan/pricing.md): Fast $9/mo with a $4.50 first month for a
// first-time buyer, Fast $90/yr, Studio $19/mo, Studio $180/yr. Each entry
// names the Waffo subscription product created for the owner's store
// (instrumental-maker-z5ylb47g), so the amount Waffo charges is the amount the
// pricing page prints.
//
// Secrets stay server-side (bound on the Worker, never in a page or a
// response): PAYMENT_PROVIDER=waffo, PAYMENT_TEST_MERCHANT_ID /
// PAYMENT_TEST_PRIVATE_KEY (test mode, preview and dev) and
// PAYMENT_LIVE_MERCHANT_ID / PAYMENT_LIVE_PRIVATE_KEY once the owner adds the
// live pair. Webhooks are verified with Waffo's own public key (waffo.mjs).

import {
  json,
  readJson,
  nowIso,
  randomHex,
  sha256Hex,
  visitorKey,
  sessionFor,
  TIERS,
  tierFor,
  monthPeriod,
  nextPeriodStartIso,
  withTimeout,
} from "./util.mjs";
import { createWaffoCheckout, liveCredentials, verifyWaffoWebhook, waffoMode, waffoReady } from "./waffo.mjs";

const CHECKOUT_RETRY_DELAY_MS = 800;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A single transient failure of the provider's create-checkout call must not
 * cost the buyer their checkout (chg_ux_7347175e495d2ce8: the plan resolved,
 * the keys were live, yet one failed Waffo call turned into checkout_failed).
 * Try once; on any error wait briefly and try once more. The second failure
 * falls through to the caller's existing checkoutFailed / 502 path — same
 * events, same redirects, same plan resolution as before.
 */
async function createWaffoCheckoutWithRetry(env, payload) {
  try {
    return await createWaffoCheckout(env, payload);
  } catch (first) {
    console.warn(
      `waffo-checkout-retry:${payload?.productId ?? "plan"}: first attempt failed, retrying once: ${first?.message ?? first}`,
    );
    await sleep(CHECKOUT_RETRY_DELAY_MS);
    return createWaffoCheckout(env, payload);
  }
}

/** The approved price catalog, one Waffo product per entry. */
export const PLANS = {
  fast_monthly: {
    id: "fast_monthly",
    tier: "fast",
    billing_period: "monthly",
    amount_usd: 9,
    intro_amount_usd: 4.5,
    product_id: "PROD_6kuOxcoEIBZhdzmq1h35Kk",
    label: "Instrumental Maker Fast, monthly",
  },
  fast_annual: {
    id: "fast_annual",
    tier: "fast",
    billing_period: "annual",
    amount_usd: 90,
    intro_amount_usd: null,
    product_id: "PROD_5lC0eJXvHqVRpBi25QesnH",
    label: "Instrumental Maker Fast, yearly",
  },
  studio_monthly: {
    id: "studio_monthly",
    tier: "studio",
    billing_period: "monthly",
    amount_usd: 19,
    intro_amount_usd: null,
    product_id: "PROD_7QQyeUd5eZ4PImWPvvZPCT",
    label: "Instrumental Maker Studio, monthly",
  },
  studio_annual: {
    id: "studio_annual",
    tier: "studio",
    billing_period: "annual",
    amount_usd: 190,
    intro_amount_usd: null,
    product_id: "PROD_6rETkCNYL6tzRqImAr4QnZ",
    label: "Instrumental Maker Studio, yearly",
  },
};

const NOT_CONNECTED = "Paid plans aren't open yet — the free tool needs no account.";

/**
 * The pricing contract's tier ids (pricing.md: free, maker, maker-annual,
 * studio, studio-annual) alias onto the catalog keys above. The catalog keys
 * stay as they are because the Waffo products and every stored subscription
 * are keyed by them; a checkout link or a card carries the contract id.
 */
const CONTRACT_IDS = {
  maker: "fast_monthly",
  maker_monthly: "fast_monthly",
  maker_annual: "fast_annual",
  maker_yearly: "fast_annual",
  studio_monthly: "studio_monthly",
  studio_yearly: "studio_annual",
};


/**
 * The price catalog this Worker charges with: the approved catalog above, with
 * the Waffo product ids of THIS environment on top. WAFFO_PRODUCT_<PLAN> (a
 * var in wrangler.toml per environment) is the recorded mapping, restored only
 * from this store's verified products (metadata shipsite_project_id +
 * shipsite_tier_id, price and billing period): production lists the live ids,
 * the preview its test ids. PAYMENT_CATALOG (the older JSON mapping) is still
 * read under it. The product id is public (a checkout link carries it), so it
 * is a var and not a secret. A missing or broken mapping falls back to the
 * built-in ids, never to another environment's.
 */
export function catalogFor(env) {
  const out = { ...PLANS };
  const raw = String(env?.PAYMENT_CATALOG ?? "").trim();
  if (raw) {
    let parsed = null;
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
    if (parsed && typeof parsed === "object") {
      for (const [id, value] of Object.entries(parsed)) {
        const base = out[id];
        if (!base) continue;
        const patch = typeof value === "string" ? { product_id: value } : (value ?? {});
        out[id] = { ...base, ...patch };
      }
    }
  }
  // The recorded WAFFO_PRODUCT_* mapping wins over PAYMENT_CATALOG so
  // checkout charges exactly the product ids /api/pay/status reports.
  for (const id of Object.keys(out)) {
    const productId = String(env?.[`WAFFO_PRODUCT_${id.toUpperCase()}`] ?? "").trim();
    if (productId) out[id] = { ...out[id], product_id: productId };
  }
  return out;
}

/** One line, no stack trace, whatever the provider or the runtime threw. */
function plainMessage(error, fallback) {
  const raw = String(error?.message ?? error ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!raw || raw === "payment_not_connected") return fallback;
  return raw.slice(0, 200);
}

/**
 * A plan only sells when it is fully mapped: a finite price above zero and a
 * product to charge. An entry with a missing or unset amount or product is
 * not a sellable plan — resolving it would charge a guessed amount, so it is
 * rejected the same way an unknown plan is (the offline checkout harness
 * asserts exactly this rejection).
 */
export function sellablePlan(plan) {
  return Boolean(
    plan &&
      Number.isFinite(Number(plan.amount_usd)) &&
      Number(plan.amount_usd) > 0 &&
      String(plan.product_id ?? "").trim(),
  );
}

/**
 * A tier name with an optional billing period ("fast" + "annual",
 * "fast-annual", "studio_monthly") resolves to one catalog entry. The default
 * period is monthly: the pricing page opens on monthly. An unknown name, a
 * bare period ("monthly"), a wrong period ("fast weekly") or an unsellable
 * catalog entry (no price or product) resolves to null — rejected, never sold.
 */
export function resolvePlan(name, billingPeriod, catalog = PLANS) {
  const clean = String(name ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (!clean) return null;
  // The period the checkout link carries. A period the catalog doesn't sell
  // (weekly, quarterly, …) is a rejection, never a silent fallback to monthly.
  const period = String(billingPeriod ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z]/g, "");
  const wantsAnnual = period === "annual" || period === "yearly" || period === "year" || period === "annually";
  const wantsMonthly = period === "" || period === "month" || period === "monthly";
  if (period && !wantsAnnual && !wantsMonthly) return null;
  const contractId = CONTRACT_IDS[clean];
  // A bare tier id ("maker") honors an explicit period; an id that already
  // carries its period ("maker_yearly", "maker_monthly") stays as it is.
  if (wantsAnnual && (clean === "maker" || clean === "studio")) {
    const entry = catalog[`${clean === "maker" ? "fast" : "studio"}_annual`];
    return sellablePlan(entry) ? entry : null;
  }
  if (contractId && sellablePlan(catalog[contractId])) return catalog[contractId];
  if (sellablePlan(catalog[clean])) return catalog[clean];
  if (clean === "fast" || clean === "studio") {
    const entry = catalog[`${clean}_${wantsAnnual ? "annual" : "monthly"}`];
    return sellablePlan(entry) ? entry : null;
  }
  if (clean === "monthly" || clean === "annual" || clean === "yearly") {
    return null;
  }
  // "fast_yearly", "studio_annually", "fast_month" — and a wrong embedded
  // period ("fast_weekly") is rejected, not sold as monthly.
  if (clean.startsWith("fast_") || clean.startsWith("studio_")) {
    const tier = clean.split("_")[0];
    const rest = clean.slice(tier.length + 1);
    const annual = rest.startsWith("annual") || rest.startsWith("year");
    const monthly = rest === "month" || rest === "monthly";
    if (!annual && !monthly) return null;
    const entry = catalog[`${tier}_${annual ? "annual" : "monthly"}`];
    return sellablePlan(entry) ? entry : null;
  }
  return null;
}

/** Store one funnel event (shipsite_events, the same table /api/_site/events writes). */
async function recordEvent(env, request, name, props, visitor) {
  if (!env.DB) return;
  try {
    const key = visitor ?? (await visitorKey(request));
    await env.DB.prepare(
      "INSERT INTO shipsite_events (id, name, path, props, visitor, occurred_at) VALUES (?, ?, ?, ?, ?, ?)",
    )
      .bind(`evt_${randomHex(8)}`, name, "/pricing/", JSON.stringify(props ?? {}).slice(0, 2000), key, nowIso())
      .run();
  } catch (error) {
    // A funnel row must never cost the visitor their checkout.
    console.warn(`pay-event-failed:${name}: ${error?.message ?? error}`);
  }
}

/**
 * Whether this buyer has already paid us (the intro price is for a first-time
 * buyer only). A signed-in buyer is matched on their subject, otherwise a
 * valid email from the request is used. null = we cannot tell yet, and Waffo
 * then applies its own once-per-subscription trial cycle.
 */
async function priorPurchase(env, session, email) {
  if (!env.DB) return null;
  const sub = session?.user_sub ?? null;
  const mail = (email || session?.user_email || "").toString().trim().toLowerCase();
  if (!sub && !mail) return null;
  try {
    // Any completed historical purchase (even if later canceled or refunded)
    // disqualifies repeat $4.50 first-month intro pricing.
    const row = await env.DB.prepare(
      "SELECT 1 AS n FROM shipsite_orders WHERE status IN ('paid', 'canceled', 'refunded') AND (buyer_sub = ? OR lower(buyer_email) = ?) LIMIT 1",
    )
      .bind(sub, mail)
      .first();
    return Boolean(row);
  } catch {
    return null;
  }
}

/** Where Waffo sends the buyer back: the site's own address. */
function siteBase(env, request) {
  const origin = new URL(request.url).origin;
  let configured = "";
  try {
    configured = new URL(String(env.NEXT_PUBLIC_SITE_URL ?? "")).origin;
  } catch {
    configured = "";
  }
  // A preview/dev host in the var is not the buyer's address; the request's
  // own origin is. On the live domain both agree.
  if (!configured || /\.shipsite-preview\.dev$|\.workers\.dev$|^https?:\/\/localhost/.test(configured)) {
    return origin;
  }
  return configured;
}

// GET /api/pay/status — the setup contract: which key pair the checkout here
// charges with, read from the environment (SHIPSITE_ENVIRONMENT), never from
// which keys happen to exist. Keys are bound means a checkout can be opened.
export async function handlePayStatus(request, env) {
  const mode = waffoMode(env);
  // keysBound reads the same pair a checkout here signs with
  // (liveCredentials: PAYMENT_MERCHANT_ID/PAYMENT_PRIVATE_KEY), never a
  // second generation of names.
  const keysBound =
    mode === "live"
      ? Boolean(liveCredentials(env))
      : mode === "test"
        ? Boolean(env.PAYMENT_TEST_MERCHANT_ID && env.PAYMENT_TEST_PRIVATE_KEY)
        : false;
  // The active public product ids checkout charges with, keyed by catalog
  // plan; the product id is public (a checkout link carries it).
  const products = {};
  for (const [id, plan] of Object.entries(catalogFor(env))) {
    const productId = String(plan?.product_id ?? "").trim();
    if (productId) products[id] = productId;
  }
  return json(
    {
      keysBound,
      mode: mode === "live" ? "live" : "test",
      project: env.SHIPSITE_PROJECT_ID ?? null,
      products,
    },
    200,
    { "cache-control": "no-store" },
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
  // A cookie-free visitor gets only the public free plan and the public
  // limits (free tier plus the public pricing data): no buyer identity, no
  // private grants, usage or account fields leave this route unauthenticated.
  if (!session) {
    return json({
      plan: "free",
      paid: false,
      signedIn: false,
      limits: { ...TIERS.free, cloud_runs_remaining: TIERS.free.cloud_runs_limit },
      plans: TIERS,
    });
  }
  const limits = { ...TIERS[tier] };
  let used = 0;
  let resetsAt = null;
  let subRow = null;
  let orders = [];
  if (env.DB && session) {
    try {
      const [usageRow, subscriptionRow, orderRows] = await withTimeout(
        Promise.all([
          env.DB.prepare("SELECT cloud_runs FROM shipsite_usage WHERE subject = ? AND period = ?")
            .bind(session.user_sub, monthPeriod())
            .first(),
          env.DB.prepare(
            "SELECT tier, billing_period, status, current_period_end, amount_usd, updated_at FROM shipsite_subscriptions WHERE user_sub = ?",
          )
            .bind(session.user_sub)
            .first(),
          env.DB.prepare(
            `SELECT id, plan, tier, billing_period, amount_usd, currency, status, paid_at, created_at
               FROM shipsite_orders
              WHERE status IN ('paid', 'refunded', 'canceled')
                AND (buyer_sub = ? OR lower(buyer_email) = ?)
              ORDER BY COALESCE(paid_at, updated_at, created_at) DESC
              LIMIT 10`,
          )
            .bind(session.user_sub, String(session.user_email ?? "").trim().toLowerCase())
            .all(),
        ]),
        5000,
        "plan_details",
      );
      used = usageRow?.cloud_runs ?? 0;
      resetsAt = nextPeriodStartIso();
      subRow = subscriptionRow ?? null;
      orders = (orderRows?.results ?? []).map((o) => ({
        id: o.id ?? null,
        plan: o.plan ?? null,
        tier: o.tier ?? null,
        billing_period: o.billing_period ?? null,
        amount_usd: o.amount_usd ?? null,
        currency: o.currency ?? "USD",
        status: o.status ?? null,
        paid_at: o.paid_at ?? o.created_at ?? null,
      }));
    } catch {
      used = 0;
      resetsAt = null;
    }
  }
  return json({
    tier,
    billing_period: subRow?.billing_period ?? null,
    subscription_status: subRow?.status ?? (tier === "free" ? "free" : "active"),
    current_period_end: subRow?.current_period_end ?? null,
    amount_usd: subRow?.amount_usd ?? null,
    orders,
    limits: { ...limits, cloud_runs_remaining: Math.max(0, limits.cloud_runs_limit - used) },
    entitlement: {
      cloud_per_month: limits.cloud_runs_limit,
      cloud_split_minutes: limits.max_file_minutes,
      max_batch: limits.max_batch_files,
    },
    resets_at: resetsAt,
    plans: TIERS,
    // The paid plans as they are sold: amount, period and the provider, so a
    // client shows the same numbers the pricing page prints.
    price_catalog: Object.values(PLANS).map((plan) => ({
      id: plan.id,
      tier: plan.tier,
      billing_period: plan.billing_period,
      amount_usd: plan.amount_usd,
      intro_amount_usd: plan.intro_amount_usd,
    })),
    payment_ready: waffoReady(env),
  });
}

/**
 * GET /api/pay/checkout?plan=… — what the pricing page's checkout anchors
 * open. Payment requires sign-in (owner rule): an anonymous click lands on
 * the Google sign-in first, a signed-in click goes straight to Waffo's
 * hosted checkout. Nothing here answers raw JSON — every path is a redirect
 * a visitor can follow.
 */
export async function handlePayCheckoutLink(request, env) {
  const url = new URL(request.url);
  const plan = resolvePlan(url.searchParams.get("plan"), url.searchParams.get("period"), catalogFor(env));
  const base = siteBase(env, request);
  const back = `${base}/pricing/`;
  // The address the visitor came from holds the plan as the page spelled it
  // (maker, maker-annual, …); it goes back on every redirect so the plans page
  // can put the visitor in front of that same plan again.
  const requestedPlan = (url.searchParams.get("plan") ?? "").toString().trim().slice(0, 60);
  // A press that named no known plan still leaves a usable slug behind: the
  // plans page is told what was asked for and the funnel keeps the step.
  const planSlug = requestedPlan || (plan ? plan.id : "unknown");
  const periodParam = url.searchParams.get("period");
  /** The plans page with a notice the page shows, never a redirect with nothing on it. */
  const backWith = (code) => {
    const target = new URL(back);
    target.searchParams.set("checkout", code);
    target.searchParams.set("plan", planSlug);
    if (periodParam) target.searchParams.set("period", periodParam);
    return target.toString();
  };
  if (!plan) {
    // A press that goes nowhere is a step of the funnel too: it is counted as
    // a failed checkout rather than leaving the drop invisible.
    await recordEvent(env, request, "checkout_error", {
      reason: "unknown_plan",
      plan: planSlug,
      provider: "waffo",
      where: "pricing_link",
      signed_in: false,
    });
    return Response.redirect(backWith("unknown_plan"), 302);
  }

  let session = null;
  try {
    session = await withTimeout(sessionFor(request, env), 4000, "checkout_session");
  } catch {
    session = null;
  }
  // Every press of a plan's call to action that reaches this route is one
  // "opened checkout" step — signed in or not — so the drop between the press
  // and the payment page is counted on both sides of sign-in.
  await recordEvent(
    env,
    request,
    "checkout_opened",
    {
      plan: plan.id,
      tier: plan.tier,
      billing_period: plan.billing_period,
      list_price_usd: plan.amount_usd,
      provider: "waffo",
      where: "pricing_link",
      signed_in: Boolean(session),
    },
    session?.user_sub ? `sub:${session.user_sub}` : undefined,
  );
  if (!session?.user_sub || !session.user_email) {
    // Sign-in itself is a step: a press that ends at Google is where the
    // friction shows, and it is counted before the visitor leaves the site.
    await recordEvent(env, request, "signin_required", {
      plan: plan.id,
      tier: plan.tier,
      billing_period: plan.billing_period,
      where: "pricing_link",
      next: "checkout",
    });
    const resume = new URL("/api/pay/checkout", back);
    // Return to the same plan the visitor pressed, spelled the way the page
    // spelled it, so the second hop charges that tier.
    resume.searchParams.set("plan", url.searchParams.get("plan") || plan.id);
    if (periodParam) resume.searchParams.set("period", periodParam);
    // Sign-in is not connected on this copy: the visitor goes back to the
    // plans with a prompt that says what to do, never into a page that
    // silently explains nothing.
    if (!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET)) {
      await recordEvent(env, request, "checkout_error", {
        plan: plan.id,
        tier: plan.tier,
        billing_period: plan.billing_period,
        reason: "signin_unavailable",
        provider: "waffo",
        where: "pricing_link",
        signed_in: false,
      });
      return Response.redirect(backWith("signin_unavailable"), 302);
    }
    // The sign-in's return address is the checkout itself: once Google signs
    // the visitor in they land straight back here and go on to Waffo — no
    // second press of the buy button.
    const start = new URL("/api/auth/google/start", back);
    start.searchParams.set("next", `${resume.pathname}${resume.search}`);
    return Response.redirect(start.toString(), 302);
  }
  if (!waffoReady(env)) {
    await recordEvent(
      env,
      request,
      "checkout_error",
      {
        plan: plan.id,
        tier: plan.tier,
        billing_period: plan.billing_period,
        reason: "payment_not_connected",
        provider: "waffo",
        where: "pricing_link",
        signed_in: true,
      },
      session?.user_sub ? `sub:${session.user_sub}` : undefined,
    );
    return Response.redirect(backWith("unavailable"), 302);
  }

  const prior = await priorPurchase(env, session, session.user_email ?? "");
  const useIntro = plan.intro_amount_usd !== null && prior !== true;
  const amount = useIntro ? plan.intro_amount_usd : plan.amount_usd;
  const ref = `cs_${randomHex(10)}`;
  await recordEvent(
    env,
    request,
    "checkout_started",
    {
      plan: plan.id,
      tier: plan.tier,
      billing_period: plan.billing_period,
      amount_usd: amount,
      list_price_usd: plan.amount_usd,
      intro: useIntro,
      provider: "waffo",
      where: "pricing_link",
      signed_in: true,
      checkout_ref: ref,
    },
    session?.user_sub ? `sub:${session.user_sub}` : undefined,
  );

  const checkoutFailed = async (reason, extra = {}) => {
    await recordEvent(
      env,
      request,
      "checkout_error",
      {
        plan: plan.id,
        tier: plan.tier,
        billing_period: plan.billing_period,
        reason,
        provider: "waffo",
        where: "pricing_link",
        signed_in: true,
        checkout_ref: ref,
        ...extra,
      },
      session?.user_sub ? `sub:${session.user_sub}` : undefined,
    );
    return Response.redirect(backWith("unavailable"), 302);
  };

  let checkout;
  try {
    checkout = await createWaffoCheckoutWithRetry(env, {
      productId: plan.product_id,
      successUrl: `${back}?checkout=success&ref=${ref}`,
      cancelUrl: `${back}?checkout=cancel&ref=${ref}`,
      metadata: {
        shipsite_project_id: String(env.SHIPSITE_PROJECT_ID ?? ""),
        shipsite_tier_id: plan.tier,
        shipsite_plan_id: plan.id,
        shipsite_billing_period: plan.billing_period,
        checkout_ref: ref,
        ...(session?.user_sub ? { shipsite_user_sub: String(session.user_sub) } : {}),
      },
      orderRef: ref,
      withTrial: useIntro,
      buyer: { sub: session.user_sub, email: session.user_email ?? "" },
    });
  } catch (error) {
    const errorDetail = plainMessage(error, "unknown_error");
    const errorStatus = typeof error?.status === "number" ? error.status : null;
    console.warn(`waffo-checkout-failed:${plan.id}: status=${errorStatus ?? "none"} ${errorDetail}`);
    return checkoutFailed("checkout_failed", { error_detail: errorDetail, error_status: errorStatus });
  }
  const checkoutUrl = checkout?.checkoutUrl ?? checkout?.url ?? checkout?.redirectUrl;
  if (!checkoutUrl) return checkoutFailed("no_checkout_url");
  // From here the attempt is one open order: a checkout the buyer walks away
  // from stays 'pending' in shipsite_orders — the record the recovery step
  // works from — and the webhook settles this same row by its ref once the
  // payment lands.
  try {
    if (env.DB) {
      await env.DB.prepare(
        `INSERT OR IGNORE INTO shipsite_orders
           (id, provider_mode, provider_payment_id, provider_session_id, tier, plan, billing_period, amount_usd, currency, status, buyer_sub, buyer_email, test, raw, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'USD', 'pending', ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          `ord_${randomHex(10)}`,
          waffoMode(env) === "live" ? "live" : "test",
          `ref:${ref}`,
          String(checkout?.checkoutId ?? checkout?.sessionId ?? ref),
          plan.tier,
          plan.id,
          plan.billing_period,
          amount,
          session?.user_sub ? String(session.user_sub) : null,
          session?.user_email ?? "",
          waffoMode(env) === "test" ? 1 : 0,
          JSON.stringify({ via: "pricing_link", plan: plan.id, period: plan.billing_period }).slice(0, 2000),
          nowIso(),
          nowIso(),
        )
        .run();
    }
  } catch (error) {
    // The order row must never cost the visitor their checkout.
    console.warn(`pay-order-pending-failed:${plan.id}: ${error?.message ?? error}`);
  }
  return new Response(null, { status: 302, headers: { location: checkoutUrl, "cache-control": "private, no-store" } });
}

export async function handlePayCheckout(request, env) {
  const body = await readJson(request, 8_000);
  const plan = resolvePlan(body?.plan ?? body?.tier ?? body?.plan_id, body?.billing_period ?? body?.period, catalogFor(env));
  if (!plan) {
    return json(
      { error: "invalid_plan", detail: "Choose a plan: fast_monthly, fast_annual, studio_monthly or studio_annual." },
      400,
    );
  }
  let session = null;
  try {
    session = await withTimeout(sessionFor(request, env), 4000, "checkout_session");
  } catch {
    session = null;
  }
  if (!session?.user_sub || !session.user_email) {
    return json(
      { error: "sign_in_required", detail: "Sign in with Google before checking out — payment needs an account." },
      401,
    );
  }
  const email = typeof body?.email === "string" ? body.email.trim().slice(0, 254) : "";
  const where = typeof body?.where === "string" ? body.where.slice(0, 60) : "pricing";
  const prior = await priorPurchase(env, session, email);
  const useIntro = plan.intro_amount_usd !== null && prior !== true;
  const amount = useIntro ? plan.intro_amount_usd : plan.amount_usd;
  const ref = `cs_${randomHex(10)}`;

  // The funnel row goes in before the provider is called, so an attempt Waffo
  // later refuses is still counted (checkout_started follows the page's
  // paywall_shown / cta_click).
  await recordEvent(
    env,
    request,
    "checkout_started",
    {
      plan: plan.id,
      tier: plan.tier,
      billing_period: plan.billing_period,
      amount_usd: amount,
      list_price_usd: plan.amount_usd,
      intro: useIntro,
      provider: "waffo",
      where,
      signed_in: Boolean(session),
      checkout_ref: ref,
    },
    session?.user_sub ? `sub:${session.user_sub}` : undefined,
  );

  if (!waffoReady(env)) {
    return json({ error: "payment_not_connected", detail: NOT_CONNECTED }, 503);
  }

  const base = siteBase(env, request);
  const metadata = {
    shipsite_project_id: String(env.SHIPSITE_PROJECT_ID ?? ""),
    shipsite_tier_id: plan.tier,
    shipsite_plan_id: plan.id,
    shipsite_billing_period: plan.billing_period,
    checkout_ref: ref,
    ...(session?.user_sub ? { shipsite_user_sub: String(session.user_sub) } : {}),
  };

  let checkout;
  try {
    checkout = await createWaffoCheckoutWithRetry(env, {
      productId: plan.product_id,
      successUrl: `${base}/pricing/?checkout=success&ref=${ref}`,
      cancelUrl: `${base}/pricing/?checkout=cancel&ref=${ref}`,
      metadata,
      orderRef: ref,
      withTrial: useIntro,
      buyer: session ? { sub: session.user_sub, email: session.user_email ?? email } : email ? { email } : null,
    });
  } catch (error) {
    console.warn(`waffo-checkout-failed:${plan.id}: ${error?.message ?? error}`);
    return json(
      {
        error: "checkout_failed",
        detail: plainMessage(error, "The payment platform couldn't start this checkout; nothing was charged."),
      },
      502,
    );
  }

  const checkoutUrl = checkout?.checkoutUrl ?? checkout?.url ?? checkout?.redirectUrl;
  if (!checkoutUrl) {
    return json(
      { error: "checkout_failed", detail: "The payment platform didn't return a checkout link; nothing was charged." },
      502,
    );
  }

  // The attempt is visible in the record from this moment, under the ref the
  // webhook settles it by.
  if (env.DB) {
    try {
      await env.DB.prepare(
        `INSERT OR IGNORE INTO shipsite_orders
           (id, provider_mode, provider_payment_id, provider_session_id, tier, plan, billing_period, amount_usd, currency, status, buyer_sub, buyer_email, test, raw, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'USD', 'pending', ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          `ord_${randomHex(10)}`,
          waffoMode(env) === "live" ? "live" : "test",
          `ref:${ref}`,
          String(checkout.sessionId ?? ""),
          plan.tier,
          plan.id,
          plan.billing_period,
          amount,
          session?.user_sub ?? null,
          session?.user_email ?? email ?? null,
          waffoMode(env) === "test" ? 1 : 0,
          JSON.stringify({ where, checkout_url: checkoutUrl }).slice(0, 4000),
          nowIso(),
          nowIso(),
        )
        .run();
    } catch (error) {
      console.warn(`pay-order-pending-failed:${ref}: ${error?.message ?? error}`);
    }
  }

  return json({
    ok: true,
    checkout_url: checkoutUrl,
    checkout_ref: ref,
    session_id: checkout.sessionId ?? null,
    plan: plan.id,
    tier: plan.tier,
    billing_period: plan.billing_period,
    amount_usd: amount,
    list_price_usd: plan.amount_usd,
    currency: "USD",
    provider: "waffo",
    expires_at: checkout.expiresAt ?? null,
  });
}

const PAID_EVENTS = new Set([
  "order.completed",
  "subscription.activated",
  "subscription.payment_succeeded",
  "subscription.renewed",
  "subscription.recovered",
  "checkout.completed",
]);
const ENDED_EVENTS = new Set(["subscription.canceled"]);
const EXPIRED_EVENTS = new Set([
  "subscription.expired",
  "subscription.past_due",
  "subscription.paused",
  "subscription.payment_failed",
]);
const REFUND_EVENTS = new Set(["refund.succeeded"]);

function defaultPeriodEndIso(billingPeriod, fromIso) {
  const baseMs = fromIso && Number.isFinite(Date.parse(fromIso)) ? Date.parse(fromIso) : Date.now();
  const days = billingPeriod === "annual" ? 366 : 31;
  return new Date(baseMs + days * 86_400_000).toISOString();
}

function numberOrNull(value) {
  const n = Number(String(value ?? "").replace(/[^0-9.\-]/g, ""));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

/**
 * Writes one verified Waffo event: the order row and the entitlement, once per
 * provider payment id (a retried delivery records nothing twice), plus the
 * purchase/refund row in the selling funnel.
 */
export async function recordWaffoEvent(env, event) {
  const type = String(event?.eventType ?? "");
  const data = event?.data ?? {};
  const paymentId = String(data.orderId ?? data.paymentId ?? data.subscriptionId ?? event?.eventId ?? "");
  if (!paymentId) return { recorded: false, reason: "no_payment_id" };
  const kind = REFUND_EVENTS.has(type)
    ? "refunded"
    : EXPIRED_EVENTS.has(type)
      ? "expired"
      : ENDED_EVENTS.has(type)
        ? "canceled"
        : PAID_EVENTS.has(type)
          ? "paid"
          : "other";
  if (kind === "other") return { recorded: false, reason: "ignored_event", event_type: type };

  const meta = data.orderMetadata ?? {};
  const plan = PLANS[String(meta.shipsite_plan_id ?? "")] ?? null;
  const tier = plan?.tier ?? (meta.shipsite_tier_id ? String(meta.shipsite_tier_id) : null);
  const billingPeriod =
    plan?.billing_period ?? (meta.shipsite_billing_period ? String(meta.shipsite_billing_period) : null);
  const amount = numberOrNull(data.chargedAmount ?? data.refundedAmount ?? data.amount ?? data.listPrice?.total);
  const currency = String(data.currency ?? "USD").toUpperCase().slice(0, 8);
  const buyerSub = data.merchantProvidedBuyerIdentity ?? meta.shipsite_user_sub ?? null;
  const buyerEmail = data.buyerEmail ?? null;
  const ref = data.orderMerchantExternalId ?? meta.checkout_ref ?? null;
  const isTest = event?.mode === "test" ? 1 : 0;
  const providerMode = isTest ? "test" : "live";
  const now = nowIso();
  const raw = JSON.stringify(event).slice(0, 8000);
  if (!env.DB) return { recorded: false, reason: "no_storage" };

  let changed = 0;
  if (kind === "paid") {
    if (ref) {
      const res = await env.DB.prepare(
        `UPDATE shipsite_orders
            SET provider_payment_id = ?, provider_mode = ?, status = 'paid', amount_usd = COALESCE(?, amount_usd),
                currency = ?, buyer_sub = COALESCE(?, buyer_sub), buyer_email = COALESCE(?, buyer_email),
                tier = COALESCE(?, tier), plan = COALESCE(?, plan), billing_period = COALESCE(?, billing_period),
                raw = ?, updated_at = ?, paid_at = ?
          WHERE provider_payment_id = ? AND status <> 'paid'`,
      )
        .bind(
          paymentId,
          providerMode,
          amount,
          currency,
          buyerSub,
          buyerEmail,
          tier,
          plan?.id ?? null,
          billingPeriod,
          raw,
          now,
          now,
          `ref:${ref}`,
        )
        .run();
      changed = res?.meta?.changes ?? 0;
    }
    if (!changed) {
      const res = await env.DB.prepare(
        `INSERT OR IGNORE INTO shipsite_orders
           (id, provider_mode, provider_payment_id, provider_session_id, tier, plan, billing_period, amount_usd, currency, status, buyer_sub, buyer_email, test, raw, created_at, updated_at, paid_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'paid', ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          `ord_${randomHex(10)}`,
          providerMode,
          paymentId,
          String(event.eventId ?? ""),
          tier ?? "unknown",
          plan?.id ?? null,
          billingPeriod,
          amount,
          currency,
          buyerSub,
          buyerEmail,
          isTest,
          raw,
          now,
          now,
          now,
        )
        .run();
      changed = res?.meta?.changes ?? 0;
    }
  } else {
    const status = kind === "refunded" ? "refunded" : kind === "expired" ? "expired" : "canceled";
    const res = await env.DB.prepare(
      "UPDATE shipsite_orders SET status = ?, raw = ?, updated_at = ? WHERE provider_payment_id = ? AND status <> ?",
    )
      .bind(status, raw, now, paymentId, status)
      .run();
    changed = res?.meta?.changes ?? 0;
    if (!changed) {
      const ins = await env.DB.prepare(
        `INSERT OR IGNORE INTO shipsite_orders
           (id, provider_mode, provider_payment_id, provider_session_id, tier, plan, billing_period, amount_usd, currency, status, buyer_sub, buyer_email, test, raw, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
        .bind(
          `ord_${randomHex(10)}`,
          providerMode,
          paymentId,
          String(event.eventId ?? ""),
          tier ?? "unknown",
          plan?.id ?? null,
          billingPeriod,
          amount,
          currency,
          status,
          buyerSub,
          buyerEmail,
          isTest,
          raw,
          now,
          now,
        )
        .run();
      changed = ins?.meta?.changes ?? 0;
    }
  }

  if (!changed) return { recorded: false, reason: "duplicate", payment_id: paymentId };

  // Resolve buyer subject for both grants and revocations. Revocations must NOT
  // require `tier` (Waffo cancel/refund events often omit orderMetadata).
  let targetSub = buyerSub ? String(buyerSub) : null;
  if (!targetSub && kind !== "paid") {
    try {
      const subId = data.subscriptionId ? String(data.subscriptionId) : null;
      if (subId) {
        const subRow = await env.DB.prepare(
          "SELECT user_sub FROM shipsite_subscriptions WHERE provider_customer_id = ? LIMIT 1",
        )
          .bind(subId)
          .first();
        if (subRow?.user_sub) targetSub = String(subRow.user_sub);
      }
      if (!targetSub) {
        const row = await env.DB.prepare(
          "SELECT buyer_sub FROM shipsite_orders WHERE (provider_payment_id = ? OR (? <> '' AND lower(buyer_email) = ?)) AND buyer_sub IS NOT NULL ORDER BY updated_at DESC LIMIT 1",
        )
          .bind(paymentId, String(buyerEmail ?? "").trim().toLowerCase(), String(buyerEmail ?? "").trim().toLowerCase())
          .first();
        if (row?.buyer_sub) targetSub = String(row.buyer_sub);
      }
    } catch {
      targetSub = null;
    }
  }

  if (kind === "paid" && targetSub && tier) {
    try {
      const periodEnd = data.currentPeriodEnd ?? data.periodEnd ?? defaultPeriodEndIso(billingPeriod, now);
      await env.DB.prepare(
        `INSERT INTO shipsite_subscriptions
           (user_sub, tier, billing_period, status, provider, provider_customer_id, current_period_end, amount_usd, updated_at)
         VALUES (?, ?, ?, 'active', 'waffo', ?, ?, ?, ?)
         ON CONFLICT(user_sub) DO UPDATE SET
           tier = excluded.tier, billing_period = excluded.billing_period, status = 'active',
           provider = 'waffo',
           provider_customer_id = COALESCE(excluded.provider_customer_id, shipsite_subscriptions.provider_customer_id),
           current_period_end = COALESCE(excluded.current_period_end, shipsite_subscriptions.current_period_end),
           amount_usd = COALESCE(excluded.amount_usd, shipsite_subscriptions.amount_usd),
           updated_at = excluded.updated_at`,
      )
        .bind(
          targetSub,
          tier,
          billingPeriod,
          data.subscriptionId ?? paymentId,
          periodEnd,
          amount,
          now,
        )
        .run();
    } catch (error) {
      console.warn(`pay-entitlement-failed:${paymentId}: ${error?.message ?? error}`);
    }
  } else if (kind !== "paid" && targetSub) {
    try {
      const nextStatus = kind === "refunded" ? "refunded" : kind === "expired" ? "expired" : "canceled";
      const explicitEnd = data.currentPeriodEnd ?? data.periodEnd ?? null;
      await env.DB.prepare(
        `UPDATE shipsite_subscriptions
            SET status = ?,
                current_period_end = CASE WHEN ? IN ('refunded', 'expired') THEN ? ELSE COALESCE(?, current_period_end) END,
                updated_at = ?
          WHERE user_sub = ?`,
      )
        .bind(nextStatus, nextStatus, now, explicitEnd, now, targetSub)
        .run();
    } catch (error) {
      console.warn(`pay-entitlement-revoke-failed:${paymentId}: ${error?.message ?? error}`);
    }
  }

  const visitor = `waffo:${(await sha256Hex(paymentId)).slice(0, 16)}`;
  await recordEvent(
    env,
    null,
    kind === "paid" ? "purchase" : kind === "refunded" ? "refund" : "subscription_canceled",
    {
      plan: plan?.id ?? null,
      tier: tier ?? null,
      billing_period: billingPeriod ?? null,
      amount_usd: amount,
      currency,
      provider: "waffo",
      order_id: paymentId,
      event_type: type,
      test: Boolean(isTest),
    },
    visitor,
  );

  return { recorded: true, status: kind, payment_id: paymentId, tier: tier ?? null };
}

export async function handlePayWebhook(request, env) {
  if (!waffoReady(env)) {
    return json({ error: "payment_not_connected", detail: "No payment platform is connected on this copy yet." }, 503);
  }
  let raw = "";
  try {
    raw = await request.text();
  } catch {
    return json({ error: "invalid_body", detail: "The webhook body could not be read." }, 400);
  }
  if (!raw || raw.length > 200_000) {
    return json({ error: "invalid_body", detail: "The webhook body is empty or too large." }, 400);
  }
  // Never trust an unsigned body: Waffo signs `t.body` with its own key for
  // this environment's mode.
  const verified = await verifyWaffoWebhook(env, raw, request.headers.get("x-waffo-signature"));
  if (!verified) {
    return json({ error: "invalid_signature", detail: "This event could not be verified, so nothing was recorded." }, 400);
  }
  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    return json({ error: "invalid_body", detail: "The webhook body is not JSON." }, 400);
  }
  // A test-mode event never grants a plan on a live Worker.
  if (event?.mode && waffoMode(env) && event.mode !== waffoMode(env)) {
    return json({ ok: true, ignored: "mode_mismatch" });
  }
  try {
    const result = await recordWaffoEvent(env, event);
    return json({ ok: true, ...result });
  } catch (error) {
    console.warn(`pay-webhook-failed: ${error?.message ?? error}`);
    return json(
      { error: "webhook_record_failed", detail: "The event was verified but could not be recorded; it will be retried." },
      500,
    );
  }
}

export async function handlePayPortal(request, env) {
  const wantsHtml = (request.headers.get("accept") || "").includes("text/html");
  const base = siteBase(env, request);
  let session = null;
  try {
    session = await withTimeout(sessionFor(request, env), 4000, "portal_session");
  } catch {
    session = null;
  }
  // A visitor who opens the portal link in the browser is taken through
  // sign-in (payment requires an account) and then to the manage/cancel
  // section of their account page — never raw JSON. Waffo has no hosted
  // portal endpoint, so the section there explains the two supported
  // routes: the cancel link in the provider's receipt, or contact.
  if (wantsHtml) {
    if (!session) {
      const start = new URL("/api/auth/google/start", base);
      start.searchParams.set("next", "/api/pay/portal");
      return Response.redirect(start.toString(), 302);
    }
    return Response.redirect(`${base}/account/#manage-plan`, 302);
  }
  if (!waffoReady(env)) {
    return json({ error: "payment_not_connected", detail: "Billing isn't open on this copy yet." }, 503);
  }
  if (!session) {
    return json({ error: "not_signed_in", detail: "Sign in to manage a plan; the free tool needs no account." }, 401);
  }
  // Waffo hosts receipts and cancellation behind the buyer's own checkout
  // link; there is no separate portal endpoint here.
  return json({
    ok: true,
    url: `${base}/account/#manage-plan`,
    detail: "Manage or cancel a plan from the link in your Waffo receipt, or contact us and we will do it for you.",
  });
}

/**
 * /api/pay/restore — put a purchase this verified identity has already paid
 * for back on the account. The newest shipsite_orders row with status 'paid'
 * whose buyer subject or buyer email matches the signed-in Google session is
 * re-granted with the same atomic upsert the webhook uses. Nothing here reads
 * a checkout return URL and no success page is trusted: the grant is decided
 * only by stored order rows the verified webhook wrote, and the session comes
 * from the Google callback, never from a link parameter. Guest sales are
 * covered because the match is on the order's buyer email: signing in with
 * the address the purchase was paid under binds the order to the account
 * (buyer_sub backfilled) and the plan returns — on any device, since the
 * entitlement lives in shipsite_subscriptions keyed by the account subject,
 * not in a browser cookie. Restore stays available even where new sales are
 * closed: a buyer who already paid keeps their plan.
 */
export async function handlePayRestore(request, env) {
  const wantsHtml = (request.headers.get("accept") || "").includes("text/html");
  const base = siteBase(env, request);
  let session = null;
  try {
    session = await withTimeout(sessionFor(request, env), 4000, "restore_session");
  } catch {
    session = null;
  }
  // A browser navigation without a session goes through sign-in first — the
  // same graceful redirect checkout uses — and returns here signed in.
  if (wantsHtml && !session) {
    const start = new URL("/api/auth/google/start", base);
    start.searchParams.set("next", "/api/pay/restore");
    return Response.redirect(start.toString(), 302);
  }
  if (!session || !String(session.user_sub ?? "").trim()) {
    // The fetch path (the account area's restore button) answers an explicit
    // 401 carrying the code the page shows its sign-in prompt from; a browser
    // navigation was already redirected through sign-in above.
    return json(
      {
        code: "not_signed_in",
        error: "not_signed_in",
        detail: "Sign in with Google to restore a purchase; the free tool needs no account.",
      },
      401,
    );
  }
  if (!env.DB) {
    return json({ error: "storage_unavailable", detail: "Purchases can't be looked up right now; try again shortly." }, 503);
  }
  const sub = String(session.user_sub).trim();
  const email = String(session.user_email ?? "").trim().toLowerCase();
  const requireLive = waffoMode(env) === "live";
  let order = null;
  let latestEnding = null;
  let existingSub = null;
  try {
    [order, latestEnding, existingSub] = await Promise.all([
      env.DB.prepare(
        `SELECT tier, plan, billing_period, amount_usd, currency, provider_payment_id,
                COALESCE(paid_at, updated_at, created_at) AS paid_ts
           FROM shipsite_orders
          WHERE status = 'paid'
            AND (? = 0 OR test = 0)
            AND (buyer_sub = ? OR lower(buyer_email) = ?)
          ORDER BY COALESCE(paid_at, updated_at, created_at) DESC
          LIMIT 1`,
      )
        .bind(requireLive ? 1 : 0, sub, email)
        .first(),
      env.DB.prepare(
        `SELECT status, COALESCE(updated_at, created_at) AS end_ts
           FROM shipsite_orders
          WHERE status IN ('canceled', 'refunded', 'expired')
            AND (? = 0 OR test = 0)
            AND (buyer_sub = ? OR lower(buyer_email) = ?)
          ORDER BY COALESCE(updated_at, created_at) DESC
          LIMIT 1`,
      )
        .bind(requireLive ? 1 : 0, sub, email)
        .first(),
      env.DB.prepare("SELECT status, current_period_end, updated_at FROM shipsite_subscriptions WHERE user_sub = ?")
        .bind(sub)
        .first(),
    ]);
  } catch (error) {
    console.warn(`pay-restore-lookup-failed:${sub}: ${error?.message ?? error}`);
    order = null;
  }
  const tier = order?.tier && TIERS[String(order.tier)] ? String(order.tier) : null;
  const paidMs = order?.paid_ts ? Date.parse(String(order.paid_ts)) : NaN;
  const endMs = latestEnding?.end_ts ? Date.parse(String(latestEnding.end_ts)) : NaN;
  const periodEndIso = order ? defaultPeriodEndIso(order.billing_period, order.paid_ts) : null;
  const periodEndMs = periodEndIso ? Date.parse(periodEndIso) : NaN;
  const subRevoked =
    existingSub &&
    ["refunded", "expired", "canceled"].includes(String(existingSub.status)) &&
    (!Number.isFinite(paidMs) ||
      (existingSub.updated_at && Date.parse(String(existingSub.updated_at)) >= paidMs));
  const newerCancelOrRefund = Number.isFinite(endMs) && Number.isFinite(paidMs) && endMs >= paidMs;
  const periodExpired = Number.isFinite(periodEndMs) && periodEndMs <= Date.now();

  if (!tier || subRevoked || newerCancelOrRefund || periodExpired) {
    // Nothing active/eligible matched. A browser navigation still lands on the
    // account page; a fetch (the account area's restore button) gets an
    // explicit, machine-readable 404 whose code the page can show its
    // "no purchase found" copy from — never a 200 the client must guess from
    // restored:false. The free tool still works.
    await recordEvent(env, request, "restore_none", { matched: false, email_known: Boolean(email) }, `sub:${sub}`);
    if (wantsHtml) return Response.redirect(`${base}/account/#manage-plan`, 302);
    return json(
      {
        code: "no_purchase_found",
        error: "no_purchase_found",
        restored: false,
        tier: "free",
        detail: "No active paid purchase is recorded under this Google account or its email.",
      },
      404,
    );
  }
  // Bind a guest order bought under this email to this account, so later
  // lookups (portal, refunds, support) find the buyer by subject alone.
  try {
    await env.DB.prepare(
      "UPDATE shipsite_orders SET buyer_sub = ?, updated_at = ? WHERE buyer_sub IS NULL AND lower(buyer_email) = ? AND status = 'paid'",
    )
      .bind(sub, nowIso(), email)
      .run();
  } catch {
    // The grant below does not depend on the backfill.
  }
  try {
    await env.DB.prepare(
      `INSERT INTO shipsite_subscriptions
         (user_sub, tier, billing_period, status, provider, provider_customer_id, current_period_end, amount_usd, updated_at)
       VALUES (?, ?, ?, 'active', 'waffo', ?, ?, ?, ?)
       ON CONFLICT(user_sub) DO UPDATE SET
         tier = excluded.tier, billing_period = excluded.billing_period, status = 'active',
         provider = 'waffo',
         provider_customer_id = COALESCE(excluded.provider_customer_id, shipsite_subscriptions.provider_customer_id),
         current_period_end = COALESCE(excluded.current_period_end, shipsite_subscriptions.current_period_end),
         amount_usd = COALESCE(excluded.amount_usd, shipsite_subscriptions.amount_usd),
         updated_at = excluded.updated_at`,
    )
      .bind(sub, tier, order.billing_period ?? null, order.provider_payment_id ?? null, periodEndIso, order.amount_usd ?? null, nowIso())
      .run();
  } catch (error) {
    console.warn(`pay-restore-grant-failed:${sub}: ${error?.message ?? error}`);
    return json(
      { error: "restore_failed", detail: "The plan could not be re-activated just now; try again shortly." },
      500,
    );
  }
  await recordEvent(
    env,
    request,
    "purchase_restored",
    {
      plan: order.plan ?? null,
      tier,
      billing_period: order.billing_period ?? null,
      amount_usd: order.amount_usd ?? null,
      provider: "waffo",
    },
    `sub:${sub}`,
  );
  if (wantsHtml) return Response.redirect(`${base}/account/#manage-plan`, 302);
  return json({
    ok: true,
    restored: true,
    tier,
    plan: order.plan ?? null,
    billing_period: order.billing_period ?? null,
  });
}
