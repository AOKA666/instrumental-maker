// Offline checkout harness — the plan's offline-checkout.json contract, no
// network anywhere. Reads .shipsite/plan/offline-checkout.json:
//   {"offlineOnly":true,"plans":[],"reject":["missing_price","unknown_plan","wrong_interval"]}
// An empty (or missing) plans list means rejection tests ONLY: no checkout is
// started, no hosted checkout is claimed, no credentials are read or copied.
// globalThis.fetch is replaced by a recorder that fails the run if anything
// tries to leave the process, so "no request was sent" is measured, not
// assumed. The entitlement restore is proven against an in-memory D1 seeded
// with fixture orders (test fixtures only — never a real or bench order).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fixturePath = path.join(root, ".shipsite", "plan", "offline-checkout.json");

let fixture = { offlineOnly: true, plans: [], reject: [] };
try {
  fixture = JSON.parse(readFileSync(fixturePath, "utf8"));
} catch (error) {
  console.error(`offline-checkout: cannot read ${fixturePath}: ${error?.message ?? error}`);
  process.exit(1);
}
if (fixture.offlineOnly !== true) {
  console.error("offline-checkout: fixture is not offlineOnly=true — refusing to run.");
  process.exit(1);
}
const plans = Array.isArray(fixture.plans) ? fixture.plans : [];
const rejectList = Array.isArray(fixture.reject) ? fixture.reject : ["missing_price", "unknown_plan", "wrong_interval"];
const rejectionOnly = plans.length === 0;

// ---- The mock provider: capture every request, never touch the network. ----
const captured = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input?.url ?? String(input);
  captured.push({ url, method: init?.method ?? "GET" });
  throw new Error(`offline-checkout: network call attempted to ${url}`);
};

let passed = 0;
const failures = [];
function check(name, condition, detail = "") {
  if (condition) {
    passed += 1;
    console.log(`  ok  ${name}`);
  } else {
    failures.push(`${name}${detail ? ` — ${detail}` : ""}`);
    console.error(`FAIL  ${name}${detail ? ` — ${detail}` : ""}`);
  }
}
function eq(name, actual, expected) {
  check(name, JSON.stringify(actual) === JSON.stringify(expected), `got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
}

// ---- Module under test (imported after the fetch recorder is installed). ----
const pay = await import(path.join(root, "backend", "pay.mjs"));
const util = await import(path.join(root, "backend", "util.mjs"));
const { resolvePlan, sellablePlan, PLANS } = pay;
const { TIERS } = util;

// ---------------------------------------------------------------------------
// 1. Exact mapping against the approved pricing contract (pricing.md):
//    maker = $4.50 first month then $9/mo, maker yearly $90, studio $19/mo,
//    studio yearly $190. The harness asserts the resolvePlan mapping exactly.
// ---------------------------------------------------------------------------
console.log("\n[mapping] contract ids resolve to the approved plan, price and period");
const CONTRACT = [
  { name: "maker", id: "fast_monthly", tier: "fast", period: "monthly", amount: 9, intro: 4.5 },
  { name: "maker_monthly", id: "fast_monthly", tier: "fast", period: "monthly", amount: 9, intro: 4.5 },
  { name: "maker_yearly", id: "fast_annual", tier: "fast", period: "annual", amount: 90, intro: null },
  { name: "studio", id: "studio_monthly", tier: "studio", period: "monthly", amount: 19, intro: null },
  { name: "studio_yearly", id: "studio_annual", tier: "studio", period: "annual", amount: 190, intro: null },
  { name: "fast_monthly", id: "fast_monthly", tier: "fast", period: "monthly", amount: 9, intro: 4.5 },
];
for (const c of CONTRACT) {
  const plan = resolvePlan(c.name);
  check(`${c.name} -> ${c.id}`, plan?.id === c.id, plan ? `got ${plan.id}` : "got null");
  if (plan) {
    eq(`${c.id}.tier`, plan.tier, c.tier);
    eq(`${c.id}.billing_period`, plan.billing_period, c.period);
    eq(`${c.id}.amount_usd`, plan.amount_usd, c.amount);
    eq(`${c.id}.intro_amount_usd`, plan.intro_amount_usd ?? null, c.intro);
    check(`${c.id}.product_id set`, Boolean(String(plan.product_id ?? "").trim()));
    check(`${c.id} in TIERS`, Boolean(TIERS[plan.tier]));
  }
}
// A tier with an explicit period argument resolves the same entry.
eq('resolvePlan("maker","yearly").id', resolvePlan("maker", "yearly")?.id, "fast_annual");
eq('resolvePlan("studio","month").id', resolvePlan("studio", "month")?.id, "studio_monthly");
// Every sellable entry is sellable; the catalog is fully mapped.
for (const [id, plan] of Object.entries(PLANS)) {
  check(`sellablePlan(${id})`, sellablePlan(plan) === true);
}

// ---------------------------------------------------------------------------
// 2. Rejection tests (offline-checkout.json reject list). An unknown plan, a
//    wrong period and a missing price resolve to null — never a guessed sale.
// ---------------------------------------------------------------------------
console.log("\n[reject] unknown_plan / wrong_interval / missing_price");
if (rejectList.includes("unknown_plan")) {
  for (const bad of ["", "free", "deluxe", "monthly", "yearly", "enterprise", "maker_premium", "null"]) {
    eq(`resolvePlan(${JSON.stringify(bad)})`, resolvePlan(bad), null);
  }
  // Punctuation and case are deliberately normalized away ("FAST!!" is the
  // fast monthly plan, correctly priced), not a rejection.
  const fastEntry = resolvePlan("FAST!!");
  eq("resolvePlan(\"FAST!!\") normalizes to fast monthly", fastEntry?.product_id, resolvePlan("fast_monthly")?.product_id);
}
if (rejectList.includes("wrong_interval")) {
  eq('resolvePlan("maker","weekly")', resolvePlan("maker", "weekly"), null);
  eq('resolvePlan("maker","biweekly")', resolvePlan("maker", "biweekly"), null);
  eq('resolvePlan("fast_weekly")', resolvePlan("fast_weekly"), null);
  eq('resolvePlan("studio_fortnightly")', resolvePlan("studio_fortnightly"), null);
  eq('resolvePlan("fast_quarterly")', resolvePlan("fast_quarterly"), null);
}
if (rejectList.includes("missing_price")) {
  const noPrice = { ...PLANS, fast_monthly: { ...PLANS.fast_monthly, amount_usd: undefined } };
  eq("missing amount_usd", resolvePlan("maker", null, noPrice), null);
  const zeroPrice = { ...PLANS, fast_monthly: { ...PLANS.fast_monthly, amount_usd: 0 } };
  eq("amount_usd = 0", resolvePlan("maker", null, zeroPrice), null);
  const noProduct = { ...PLANS, studio_annual: { ...PLANS.studio_annual, product_id: "" } };
  eq("missing product_id", resolvePlan("studio_yearly", null, noProduct), null);
  const nullEntry = { ...PLANS, fast_annual: null };
  eq("null catalog entry", resolvePlan("maker_yearly", null, nullEntry), null);
  check("sellablePlan rejects missing price", sellablePlan({ amount_usd: undefined, product_id: "x" }) === false);
  check("sellablePlan rejects zero price", sellablePlan({ amount_usd: 0, product_id: "x" }) === false);
  check("sellablePlan rejects null", sellablePlan(null) === false);
}
// Empty catalog = sales closed: nothing resolves, nothing sells.
const emptyCatalog = {};
for (const name of ["maker", "maker_yearly", "studio", "studio_yearly", "fast_monthly"]) {
  eq(`sales closed: resolvePlan(${name}, empty catalog)`, resolvePlan(name, null, emptyCatalog), null);
}

// ---------------------------------------------------------------------------
// 3. Entitlement returns on another device — fixture orders in an in-memory
//    D1, restore decided only by stored paid rows + the verified session,
//    never from a return URL. Guest sale bought under an email on device A is
//    restored on device B (fresh session) and visible on device C.
// ---------------------------------------------------------------------------
console.log("\n[restore] fixture orders, in-memory D1, no network");
const BUYER_EMAIL = "buyer.test@example.com";
const GUEST_SUB = null;
const USER_B = "sub_user-device-b";
const now = Date.now();
const future = new Date(now + 30 * 24 * 3600 * 1000).toISOString();
const past = new Date(now - 3600 * 1000).toISOString();

function memoryD1() {
  const db = {
    sessions: [],
    orders: [],
    subscriptions: [],
    events: [],
  };
  const like = (sql, re) => re.test(sql.replace(/\s+/g, " ").trim());
  function prepare(sql) {
    let args = [];
    const stmt = {
      bind: (...a) => {
        args = a;
        return stmt;
      },
      async first() {
        const s = sql.replace(/\s+/g, " ");
        if (like(sql, /FROM shipsite_sessions WHERE token_hash/)) {
          return db.sessions.find((r) => r.token_hash === args[0] && r.expires_at > args[1]) ?? null;
        }
        if (like(sql, /FROM shipsite_orders WHERE status = 'paid' AND \(buyer_sub = \? OR lower\(buyer_email\) = \?\)/)) {
          const rows = db.orders
            .filter((r) => r.status === "paid" && (r.buyer_sub === args[0] || String(r.buyer_email).toLowerCase() === args[1]))
            .sort((a, b) => String(b.paid_at ?? "").localeCompare(String(a.paid_at ?? "")));
          return rows[0] ?? null;
        }
        if (like(sql, /SELECT tier, status FROM shipsite_subscriptions WHERE user_sub/)) {
          return db.subscriptions.find((r) => r.user_sub === args[0]) ?? null;
        }
        return null;
      },
      async all() {
        return { results: [] };
      },
      async run() {
        const s = sql.replace(/\s+/g, " ");
        if (like(sql, /INSERT INTO shipsite_events/)) {
          db.events.push({ id: args[0], name: args[1], props: args[3], visitor: args[4] });
          return { success: true };
        }
        if (like(sql, /UPDATE shipsite_orders SET buyer_sub/)) {
          for (const r of db.orders) {
            if (r.buyer_sub === null && String(r.buyer_email).toLowerCase() === args[2] && r.status === "paid") {
              r.buyer_sub = args[0];
              r.updated_at = args[1];
            }
          }
          return { success: true };
        }
        if (like(sql, /INSERT INTO shipsite_subscriptions/)) {
          // [user_sub, tier, billing_period, provider_customer_id, current_period_end, amount_usd, updated_at]
          const [user_sub, tier, period, customerId, periodEnd, amount, updatedAt] = args;
          const existing = db.subscriptions.find((r) => r.user_sub === user_sub);
          if (existing) {
            existing.tier = tier;
            existing.billing_period = period;
            existing.status = "active";
            existing.provider_customer_id = customerId ?? existing.provider_customer_id;
            existing.current_period_end = periodEnd ?? existing.current_period_end;
            existing.amount_usd = amount ?? existing.amount_usd;
            existing.updated_at = updatedAt;
          } else {
            db.subscriptions.push({
              user_sub,
              tier,
              billing_period: period,
              status: "active",
              provider: "waffo",
              provider_customer_id: customerId,
              current_period_end: periodEnd,
              amount_usd: amount,
              updated_at: updatedAt,
            });
          }
          return { success: true };
        }
        throw new Error(`offline-checkout: unexpected SQL in test: ${s.slice(0, 120)}`);
      },
    };
    return stmt;
  }
  return { db, prepare };
}

const store = memoryD1();
const env = { DB: { prepare: store.prepare } };

// Fixture: the guest order the webhook wrote on device A (no account yet).
store.db.orders.push({
  order_id: "ord_fixture_guest_001",
  tier: "fast",
  plan: "fast_monthly",
  billing_period: "monthly",
  amount_usd: 4.5,
  currency: "usd",
  status: "paid",
  buyer_email: BUYER_EMAIL,
  buyer_sub: GUEST_SUB,
  provider_payment_id: "pay_fixture_001",
  paid_at: past,
  created_at: past,
});
// Fixture: a DIFFERENT buyer's paid order — must never be matched to ours.
store.db.orders.push({
  order_id: "ord_fixture_other_002",
  tier: "studio",
  plan: "studio_monthly",
  billing_period: "monthly",
  amount_usd: 19,
  currency: "usd",
  status: "paid",
  buyer_email: "someone.else@example.com",
  buyer_sub: "sub_someone-else",
  provider_payment_id: "pay_fixture_002",
  paid_at: new Date(now - 60 * 1000).toISOString(),
  created_at: past,
});
// …and their live subscription: device B's grant must never touch it.
store.db.subscriptions.push({
  user_sub: "sub_someone-else",
  tier: "studio",
  billing_period: "monthly",
  status: "active",
  current_period_end: future,
  amount_usd: 19,
  updated_at: past,
});

function restoreRequest({ url = "https://site.test/api/pay/restore", cookie = null, html = false } = {}) {
  const headers = new Headers({ accept: html ? "text/html" : "application/json" });
  if (cookie) headers.set("cookie", `${util.SESSION_COOKIE}=${encodeURIComponent(cookie)}`);
  return new Request(url, { headers, redirect: "manual" });
}
async function addSession(token, userSub, userEmail) {
  store.db.sessions.push({
    token_hash: await util.sha256Hex(token),
    user_sub: userSub,
    user_email: userEmail,
    expires_at: future,
    created_at: past,
  });
}

// 3a. No session: JSON answers 401; a return URL full of query parameters is
//     never trusted — the HTML navigation goes to sign-in instead.
{
  const res = await pay.handlePayRestore(restoreRequest({ url: "https://site.test/api/pay/restore?paid=1&tier=studio&session=forged" }), env);
  eq("guest JSON without session -> 401", res.status, 401);
  const body = await res.json();
  eq("guest JSON error", body.error, "not_signed_in");
  eq("no grant from a return URL", store.db.subscriptions.filter((r) => r.user_sub === USER_B).length, 0);
  const html = await pay.handlePayRestore(restoreRequest({ html: true }), env);
  eq("guest HTML -> 302 to sign-in", html.status, 302);
  eq("sign-in redirect target", html.headers.get("location"), "https://site.test/api/auth/google/start?next=%2Fapi%2Fpay%2Frestore");
  eq("still no grant", store.db.subscriptions.filter((r) => r.user_sub === USER_B).length, 0);
}

// 3b. Device B: the buyer signs in with the purchase email. The guest order
//     is matched by email (never by "last pending row"), bound to the
//     account and granted with the webhook's atomic upsert.
const TOKEN_B = "tok-fixture-device-b";
await addSession(TOKEN_B, USER_B, BUYER_EMAIL);
{
  const res = await pay.handlePayRestore(restoreRequest({ cookie: TOKEN_B }), env);
  eq("device B restore -> 200", res.status, 200);
  const body = await res.json();
  eq("restored true", body.restored, true);
  eq("tier fast", body.tier, "fast");
  eq("plan fast_monthly", body.plan, "fast_monthly");
  eq("billing monthly", body.billing_period, "monthly");
  const grants = store.db.subscriptions.filter((r) => r.user_sub === USER_B);
  eq("exactly one subscription row", grants.length, 1);
  eq("granted tier", grants[0]?.tier, "fast");
  eq("granted period", grants[0]?.billing_period, "monthly");
  const order = store.db.orders.find((r) => r.order_id === "ord_fixture_guest_001");
  eq("guest order backfilled to buyer", order?.buyer_sub, USER_B);
  const other = store.db.orders.find((r) => r.order_id === "ord_fixture_other_002");
  check("other buyer's order untouched", other?.buyer_sub === "sub_someone-else");
  check("purchase_restored event recorded", store.db.events.some((e) => e.name === "purchase_restored"));
}

// 3c. Device C: the same Google account, a brand-new session token (another
//     browser, another device) — the entitlement lives in the subscription
//     table keyed by the account subject, so tierFor returns the paid tier.
const TOKEN_C = "tok-fixture-device-c";
await addSession(TOKEN_C, USER_B, BUYER_EMAIL);
{
  const tier = await util.tierFor(env, USER_B);
  eq("device C tierFor(USER_B)", tier, "fast");
  const res = await pay.handlePayRestore(restoreRequest({ cookie: TOKEN_C }), env);
  eq("device C restore idempotent -> 200", res.status, 200);
  const body = await res.json();
  eq("restored true again", body.restored, true);
  eq("still exactly one row", store.db.subscriptions.filter((r) => r.user_sub === USER_B).length, 1);
  const otherTier = await util.tierFor(env, "sub_someone-else");
  eq("other buyer keeps their own tier", otherTier, "studio");
}

// 3d. A verified session with no purchase under it answers restored:false —
//     nothing is inferred from the orders table at large.
{
  const TOKEN_D = "tok-fixture-device-d";
  await addSession(TOKEN_D, "sub_no-purchase", "empty.hands@example.com");
  const res = await pay.handlePayRestore(restoreRequest({ cookie: TOKEN_D }), env);
  eq("no purchase -> 200", res.status, 200);
  const body = await res.json();
  eq("restored false", body.restored, false);
  eq("tier free", body.tier, "free");
  check("restore_none event recorded", store.db.events.some((e) => e.name === "restore_none"));
}

// ---------------------------------------------------------------------------
// 4. No network happened. The recorder captured every attempt; a rejection-
//    only fixture must have made zero outbound calls, and any that were
//    attempted must have failed (the recorder throws).
// ---------------------------------------------------------------------------
globalThis.fetch = realFetch;
check("zero outbound requests captured", captured.length === 0, JSON.stringify(captured));
check("rejection-only mode honored", rejectionOnly === true);

console.log(`\noffline-checkout: ${passed} checks passed, ${failures.length} failed (mode: ${rejectionOnly ? "rejection-only" : "plans-provided"})`);
if (failures.length) {
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log("offline-checkout: hosted/sandbox checkout NOT exercised (offline fixture) — sandbox bindings reported separately.");
