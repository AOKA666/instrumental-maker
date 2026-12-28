// Google sign-in (the platform-fixed auth routes): /api/auth/me answers the
// signed-in visitor from the shipsite_session cookie, /api/auth/google/start
// and /callback run the OAuth code flow, /api/auth/logout ends the session.
// Sessions are rows in the site's D1 (shipsite_sessions: id, token_hash,
// user_sub, user_email, expires_at); the cookie carries the raw token and the
// row its SHA-256. Until GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET are set the
// flow answers 503 auth_not_connected (free-first launch: nothing on the pages
// calls it).

import { json, sha256Hex, randomHex, sessionId, sessionFor, sessionToken, SESSION_COOKIE, tierFor, withTimeout } from "./util.mjs";

const SESSION_DAYS = 30;

function googleConfigured(env) {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

// The public origin Google sees. Google compares redirect_uri byte for byte
// against the origins its OAuth client lists, and the platform's client is
// registered for each environment's own serving host: the preview's
// workers.dev host, production the owner's domain. So the preview builds the
// redirect_uri (and the post-sign-in trips) from the host the request
// actually arrived on, while production pins the site's configured public
// address so both of its hosts agree.
function publicOrigin(env, url) {
  if (env.SHIPSITE_ENVIRONMENT !== "production") return url.origin;
  const configured = String(env.NEXT_PUBLIC_SITE_URL || env.SITE_URL || "").trim().replace(/\/+$/, "");
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      // an unreadable value falls back to the request host below
    }
  }
  return url.origin;
}

async function hmacHex(secret, payload) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function handleAuthMe(request, env) {
  if (!env.DB) return json({ error: "auth_not_connected", detail: "Sign-in isn't connected on this copy yet." }, 503);
  // /account/ reads this route on every visit, so no await here may run
  // unbounded: a cold or wedged session store answers within the timeout
  // instead of holding the page past its navigation budget.
  let session;
  try {
    session = await withTimeout(sessionFor(request, env), 5000, "session_lookup");
  } catch {
    return json({ error: "auth_unavailable", detail: "The session store didn't answer in time; try again shortly." }, 503);
  }
  if (!session?.user_sub || !session.user_email) return json({ authenticated: false, error: "not_signed_in" }, 401);
  let tier = "free";
  try {
    tier = await withTimeout(tierFor(env, session.user_sub), 5000, "tier_lookup");
  } catch {
    // display-only value: the signed-in answer stands with the free tier
  }
  return json({ authenticated: true, user: { sub: session.user_sub, email: session.user_email }, tier });
}

// A script asks whether sign-in can run before it shows a control; a browser
// is sent to a page of the site that says so in plain English. Both read the
// same answer, googleConfigured(), so the two can never disagree.
export async function handleAuthConfig(_request, env) {
  return json({ sign_in_ready: googleConfigured(env) });
}

function wantsHtml(request) {
  const accept = request.headers.get("accept") || "";
  return accept.includes("text/html") && !accept.includes("application/json");
}

/** Decode the return path from a state this Worker signed at /start. */
async function readState(state, secret) {
  const dot = state.lastIndexOf(".");
  const payload = dot > 0 ? state.slice(0, dot) : "";
  const signature = dot > 0 ? state.slice(dot + 1) : "";
  const [expRaw, nonce = "", nextB64 = ""] = payload.split(".");
  let nextPath = "";
  if (nextB64) {
    try {
      const pad = nextB64.length % 4 ? "=".repeat(4 - (nextB64.length % 4)) : "";
      const decoded = atob(nextB64 + pad);
      nextPath = decoded.startsWith("/") && !decoded.startsWith("//") ? decoded : "";
    } catch {
      nextPath = "";
    }
  }
  const exp = Number(expRaw);
  const expected = await hmacHex(secret, payload);
  const valid = Boolean(exp) && exp >= Date.now() && Boolean(nonce) && signature === expected;
  return { nextPath, valid };
}

/**
 * Where a failed or abandoned sign-in sends a browser: if the sign-in was
 * started for a checkout (the state this Worker signed says so), back to the
 * plans page with the failure spelled out on the URL — the page shows it and
 * the plan's button is right there to retry, never a silent drop. Sign-ins
 * for other destinations keep the account page; scripts keep their JSON.
 */
async function failedSignInRedirect(request, url, env) {
  if (!wantsHtml(request)) return null;
  const origin = publicOrigin(env, url);
  const { nextPath, valid } = await readState(url.searchParams.get("state") ?? "", env.GOOGLE_CLIENT_SECRET);
  if (!valid || nextPath.split("?")[0] !== "/api/pay/checkout") {
    return Response.redirect(`${origin}/account/?error=sign_in_failed`, 302);
  }
  const target = new URL("/pricing/", origin);
  const resume = new URLSearchParams(nextPath.split("?")[1] ?? "");
  target.searchParams.set("checkout", "unavailable");
  target.searchParams.set("reason", "sign_in_failed");
  const plan = (resume.get("plan") ?? "").trim().slice(0, 60);
  if (plan) target.searchParams.set("plan", plan);
  const period = (resume.get("period") ?? "").trim();
  if (period) target.searchParams.set("period", period);
  return Response.redirect(target.toString(), 302);
}

export async function handleAuthStart(request, env) {
  if (!googleConfigured(env)) {
    if (!wantsHtml(request)) {
      return json({ error: "google_auth_not_configured" }, 409);
    }
    const page = new URL("/contact/", publicOrigin(env, new URL(request.url)));
    page.searchParams.set("subject", "Sign-in is not available on this copy");
    return Response.redirect(page.toString(), 302);
  }
  const url = new URL(request.url);
  // Where sign-in sends the visitor afterwards (the checkout they came from,
  // the billing portal…). Only same-site paths are honoured.
  const rawNext = url.searchParams.get("next") ?? url.searchParams.get("returnTo") ?? "";
  const safeNext = rawNext.startsWith("/") && !rawNext.startsWith("//") ? rawNext : "";
  const payload = `${Date.now() + 600_000}.${randomHex(8)}.${safeNext ? btoa(safeNext).replace(/=+$/, "") : ""}`;
  const state = `${payload}.${await hmacHex(env.GOOGLE_CLIENT_SECRET, payload)}`;
  const authorize = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authorize.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
  authorize.searchParams.set("redirect_uri", `${publicOrigin(env, url)}/api/auth/google/callback`);
  authorize.searchParams.set("response_type", "code");
  authorize.searchParams.set("scope", "openid email profile");
  // Make the billing identity explicit even with a saved Google login.
  if (safeNext.split("?")[0] === "/api/pay/checkout") {
    authorize.searchParams.set("prompt", "select_account");
  }
  authorize.searchParams.set("state", state);
  return new Response(null, { status: 302, headers: { location: authorize.toString(), "cache-control": "no-store" } });
}

export async function handleAuthCallback(request, env) {
  if (!googleConfigured(env)) {
    return json({ error: "auth_not_connected", detail: "Google sign-in isn't connected on this copy yet." }, 503);
  }
  const url = new URL(request.url);
  if (url.searchParams.get("error")) {
    // Google was refused or the visitor stopped: a checkout sign-in returns
    // to the plans page with the reason on the URL, ready to retry — never a
    // silent drop back to the pricing grid.
    return (await failedSignInRedirect(request, url, env)) ??
      Response.redirect(`${publicOrigin(env, url)}/account/?error=sign_in_failed`, 302);
  }
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state") ?? "";
  if (!code || !state) return json({ error: "invalid_callback" }, 400);
  const { nextPath, valid } = await readState(state, env.GOOGLE_CLIENT_SECRET);
  if (!valid) {
    return json({ error: "invalid_state" }, 400);
  }
  // The upstream call keeps the exact shape the owner-key API catalog gives
  // (POST form body to Google's token endpoint) and is bounded; its failure
  // answers with a stable code plus the upstream status, never a throw and
  // never a bare 502.
  let tokenResponse = null;
  try {
    tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: env.GOOGLE_CLIENT_ID,
        client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: `${publicOrigin(env, url)}/api/auth/google/callback`,
        grant_type: "authorization_code",
      }),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    tokenResponse = null;
  }
  if (!tokenResponse || !tokenResponse.ok) {
    // A browser in the middle of checking out gets a page that says why and
    // lets them retry; scripts keep the structured answer.
    const back = await failedSignInRedirect(request, url, env);
    if (back) return back;
    return json(
      {
        error: "auth_upstream_failed",
        detail: "Google's token endpoint refused or timed out; sign-in did not complete.",
        upstream_status: tokenResponse ? tokenResponse.status : null,
      },
      502,
    );
  }
  const tokens = await tokenResponse.json().catch(() => null);
  const idToken = tokens?.id_token;
  if (!idToken) {
    return (await failedSignInRedirect(request, url, env)) ??
      Response.redirect(`${publicOrigin(env, url)}/account/?error=sign_in_failed`, 302);
  }
  let claims;
  try {
    const claimJson = atob(idToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"));
    claims = JSON.parse(claimJson);
  } catch {
    const back = await failedSignInRedirect(request, url, env);
    if (back) return back;
    return json({ error: "auth_upstream_invalid", detail: "The identity token could not be read; sign-in did not complete." }, 502);
  }
  const userSub = String(claims.sub ?? "");
  const userEmail = String(claims.email ?? "");
  if (!userSub || !userEmail) {
    return (await failedSignInRedirect(request, url, env)) ??
      Response.redirect(`${publicOrigin(env, url)}/account/?error=sign_in_failed`, 302);
  }
  const token = randomHex(32);
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 3_600_000).toISOString();
  try {
    await withTimeout(
      env.DB
        .prepare("INSERT INTO shipsite_sessions (id, token_hash, user_sub, user_email, expires_at) VALUES (?, ?, ?, ?, ?)")
        .bind(sessionId(), await sha256Hex(token), userSub, userEmail, expiresAt)
        .run(),
      5000,
      "session_insert",
    );
  } catch {
    const back = await failedSignInRedirect(request, url, env);
    if (back) return back;
    return json({ error: "auth_storage_failed", detail: "The session could not be stored; sign-in did not complete." }, 503);
  }
  const headers = new Headers({
    location: `${publicOrigin(env, url)}${nextPath || "/account/"}`,
    "cache-control": "no-store",
  });
  headers.append(
    "set-cookie",
    `${SESSION_COOKIE}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86_400}`,
  );
  return new Response(null, { status: 302, headers });
}

export async function handleLogout(request, env) {
  const token = sessionToken(request);
  if (env.DB && token) {
    // Best-effort: the cookie is cleared below regardless, so a slow or
    // missing session store must not hold the redirect open.
    try {
      await withTimeout(
        env.DB.prepare("DELETE FROM shipsite_sessions WHERE token_hash = ?").bind(await sha256Hex(token)).run(),
        5000,
        "session_delete",
      );
    } catch {
      /* the cookie clearing below ends the session client-side regardless */
    }
  }
  const headers = new Headers({ location: "/", "cache-control": "no-store" });
  headers.append("set-cookie", `${SESSION_COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`);
  return new Response(null, { status: 302, headers });
}
