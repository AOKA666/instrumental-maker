// The site's /api router. worker.mjs hands every /api/* request here before
// it reaches the static assets. API paths are never given the trailing-slash
// redirect; every answer still carries the security headers (worker.mjs adds
// them on the way out).

import { json } from "./util.mjs";
import { handleContact, handleEvents } from "./site.mjs";
import { handleAuthMe, handleAuthStart, handleAuthCallback, handleLogout } from "./auth.mjs";
import { handlePayPlan, handlePayCheckout, handlePayWebhook, handlePayPortal } from "./pay.mjs";
import { handleSplitCreate, handleSplitGet, handleSplitFile } from "./splitCloud.mjs";

export async function handleApi(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  if (path === "/api/_site/contact" && method === "POST") return handleContact(request, env);
  if (path === "/api/_site/events" && method === "POST") return handleEvents(request, env, ctx);

  if (path === "/api/auth/me") return handleAuthMe(request, env);
  if (path === "/api/auth/google/start") return handleAuthStart(request, env);
  if (path === "/api/auth/google/callback") return handleAuthCallback(request, env);
  if (path === "/api/auth/logout" || path === "/api/logout") return handleLogout(request, env);

  if (path === "/api/pay/plan") return handlePayPlan(request, env);
  if (path === "/api/pay/checkout" && method === "POST") return handlePayCheckout(request, env);
  if (path === "/api/pay/webhook" && method === "POST") return handlePayWebhook(request, env);
  if (path === "/api/pay/portal" && method === "POST") return handlePayPortal(request, env);

  if (path === "/api/split/cloud" && method === "POST") return handleSplitCreate(request, env, ctx);
  let match = path.match(/^\/api\/split\/cloud\/([^/]+)$/);
  if (match && method === "GET") return handleSplitGet(request, env, ctx, match[1]);
  match = path.match(/^\/api\/split\/cloud\/([^/]+)\/input$/);
  if (match && method === "GET") return handleSplitFile(request, env, match[1], "input", url);
  match = path.match(/^\/api\/split\/cloud\/([^/]+)\/stem\/(.+)$/);
  if (match && method === "GET") return handleSplitFile(request, env, match[1], decodeURIComponent(match[2]), url);

  return json({ error: "not_found", detail: "No such API route." }, 404);
}
