// The site's /api router. worker.mjs hands every /api/* request here before
// it reaches the static assets. API paths are never given the trailing-slash
// redirect; every answer still carries the security headers (worker.mjs adds
// them on the way out).

import { json } from "./util.mjs";
import { ensureSchema } from "./schema.mjs";
import { handleContact, handleEvents } from "./site.mjs";
import { handleAuthMe, handleAuthConfig, handleAuthStart, handleAuthCallback, handleLogout } from "./auth.mjs";
import { handlePayPlan, handlePayStatus, handlePayCheckout, handlePayCheckoutLink, handlePayWebhook, handlePayPortal, handlePayRestore } from "./pay.mjs";
import { handleCloudStatus, handleSplitCreate, handleSplitGet, handleSplitFile } from "./splitCloud.mjs";

export async function handleApi(request, env, ctx) {
  // A handler that throws used to escape as a 500 handler_error with no body
  // (QA read that as the route hanging). Every refusal now answers JSON: the
  // handlers' own 400/422 validations below, and this net for anything else —
  // including ensureSchema: a D1 hiccup while creating the tables must
  // answer storage JSON too, never a raw throw.
  try {
    await ensureSchema(env);
    return await routeApi(request, env, ctx);
  } catch (error) {
    console.warn(`api-handler-error:${new URL(request.url).pathname}: ${error?.message ?? error}`);
    return json({ error: "internal_error", detail: "The API hit an unexpected error; the request was not completed." }, 500);
  }
}

async function routeApi(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  if (path === "/api/_site/contact" && method === "POST") return handleContact(request, env);
  if (path === "/api/_site/events" && method === "POST") return handleEvents(request, env, ctx);

  if (path === "/api/auth/me") return handleAuthMe(request, env);
  if (path === "/api/auth/config") return handleAuthConfig(request, env);
  if (path === "/api/auth/google/start") return handleAuthStart(request, env);
  if (path === "/api/auth/google/callback") return handleAuthCallback(request, env);
  if (path === "/api/auth/logout" || path === "/api/logout") return handleLogout(request, env);

  if (path === "/api/pay/plan") return handlePayPlan(request, env);
  if (path === "/api/pay/status") return handlePayStatus(request, env);
  if (path === "/api/pay/checkout" && method === "GET") return handlePayCheckoutLink(request, env);
  if (path === "/api/pay/checkout" && method === "POST") return handlePayCheckout(request, env);
  if (path === "/api/pay/webhook" && method === "POST") return handlePayWebhook(request, env);
  if (path === "/api/pay/portal" && (method === "GET" || method === "POST")) return handlePayPortal(request, env);
  if (path === "/api/pay/restore" && (method === "GET" || method === "POST")) return handlePayRestore(request, env);

  if (path === "/api/split/cloud/status" && method === "GET") return handleCloudStatus(request, env);
  if (path === "/api/split/cloud" && method === "POST") return handleSplitCreate(request, env, ctx);
  let match = path.match(/^\/api\/split\/cloud\/([^/]+)$/);
  if (match && method === "GET") return handleSplitGet(request, env, ctx, match[1]);
  match = path.match(/^\/api\/split\/cloud\/([^/]+)\/input$/);
  if (match && method === "GET") return handleSplitFile(request, env, match[1], "input", url);
  match = path.match(/^\/api\/split\/cloud\/([^/]+)\/stem\/(.+)$/);
  if (match && method === "GET") return handleSplitFile(request, env, match[1], decodeURIComponent(match[2]), url);

  return json({ error: "not_found", detail: "No such API route." }, 404);
}
