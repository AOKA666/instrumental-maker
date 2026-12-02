// The /api/pay/* family. Until the owner's payment platform keys exist
// (PAYMENT_PROVIDER + PAYMENT_SECRET_KEY), checkout, the webhook and the
// billing portal answer 503 payment_not_connected — nothing is for sale on a
// free-first launch. GET /api/pay/plan always answers: the visitor's limits,
// and every plan's limits under "plans" (never null).

import { json, TIERS, tierFor, sessionFor, monthPeriod, nextPeriodStartIso, withTimeout } from "./util.mjs";

function payConfigured(env) {
  return Boolean(env.PAYMENT_PROVIDER && env.PAYMENT_SECRET_KEY);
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
  if (!payConfigured(env)) {
    return json({ error: "payment_not_connected", detail: "Paid plans aren't open yet — the free tool needs no account." }, 503);
  }
  const session = await sessionFor(request, env);
  if (!session) return json({ error: "not_signed_in" }, 401);
  // Reached only once the owner's payment platform is connected; the provider
  // call is wired in the run that turns payments on (the contract's
  // payments section), never before the keys exist.
  return json({ error: "payment_not_connected", detail: "Checkout isn't wired for this payment provider yet." }, 503);
}

export async function handlePayWebhook(request, env) {
  if (!payConfigured(env)) {
    return json({ error: "payment_not_connected", detail: "No payment platform is connected to this site yet." }, 503);
  }
  return json({ error: "webhook_not_configured", detail: "The webhook isn't registered for this provider yet." }, 503);
}

export async function handlePayPortal(request, env) {
  if (!payConfigured(env)) {
    return json({ error: "payment_not_connected", detail: "Billing isn't open yet." }, 503);
  }
  const session = await sessionFor(request, env);
  if (!session) return json({ error: "not_signed_in" }, 401);
  return json({ error: "portal_not_configured", detail: "The billing portal isn't wired for this provider yet." }, 503);
}
