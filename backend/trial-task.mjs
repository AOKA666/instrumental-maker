// Server-only settlement of trial_task rows: one row per logical split job,
// written into the existing shipsite_events table by the Worker alone, at the
// moment the job reaches a final state (usable delivery, or any failure).
// Browsers can never write this name: backend/site.mjs rejects it from
// /api/_site/events, and this module is imported only by the server's split
// handlers. Row id = "evs_" + the first 16 lowercase hex characters of the
// SHA-256 of the UTF-8 JSON array ["trial_task", projectId, stableJobId],
// inserted with INSERT OR IGNORE so a replay settles the job exactly once.
import { TIERS, monthPeriod, nowIso } from "./util.mjs";

/** "evs_" + first 16 lowercase hex chars of SHA-256 over the UTF-8 JSON array. */
async function trialTaskId(projectId, stableJobId) {
  const payload = JSON.stringify(["trial_task", projectId, stableJobId]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload));
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `evs_${hex.slice(0, 16)}`;
}

/**
 * Settles one trial_task row for a finished cloud job. Best-effort: it never
 * throws into the split lane (the visitor's result never waits on analytics).
 * - access: free/paid read from the entitlement actually reserved at create
 *   time (tierFor, which pack purchases would extend; this store sells none),
 *   never inferred from the lane, page copy, price or the current plan.
 * - outcome: "ok" only for a usable delivery (stems stored and handed out),
 *   else "error" (create failure, upstream failure/cancel, storage failure).
 * - cost_micros: null — no per-run USD figure exists anywhere in this stack
 *   (the provider does not expose one per prediction), so it is never guessed.
 * - allowance: the reserved tier's cloud-run limit per 30-day period.
 * - hit: 1 once the account reaches that allowance in the period, else 0.
 * - covered_from: the earliest trial_task row (ISO) — measurement under this
 *   policy is continuous from there; before the first row exists it is that
 *   row's own occurred_at. Unknowns stay null; no row is invented when the
 *   project id or a trustworthy entitlement is missing.
 */
export async function settleTrialTask(env, { jobId: stableJobId, userSub, tier, outcome }) {
  try {
    if (!env?.DB) return;
    const projectId = env.SHIPSITE_PROJECT_ID ? String(env.SHIPSITE_PROJECT_ID) : null;
    if (!projectId || !stableJobId) return; // nothing trustworthy → no row
    let settledTier = typeof tier === "string" && TIERS[tier] ? tier : null;
    if (!settledTier && userSub) {
      const row = await env.DB
        .prepare("SELECT tier, status FROM shipsite_subscriptions WHERE user_sub = ?")
        .bind(userSub)
        .first();
      settledTier =
        row && (row.status === "active" || row.status === "trialing") && TIERS[row.tier] ? row.tier : null;
    }
    const allowance = settledTier ? TIERS[settledTier].cloud_runs_limit : null;
    let hit = null;
    if (userSub && allowance !== null) {
      const usage = await env.DB
        .prepare("SELECT cloud_runs FROM shipsite_usage WHERE subject = ? AND period = ?")
        .bind(userSub, monthPeriod())
        .first();
      hit = (usage?.cloud_runs ?? 0) >= allowance ? 1 : 0;
    }
    const occurredAt = nowIso();
    const first = await env.DB
      .prepare("SELECT MIN(occurred_at) AS m FROM shipsite_events WHERE name = 'trial_task'")
      .first();
    const coveredFrom = typeof first?.m === "string" && first.m ? first.m : occurredAt;
    const props = JSON.stringify({
      project: projectId,
      stable_job_id: stableJobId,
      access: settledTier ? (settledTier === "free" ? "free" : "paid") : null,
      tier: settledTier,
      outcome: outcome === "ok" ? "ok" : "error",
      cost_micros: null, // unknown: no real per-run USD figure exists to read
      allowance,
      hit,
      covered_from: coveredFrom,
    });
    const id = await trialTaskId(projectId, stableJobId);
    await env.DB
      .prepare(
        "INSERT OR IGNORE INTO shipsite_events (id, name, path, props, visitor, occurred_at) VALUES (?, 'trial_task', NULL, ?, NULL, ?)",
      )
      .bind(id, props, occurredAt)
      .run();
  } catch (error) {
    console.warn(`trial-task-settle-skipped: ${error?.message ?? error}`);
  }
}
