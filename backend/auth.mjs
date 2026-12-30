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
const OAUTH_NONCE_COOKIE = "shipsite_oauth_nonce";

function b64UrlEncodeUtf8(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64UrlDecodeUtf8(input) {
  const norm = input.replace(/-/g, "+").replace(/_/g, "/");
  const pad = norm.length % 4 ? "=".repeat(4 - (norm.length % 4)) : "";
  const bin = atob(norm + pad);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function readCookie(request, name) {
  const header = request.headers.get("cookie") ?? "";
  const pair = header.split(/;\s*/).find((c) => c.startsWith(`${name}=`));
  return pair ? decodeURIComponent(pair.slice(name.length + 1)) : null;
}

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
  return json({
    authenticated: true,
    signedIn: true,
    user: { sub: session.user_sub, email: session.user_email },
    tier,
    plan: tier,
    subscription: tier !== "free",
  });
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
  const nonce = randomHex(12);
  const payload = `${Date.now() + 600_000}.${nonce}.${safeNext ? b64UrlEncodeUtf8(safeNext) : ""}`;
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
  const headers = new Headers({ location: authorize.toString(), "cache-control": "no-store" });
  const isSecure = url.protocol === "https:";
  headers.append(
    "set-cookie",
    `${OAUTH_NONCE_COOKIE}=${nonce}; HttpOnly;${isSecure ? " Secure;" : ""} SameSite=Lax; Path=/api/auth/google/callback; Max-Age=600`,
  );
  return new Response(null, { status: 302, headers });
}

export async function handleAuthCallback(request, env) {
  if (!googleConfigured(env)) {
    return json({ error: "auth_not_connected", detail: "Google sign-in isn't connected on this copy yet." }, 503);
  }
  const url = new URL(request.url);
  if (url.searchParams.get("error")) {
    return Response.redirect(`${publicOrigin(env, url)}/account/?error=sign_in_failed`, 302);
  }
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state") ?? "";
  if (!code || !state) return json({ error: "invalid_callback" }, 400);
  const dot = state.lastIndexOf(".");
  const payload = dot > 0 ? state.slice(0, dot) : "";
  const signature = dot > 0 ? state.slice(dot + 1) : "";
  const [expRaw, nonce = "", nextB64 = ""] = payload.split(".");
  let nextPath = "";
  if (nextB64) {
    try {
      const decoded = b64UrlDecodeUtf8(nextB64);
      nextPath = decoded.startsWith("/") && !decoded.startsWith("//") ? decoded : "";
    } catch {
      nextPath = "";
    }
  }
  const exp = Number(expRaw);
  const expected = await hmacHex(env.GOOGLE_CLIENT_SECRET, payload);
  const cookieNonce = readCookie(request, OAUTH_NONCE_COOKIE);
  if (!exp || exp < Date.now() || !nonce || signature !== expected || !cookieNonce || cookieNonce !== nonce) {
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
  if (!idToken) return Response.redirect(`${publicOrigin(env, url)}/account/?error=sign_in_failed`, 302);
  let claims;
  try {
    const claimJson = b64UrlDecodeUtf8(idToken.split(".")[1] ?? "");
    claims = JSON.parse(claimJson);
  } catch {
    return json({ error: "auth_upstream_invalid", detail: "The identity token could not be read; sign-in did not complete." }, 502);
  }
  const userSub = String(claims.sub ?? "");
  const userEmail = String(claims.email ?? "");
  if (!userSub || !userEmail || claims.email_verified === false) {
    return Response.redirect(`${publicOrigin(env, url)}/account/?error=sign_in_failed`, 302);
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
  headers.append(
    "set-cookie",
    `${OAUTH_NONCE_COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/api/auth/google/callback; Max-Age=0`,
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
