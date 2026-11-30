// Google sign-in (the platform-fixed auth routes): /api/auth/me answers the
// signed-in visitor from the shipsite_session cookie, /api/auth/google/start
// and /callback run the OAuth code flow, /api/auth/logout ends the session.
// Sessions are rows in the site's D1 (shipsite_sessions: id, token_hash,
// user_sub, user_email, expires_at); the cookie carries the raw token and the
// row its SHA-256. Until GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET are set the
// flow answers 503 auth_not_connected (free-first launch: nothing on the pages
// calls it).

import { json, sha256Hex, randomHex, nowIso, sessionId, sessionFor, sessionToken, SESSION_COOKIE, tierFor } from "./util.mjs";

const SESSION_DAYS = 30;

function googleConfigured(env) {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

async function hmacHex(secret, payload) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function handleAuthMe(request, env) {
  if (!env.DB) return json({ error: "auth_not_connected", detail: "Sign-in isn't connected on this copy yet." }, 503);
  const session = await sessionFor(request, env);
  if (!session) return json({ authenticated: false, error: "not_signed_in" }, 401);
  const tier = await tierFor(env, session.user_sub);
  return json({ authenticated: true, user: { sub: session.user_sub, email: session.user_email }, tier });
}

export async function handleAuthStart(request, env) {
  if (!googleConfigured(env)) {
    return json({ error: "auth_not_connected", detail: "Google sign-in isn't connected on this copy yet." }, 503);
  }
  const url = new URL(request.url);
  const payload = `${Date.now() + 600_000}.${randomHex(8)}`;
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
  const [expRaw, nonce = ""] = payload.split(".");
  const exp = Number(expRaw);
  const expected = await hmacHex(env.GOOGLE_CLIENT_SECRET, payload);
  if (!exp || exp < Date.now() || !nonce || signature !== expected) {
    return json({ error: "invalid_state" }, 400);
  }
  const tokens = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: `${url.origin}/api/auth/google/callback`,
      grant_type: "authorization_code",
    }),
  })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
  const idToken = tokens?.id_token;
  if (!idToken) return Response.redirect(`${url.origin}/account/?error=sign_in_failed`, 302);
  const claimJson = atob(idToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"));
  const claims = JSON.parse(claimJson);
  const userSub = String(claims.sub ?? "");
  const userEmail = String(claims.email ?? "");
  if (!userSub || !userEmail) return Response.redirect(`${url.origin}/account/?error=sign_in_failed`, 302);
  const token = randomHex(32);
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 3_600_000).toISOString();
  await env.DB.prepare("INSERT INTO shipsite_sessions (id, token_hash, user_sub, user_email, expires_at) VALUES (?, ?, ?, ?, ?)")
    .bind(sessionId(), await sha256Hex(token), userSub, userEmail, expiresAt)
    .run();
  const headers = new Headers({ location: `${url.origin}/account/`, "cache-control": "no-store" });
  headers.append(
    "set-cookie",
    `${SESSION_COOKIE}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86_400}`,
  );
  return new Response(null, { status: 302, headers });
}

export async function handleLogout(request, env) {
  const token = sessionToken(request);
  if (env.DB && token) {
    await env.DB.prepare("DELETE FROM shipsite_sessions WHERE token_hash = ?")
      .bind(await sha256Hex(token))
      .run();
  }
  const headers = new Headers({ location: "/", "cache-control": "no-store" });
  headers.append("set-cookie", `${SESSION_COOKIE}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`);
  return new Response(null, { status: 302, headers });
}
