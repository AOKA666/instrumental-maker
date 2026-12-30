// Shared helpers for the site's /api routes: JSON answers, hashing, ids, the
// signed-in visitor and the tier limit tables. External hosts are limited to
// the ones the backend contract names: accounts.google.com and
// oauth2.googleapis.com (sign-in) and api.replicate.com (cloud splits).

export const SESSION_COOKIE = "shipsite_session";

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...headers,
    },
  });
}

const encoder = new TextEncoder();

export async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Base64 SHA-256 (Waffo's REST signing hashes the body this way). */
export async function sha256Base64(text) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(text));
  const view = new Uint8Array(digest);
  let binary = "";
  for (let i = 0; i < view.length; i += 1) binary += String.fromCharCode(view[i]);
  return btoa(binary);
}

export function randomHex(bytes = 8) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export function nowIso() {
  return new Date().toISOString();
}

export function monthPeriod(date = new Date()) {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function nextPeriodStartIso(date = new Date()) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)).toISOString();
}

/**
 * The rate-limit visitor key: QA's x-shipsite-qa-visit header when present,
 * otherwise a salted hash of IP + user agent (never the raw values).
 */
export async function visitorKey(request) {
  const qa = request.headers.get("x-shipsite-qa-visit");
  if (qa) return `qa:${qa.slice(0, 64)}`;
  const ip = request.headers.get("cf-connecting-ip") ?? "0.0.0.0";
  const ua = request.headers.get("user-agent") ?? "";
  return `v:${await sha256Hex(`${ip}|${ua}`)}`;
}

export function sessionToken(request) {
  const header = request.headers.get("cookie") ?? "";
  const pair = header.split(/;\s*/).find((c) => c.startsWith(`${SESSION_COOKIE}=`));
  return pair ? decodeURIComponent(pair.slice(SESSION_COOKIE.length + 1)) : null;
}

/** The shipsite_sessions row for the request's cookie, or null. */
export async function sessionFor(request, env) {
  const token = sessionToken(request);
  if (!token || !env.DB) return null;
  const hash = await sha256Hex(token);
  return (
    (await env.DB.prepare("SELECT * FROM shipsite_sessions WHERE token_hash = ? AND expires_at > ?")
      .bind(hash, nowIso())
      .first()) ?? null
  );
}

export function sessionId() {
  return `sess_${randomHex(12)}`;
}

export function eventId() {
  return `evt_${randomHex(8)}`; // evt_ + 16 lowercase hex chars
}

export function messageId() {
  // The platform's inbox row contract: "msg_" + 16 hex characters.
  return `msg_${randomHex(8)}`;
}

export function jobId() {
  return `job_${randomHex(12)}`;
}

/** What each tier is allowed (mirrors the pricing contract's entitlements). */
export const TIERS = {
  free: { cloud_runs_limit: 0, max_file_minutes: 8, stems_options: [2, 4], max_batch_files: 1 },
  fast: { cloud_runs_limit: 60, max_file_minutes: 20, stems_options: [2, 4], max_batch_files: 5 },
  studio: { cloud_runs_limit: 180, max_file_minutes: 30, stems_options: [2, 4, 6], max_batch_files: 10 },
};

export async function tierFor(env, userSub) {
  if (!env.DB || !userSub) return "free";
  const row = await env.DB.prepare(
    "SELECT tier, status, current_period_end FROM shipsite_subscriptions WHERE user_sub = ?",
  )
    .bind(userSub)
    .first();
  if (!row || !TIERS[row.tier]) return "free";
  const endMs = row.current_period_end ? Date.parse(String(row.current_period_end)) : NaN;
  const hasFutureEnd = Number.isFinite(endMs) && endMs > Date.now();
  const expired = Number.isFinite(endMs) && endMs <= Date.now();
  if (row.status === "active" || row.status === "trialing") {
    return expired ? "free" : row.tier;
  }
  // Canceled subscriptions stay active until the end of the paid period.
  if (row.status === "canceled") {
    return hasFutureEnd ? row.tier : "free";
  }
  return "free";
}

export async function readJson(request, maxBytes = 100_000) {
  let raw;
  try {
    raw = await request.text();
  } catch {
    return undefined;
  }
  if (raw.length > maxBytes) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/**
 * Bounds an await (a D1 lookup, an upstream call) so a dependency that never
 * answers cannot hold a route open past the page's navigation budget. The
 * caller catches the `timeout:<label>` rejection and answers its fallback.
 */
export async function withTimeout(promise, ms, label = "await") {
  let timer;
  try {
    return await Promise.race([
      Promise.resolve(promise),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`timeout:${label}`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
