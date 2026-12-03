// CSP script-src (CSP_SCRIPT_SRC wrangler var):
//   unset / anything else -> no script-src of either kind (the default). The
//                            enforced header still carries base-uri,
//                            object-src, frame-src, frame-ancestors and
//                            form-action on every response.
//   "enforce"             -> script-src joins the enforced header, by an
//                            explicit per-site decision.
// The default used to be Content-Security-Policy-Report-Only with no report
// endpoint: it enforced nothing, reported nowhere, and every browser logged a
// console error about it on every page, which the QA tester reported as the
// site's defect (Mashup Creator run_0a7bd2d5-2e9-infra-qa, 2026-11-14).
// Enforcing by default is not safe yet: the sites' ad and analytics tags load
// scripts the allowlist cannot foresee, and a blocked script is a broken tool
// or lost revenue that nothing on the page reports.
// The enforce allowlist comes from dist/__shipsite/csp.json (written by the
// postbuild generate-csp-manifest.mjs): per-route sha256 hashes for inline
// scripts plus the sanctioned external script hosts, with 'wasm-unsafe-eval'
// and blob: for the in-browser tools (WebAssembly decoders, blob-URL workers
// and audio worklets). A missing manifest or an unmapped route fails open: no
// script-src is sent for that response, with a console note so the gap is
// observable.
import { handleApi } from "./backend/api.mjs";

const cspManifestCache = new WeakMap();

function loadCspManifest(env, requestUrl) {
  let cached = cspManifestCache.get(env.ASSETS);
  if (!cached) {
    cached = env.ASSETS.fetch(new URL("/__shipsite/csp.json", requestUrl))
      .then(async (response) => {
        if (!response.ok) throw new Error(`status_${response.status}`);
        const manifest = await response.json();
        if (!manifest || typeof manifest !== "object" || typeof manifest.routes !== "object" || manifest.routes === null) {
          throw new Error("malformed_manifest");
        }
        return manifest;
      })
      .catch((error) => {
        console.warn(`csp-manifest-unavailable: withholding script-src (fail-open): ${error?.message ?? error}`);
        return null;
      });
    cspManifestCache.set(env.ASSETS, cached);
  }
  return cached;
}

// Request pathname -> manifest route key. Must stay behavior-identical to
// routeKeyForDistPath in scripts/generate-csp-manifest.mjs.
export function cspRouteKey(pathname) {
  let path = pathname;
  if (path.endsWith("/index.html")) path = path.slice(0, -"/index.html".length);
  else if (path.endsWith(".html")) path = path.slice(0, -".html".length);
  while (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  return path === "" ? "/" : path;
}

// huggingface.co answers a model download whose Referer is a *.workers.dev
// page with a 404 and no CORS header, while the same request with no Referer,
// or with a custom-domain or pages.dev Referer, gets its CDN redirect and
// Access-Control-Allow-Origin (measured 2026-11-17). Under
// strict-origin-when-cross-origin every preview's on-device model failed to
// load and the tool fell back silently (Mashup Creator HTDemucs). A page on
// workers.dev (previews, dev Workers, a site with no domain yet) therefore
// sends no Referer off its own origin; a site on its own domain keeps the
// default policy, so ad networks, partners' referral reports and API keys
// restricted by referrer still see where the visitor came from. Must stay
// behavior-identical to referrerPolicyFor in worker.backend.mjs.
export function referrerPolicyFor(requestUrl) {
  let host = "";
  try { host = new URL(requestUrl).hostname.toLowerCase(); } catch { /* unparsable: strictest */ return "same-origin"; }
  return host === "workers.dev" || host.endsWith(".workers.dev") ? "same-origin" : "strict-origin-when-cross-origin";
}

// Search hygiene the asset layer leaves out (claude-seo audit of Beat Maker,
// 2026-11-18). Must stay behavior-identical to the same functions in
// worker.backend.mjs.
// - A visitor or crawler on plain http is sent to https once, permanently.
//   HSTS only works after a first https visit, and http answered 200, so
//   every page also existed at a second, insecure URL. Local hosts
//   (wrangler dev, the local stack) keep http.
export function httpsRedirectFor(requestUrl) {
  let url;
  try { url = new URL(requestUrl); } catch { return null; }
  if (url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || /^[\d.]+$/.test(host) || host.startsWith("[")) return null;
  url.protocol = "https:";
  return url.toString();
}

// - A page or crawler request is moved with 301. Any other method (a
//   webhook or form POST sent to http) gets 308, because a 301 lets the
//   client resend it as a GET without its body.
export function httpsRedirectStatus(method) {
  return method === "GET" || method === "HEAD" ? 301 : 308;
}

// - A production Worker keeps its workers.dev address after the site's own
//   domain connects. Bookmarks and search results that still carry the
//   workers.dev URL must land on the canonical host, so in production the
//   Worker answers a request on its workers.dev host with a permanent
//   redirect to the same path and query on NEXT_PUBLIC_SITE_URL whenever
//   that is another host (the site's domain). A site with no domain yet has
//   NEXT_PUBLIC_SITE_URL set to its own workers.dev address, the hosts match
//   and nothing redirects — and a redirect only ever lands on the site's own
//   domain, never back onto a platform host (workers.dev, shipsite-preview.dev),
//   so a stale var cannot bounce production visitors to the preview. The
//   preview (SHIPSITE_ENVIRONMENT=preview) never
//   redirects — its workers.dev address is its own public address. Method
//   follows the http->https rule (301 for GET/HEAD, 308 otherwise), so a
//   webhook POST keeps its method and body. Local hosts never match the
//   workers.dev check, so wrangler dev stays direct.
export function workersDevRedirectFor(requestUrl, env) {
  if (env?.SHIPSITE_ENVIRONMENT !== "production") return null;
  const siteUrl = String(env?.NEXT_PUBLIC_SITE_URL ?? "").trim();
  if (!siteUrl) return null;
  let url, site;
  try {
    url = new URL(requestUrl);
    site = new URL(siteUrl);
  } catch { return null; }
  const host = url.hostname.toLowerCase();
  const onWorkersDev = host === "workers.dev" || host.endsWith(".workers.dev");
  const target = site.host.toLowerCase();
  const targetIsPlatformHost =
    target === "workers.dev" || target.endsWith(".workers.dev") || target.endsWith(".shipsite-preview.dev");
  if (!onWorkersDev || targetIsPlatformHost || target === url.host.toLowerCase()) return null;
  url.protocol = site.protocol;
  url.host = site.host;
  return url.toString();
}

// - The asset layer's trailing-slash redirect (/pricing -> /pricing/) is a
//   307, which says "temporary"; the slash URL is the canonical one for
//   good, so the redirect says so (308 keeps the method like 307 does).
export function permanentRedirectStatus(status) {
  return status === 307 ? 308 : status;
}

// - Next's hashed build output (/_next/static/), and the platform files
//   emit-static-assets.mjs names by their hash (/__shipsite/static/), never
//   change under their name, yet they were served max-age=0, so every page
//   view re-checked every script and stylesheet. Hashed files are cached for
//   a year, on a 304 too, since a revalidation answer replaces the cached
//   headers.
export function cacheControlFor(pathname, status) {
  // /runtime/ files are versioned by directory (ort/<version>, model/<name>),
  // so they never change under their URL and cache like hashed assets.
  const immutable =
    pathname.startsWith("/_next/static/") ||
    pathname.startsWith("/__shipsite/static/") ||
    pathname.startsWith("/runtime/");
  return (status === 200 || status === 304) && immutable ? "public, max-age=31536000, immutable" : null;
}

export default {
  async fetch(request, env, ctx) {
    const secureUrl = httpsRedirectFor(request.url);
    if (secureUrl) {
      const redirectHeaders = { Location: secureUrl, "Cache-Control": "public, max-age=3600" };
      if (env.SHIPSITE_ENVIRONMENT === "preview") redirectHeaders["X-Robots-Tag"] = "noindex, nofollow";
      return new Response(null, { status: httpsRedirectStatus(request.method), headers: redirectHeaders });
    }

    // A production request still on the workers.dev host moves to the site's
    // own domain (same path and query) before anything else answers it.
    const canonicalUrl = workersDevRedirectFor(request.url, env);
    if (canonicalUrl) {
      return new Response(null, {
        status: httpsRedirectStatus(request.method),
        headers: { Location: canonicalUrl, "Cache-Control": "public, max-age=3600" },
      });
    }

    // The site's /api routes (backend contract): contact, events, sign-in,
    // payments and the paid cloud split lane. API paths are never
    // slash-redirected and never cached; they still carry the security
    // headers and the preview noindex tag. ensureSchema runs inside
    // handleApi's try/catch (api.mjs): a D1 hiccup must answer JSON, never
    // escape as a raw 500 handler_error.
    if (new URL(request.url).pathname.startsWith("/api/")) {
      const apiResponse = await handleApi(request, env, ctx);
      const apiHeaders = new Headers(apiResponse.headers);
      apiHeaders.set("X-Content-Type-Options", "nosniff");
      apiHeaders.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload");
      if (env.SHIPSITE_ENVIRONMENT === "preview") apiHeaders.set("X-Robots-Tag", "noindex, nofollow");
      return new Response(apiResponse.body, { status: apiResponse.status, headers: apiHeaders });
    }
    const response = await env.ASSETS.fetch(request);
    const headers = new Headers(response.headers);
    const cacheControl = cacheControlFor(new URL(request.url).pathname, response.status);
    if (cacheControl) headers.set("Cache-Control", cacheControl);
    // The assets layer answers a miss (404) with no Content-Type header at
    // all. Paired with the nosniff header this worker always sets, firefox
    // reports any such script/style miss as `blocked due to MIME type ("")
    // mismatch` — which reads like a serving bug and buried a propagation
    // 404 behind a MIME mystery (run_2873ca24-9c0-infra, 2026-08-12). A body
    // without a declared type is served as plain text, so the block message
    // names an honest type and the 404 stays diagnosable as a 404. The
    // runtime files get their real types: .wasm must stream as
    // application/wasm, the models are opaque binaries.
    if (!headers.has("Content-Type")) {
      const pathname = new URL(request.url).pathname;
      if (pathname.endsWith(".wasm")) headers.set("Content-Type", "application/wasm");
      else if (pathname.endsWith(".onnx") || pathname.endsWith(".part")) headers.set("Content-Type", "application/octet-stream");
      else headers.set("Content-Type", "text/plain; charset=utf-8");
    }
    const preview = env.SHIPSITE_ENVIRONMENT === "preview";
    // A preview stays out of search: noindex on every response, redirects included.
    if (preview) headers.set("X-Robots-Tag", "noindex, nofollow");
    // The on-device splitter runs onnxruntime-web with real threads: a document
    // served with COOP same-origin + COEP credentialless is crossOriginIsolated,
    // so the threaded WASM build may spawn its SharedArrayBuffer workers.
    // credentialless (not require-corp) keeps third-party subresources such as
    // fonts loading without CORP headers.
    if ((headers.get("Content-Type") ?? "").toLowerCase().includes("text/html")) {
      headers.set("Cross-Origin-Opener-Policy", "same-origin");
      headers.set("Cross-Origin-Embedder-Policy", "credentialless");
    }
    // The page above is crossOriginIsolated (COOP/COEP credentialless), which
    // the split engine needs for SharedArrayBuffer threading. onnxruntime-web
    // starts its pthread workers by loading its own wasm glue as a module
    // worker script — `new Worker(new URL(import.meta.url), { type: "module" })`
    // inside ort-wasm-simd-threaded.jsep.mjs. A worker inherits its creator's
    // COEP, and Chromium rejects a worker-script response that does not carry
    // a compatible COEP with net::ERR_BLOCKED_BY_RESPONSE (3x in the console),
    // so the threads never start and InferenceSession.create never resolves —
    // the split sat pinned at 30/100 in the Model stage forever. Mirror the
    // document's embedder policy on everything under /runtime/ (the ort glue,
    // its .wasm and the model parts) and mark them same-origin resources.
    if (new URL(request.url).pathname.startsWith("/runtime/")) {
      headers.set("Cross-Origin-Embedder-Policy", "credentialless");
      headers.set("Cross-Origin-Resource-Policy", "same-origin");
    }
    headers.set("Content-Security-Policy", `base-uri 'self'; object-src 'none'; frame-src 'self' https://www.youtube-nocookie.com; frame-ancestors ${preview ? "https://shipsite.ai https://www.shipsite.ai" : "'none'"}; form-action 'self' https://accounts.google.com https://connect.stripe.com`);
    headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains; preload");
    headers.set("X-Content-Type-Options", "nosniff");
    if (!preview) headers.set("X-Frame-Options", "DENY");
    else headers.delete("X-Frame-Options");
    headers.set("Referrer-Policy", referrerPolicyFor(request.url));
    headers.set("Permissions-Policy", "camera=(), microphone=(self), geolocation=()");
    if (env.CF_VERSION_METADATA?.id) headers.set("X-Shipsite-Worker-Version", env.CF_VERSION_METADATA.id);
    const enforceScriptSrc = String(env.CSP_SCRIPT_SRC ?? "").toLowerCase() === "enforce";
    if (enforceScriptSrc && (headers.get("Content-Type") ?? "").toLowerCase().includes("text/html")) {
      const manifest = await loadCspManifest(env, request.url);
      // Unknown paths serve the exported 404 page, so its hashes are the
      // right ones for every 404 response regardless of the requested path.
      const routeKey = response.status === 404 ? "/404" : cspRouteKey(new URL(request.url).pathname);
      const hashes = manifest?.routes?.[routeKey];
      if (Array.isArray(hashes)) {
        const hosts = Array.isArray(manifest.hosts) ? manifest.hosts : [];
        const scriptSrc = ["script-src 'self' 'wasm-unsafe-eval' blob:", ...hosts, ...hashes.map((hash) => `'${hash}'`)].join(" ");
        headers.set("Content-Security-Policy", `${headers.get("Content-Security-Policy")}; ${scriptSrc}; worker-src 'self' blob:`);
      } else if (manifest) {
        console.warn(`csp-route-unmapped:${routeKey} — withholding script-src (fail-open)`);
      }
    }
    const status = permanentRedirectStatus(response.status);
    return new Response(response.body, { status, statusText: status === response.status ? response.statusText : "Permanent Redirect", headers });
  },
};
