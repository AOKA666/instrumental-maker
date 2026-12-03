// Google sign-in (the platform-fixed auth routes): /api/auth/config answers
// the one readiness flag the pages render sign-in from, /api/auth/me answers
// the signed-in visitor from the shipsite_session cookie, /api/auth/google/
// start and /callback run the OAuth code flow, /api/auth/logout ends the
// session. Sessions are rows in the site's D1 (shipsite_sessions: id,
// token_hash, user_sub, user_email, user_name, expires_at); the cookie
// carries the raw token and the row its SHA-256.
// Until GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET are set on the Worker, the
// contract's not-connected answers hold: /api/auth/config says
// {"sign_in_ready": false}, the start route answers a visitor's browser with
// a 302 to a page of the site (never an error page) and a script with
// 409 {"error": "google_auth_not_configured"}.

import { json, sha256Hex, randomHex, sessionId, sessionFor, sessionToken, SESSION_COOKIE, tierFor, withTimeout, wantsHtml } from "./util.mjs";

const SESSION_DAYS = 30;

function googleConfigured(env) {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

/** A `return` target is honoured only as a same-origin absolute path. */
function safeReturn(value) {
  if (typeof value !== "string") return null;
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return null;
  if (/[\r\n]/.test(value)) return null;
  return value;
}

export async function handleAuthConfig(_request, env) {
  // Exactly this one field: QA reads the flag and nothing else, and no
  // secret value may ever appear here.
  return json({ sign_in_ready: googleConfigured(env) });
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
  if (!session) return json({ authenticated: false });
  let tier = "free";
  try {
    tier = await withTimeout(tierFor(env, session.user_sub), 5000, "tier_lookup");
  } catch {
    // display-only value: the signed-in answer stands with the free tier
  }
  return json({ authenticated: true, user: { sub: session.user_sub, email: session.user_email, name: session.user_name ?? null }, tier });
}

export async function handleAuthStart(request, env) {
  if (!googleConfigured(env)) {
    // The contract's not-set-up answers: a browser navigation is sent to a
    // page of the site that says sign-in isn't set up yet (/?sign_in=...,
    // which the header renders as a notice), a script gets 409. Never a 4xx
    // or 5xx page: QA opens every link a visitor can click.
    if (wantsHtml(request)) {
      const origin = new URL(request.url).origin;
      return new Response(null, { status: 302, headers: { location: `${origin}/?sign_in=google_auth_not_configured`, "cache-control": "no-store" } });
    }
    return json({ error: "google_auth_not_configured" }, 409);
  }
  const url = new URL(request.url);
  // The page the visitor came from (header control, the account page, the
  // buy flow's return into checkout) rides inside the signed state and is
  // validated as a same-origin absolute path on the way back.
  const ret = safeReturn(url.searchParams.get("return"));
  const payload = [String(Date.now() + 600_000), randomHex(8), ...(ret ? [encodeURIComponent(ret)] : [])].join(".");
  const state = `${payload}.${await hmacHex(env.GOOGLE_CLIENT_SECRET, payload)}`;
  const authorize = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authorize.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
  authorize.searchParams.set("redirect_uri", `${url.origin}/api/auth/google/callback`);
  authorize.searchParams.set("response_type", "code");
  authorize.searchParams.set("scope", "openid email profile");
  authorize.searchParams.set("state", state);
  return new Response(null, { status: 302, headers: { location: authorize.toString(), "cache-control": "no-store" } });
}

export async function handleAuthCallback(request, env) {
  if (!googleConfigured(env)) {
    return json({ error: "auth_not_connected", detail: "Google sign-in isn't connected on this copy yet." }, 503);
  }
  const url = new URL(request.url);
  if (url.searchParams.get("error")) {
    return Response.redirect(`${url.origin}/account/?error=sign_in_failed`, 302);
  }
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state") ?? "";
  if (!code || !state) return json({ error: "invalid_callback" }, 400);
  const dot = state.lastIndexOf(".");
  const payload = dot > 0 ? state.slice(0, dot) : "";
  const signature = dot > 0 ? state.slice(dot + 1) : "";
  const parts = payload.split(".");
  const expRaw = parts[0] ?? "";
  const nonce = parts[1] ?? "";
  const ret = parts.length > 2 ? safeReturn(decodeURIComponent(parts.slice(2).join("."))) : null;
  const exp = Number(expRaw);
  const expected = await hmacHex(env.GOOGLE_CLIENT_SECRET, payload);
  if (!exp || exp < Date.now() || !nonce || signature !== expected) {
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
        redirect_uri: `${url.origin}/api/auth/google/callback`,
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
  if (!idToken) return Response.redirect(`${url.origin}/account/?error=sign_in_failed`, 302);
  let claims;
  try {
    const claimJson = atob(idToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"));
    claims = JSON.parse(claimJson);
  } catch {
    return json({ error: "auth_upstream_invalid", detail: "The identity token could not be read; sign-in did not complete." }, 502);
  }
  const userSub = String(claims.sub ?? "");
  const userEmail = String(claims.email ?? "");
  const userName = typeof claims.name === "string" && claims.name.trim() ? claims.name.trim().slice(0, 200) : null;
  if (!userSub || !userEmail) return Response.redirect(`${url.origin}/account/?error=sign_in_failed`, 302);
  const token = randomHex(32);
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 3_600_000).toISOString();
  try {
    await withTimeout(
      env.DB
        .prepare("INSERT INTO shipsite_sessions (id, token_hash, user_sub, user_email, user_name, expires_at) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(sessionId(), await sha256Hex(token), userSub, userEmail, userName, expiresAt)
        .run(),
      5000,
      "session_insert",
    );
  } catch {
    // An unmigrated database without the user_name column still signs the
    // visitor in — the name is display-only, the session is not.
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
  }
  // Back to where the visitor came from: the account page after a plain
  // sign-in, the checkout route when the buy flow sent them here first.
  const dest = ret ?? "/account/";
  const headers = new Headers({ location: `${url.origin}${dest}`, "cache-control": "no-store" });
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
