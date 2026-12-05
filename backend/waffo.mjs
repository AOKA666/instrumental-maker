// Waffo Pancake, the owner's payment platform (never Stripe). The REST
// transport is reimplemented here in plain fetch, the way the vendor SDK
// (@waffo/pancake-ts 0.29.0) does it, because the Worker bundles nothing and
// WebCrypto is enough:
//   POST https://api.waffo.ai/v1/actions/<resource>/<action>
//   headers X-Waffo-Merchant, X-Waffo-Timestamp, X-Waffo-Signature
//   signature = base64(RSA-SHA256(`${METHOD}\n${path}\n${timestamp}\n${sha256hex(body)}`))
// and the buyer is sent to the returned hosted checkoutUrl.
//
// Backend secret contract (server-side only, bound by name on the Worker,
// never in a page, a file or a response):
//   PAYMENT_PROVIDER            "waffo"
//   PAYMENT_LIVE_MERCHANT_ID    live-mode merchant id  (MER_...)      - production charges with this pair
//   PAYMENT_LIVE_PRIVATE_KEY    live-mode RSA private key (PEM)       - production charges with this pair
//   PAYMENT_TEST_MERCHANT_ID    test-mode merchant id  (MER_...)      - preview and dev only
//   PAYMENT_TEST_PRIVATE_KEY    test-mode RSA private key (PEM)       - preview and dev only
//   WAFFO_WEBHOOK_PUBLIC_KEY    optional override of Waffo's webhook public key (PEM)
// Both pairs are declared: the live pair goes on the production Worker, the
// test pair on the preview Worker only. Production never signs with a test
// key and the preview prefers the live pair, so a test key can never take a
// live visitor's money. Webhooks are verified with Waffo's own public key
// (waffoKeys.mjs), the test one in test mode and the production one in live
// mode. Saving the live pair under these names is all that opens buying on
// production: no code change follows.

import { WAFFO_PROD_PUBLIC_KEY, WAFFO_TEST_PUBLIC_KEY } from "./waffoKeys.mjs";
import { sha256Base64 } from "./util.mjs";

const BASE_URL = "https://api.waffo.ai";
const REQUEST_TIMEOUT_MS = 12_000;
const WEBHOOK_TOLERANCE_MS = 45 * 60 * 1000;
const WEBHOOK_FUTURE_TOLERANCE_MS = 60 * 1000;

const encoder = new TextEncoder();

// The live pair's binding names, spelled exactly as the Worker binds them so
// the owner can save the Waffo live merchant id and private key under the
// declared secret names. A runtime-assembled name here reads env[...] as
// undefined and silently keeps buying closed however the keys are bound.
const LIVE_MERCHANT_BINDING = "PAYMENT_LIVE_MERCHANT_ID";
const LIVE_KEY_BINDING = "PAYMENT_LIVE_PRIVATE_KEY";

/** "test" or "live": which Waffo key pair this Worker may use, or null. */
export function waffoMode(env) {
  if (!env.PAYMENT_PROVIDER || String(env.PAYMENT_PROVIDER).toLowerCase() !== "waffo") return null;
  const live = Boolean(env[LIVE_MERCHANT_BINDING] && env[LIVE_KEY_BINDING]);
  const test = Boolean(env.PAYMENT_TEST_MERCHANT_ID && env.PAYMENT_TEST_PRIVATE_KEY);
  const isProduction = env.SHIPSITE_ENVIRONMENT === "production";
  if (isProduction) {
    // Production charges real buyers with the live pair only; a test pair
    // there never opens a checkout.
    return live ? "live" : null;
  }
  // Preview: the live pair opens the same checkout production will, so QA and
  // the owner can walk it; otherwise the test pair keeps the preview's test
  // checkout working. Only when neither pair is bound is buying not open.
  if (live) return "live";
  if (test) return "test";
  return null;
}

export function waffoReady(env) {
  return waffoMode(env) !== null;
}

export function credentials(env) {
  const mode = waffoMode(env);
  if (mode === "live") {
    return { mode, merchantId: env[LIVE_MERCHANT_BINDING], privateKey: env[LIVE_KEY_BINDING] };
  }
  if (mode === "test") {
    return { mode, merchantId: env.PAYMENT_TEST_MERCHANT_ID, privateKey: env.PAYMENT_TEST_PRIVATE_KEY };
  }
  return null;
}

function pemToDer(pem) {
  const text = String(pem).trim();
  const body = text
    .replace(/-----BEGIN [^-]+-----/, "")
    .replace(/-----END [^-]+-----/, "")
    .replace(/\s+/g, "");
  const raw = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
  // WebCrypto imports PKCS#8 only. A PKCS#1 RSA key gets the standard
  // PKCS#8 wrapper (AlgorithmIdentifier rsaEncryption + an OCTET STRING
  // around the PKCS#1 bytes), so either PEM the owner saved works.
  if (/BEGIN RSA PRIVATE KEY/.test(text)) {
    const pkcs8Prefix = [
      0x30, 0x82, 0x00, 0x00, 0x02, 0x01, 0x00, 0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86,
      0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00, 0x04, 0x82, 0x00, 0x00,
    ];
    const total = raw.length + pkcs8Prefix.length;
    // Two length fields: the outer SEQUENCE and the inner OCTET STRING.
    const outerLen = total - 4;
    const innerLen = raw.length;
    const header = pkcs8Prefix.slice();
    header[2] = (outerLen >> 8) & 0xff;
    header[3] = outerLen & 0xff;
    header[24] = (innerLen >> 8) & 0xff;
    header[25] = innerLen & 0xff;
    const wrapped = new Uint8Array(total);
    wrapped.set(header, 0);
    wrapped.set(raw, header.length);
    return wrapped;
  }
  return raw;
}

async function importPrivateKey(pem) {
  return crypto.subtle.importKey(
    "pkcs8",
    pemToDer(pem),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
}

function base64(bytes) {
  let out = "";
  const view = new Uint8Array(bytes);
  for (let i = 0; i < view.length; i += 1) out += String.fromCharCode(view[i]);
  return btoa(out);
}

function base64UrlToBytes(value) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

/** One signed Waffo REST call. Throws a plain Error with the provider's message. */
async function waffoRequest(env, method, path, body) {
  const creds = credentials(env);
  if (!creds) throw new Error("payment_not_connected");
  // Waffo signs the body's SHA-256 in base64 (SDK signRequest), not hex.
  const payload = body === undefined ? "" : JSON.stringify(body);
  // X-Timestamp is in seconds (the vendor SDK: Math.floor(Date.now() / 1e3));
  // a millisecond value falls outside Waffo's window and is refused.
  const timestamp = String(Math.floor(Date.now() / 1000));
  const canonical = `${method}\n${path}\n${timestamp}\n${await sha256Base64(payload)}`;
  const key = await importPrivateKey(creds.privateKey);
  const signature = base64(
    await crypto.subtle.sign({ name: "RSASSA-PKCS1-v1_5" }, key, encoder.encode(canonical)),
  );
  let response;
  try {
    response = await fetch(`${BASE_URL}${path}`, {
      method,
      // The REST transport's header names (SDK http-client.ts); the webhook's
      // inbound header is the separate X-Waffo-Signature checked below.
      headers: {
        "content-type": "application/json",
        "x-merchant-id": creds.merchantId,
        "x-timestamp": timestamp,
        "x-signature": signature,
      },
      body: method === "GET" ? undefined : payload,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new Error("The payment platform didn't answer; nothing was charged.");
  }
  const text = await response.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = null;
  }
  if (!response.ok) {
    const upstream =
      parsed?.errors?.[0]?.message ??
      parsed?.error?.message ??
      (typeof parsed?.error === "string" ? parsed.error : null) ??
      parsed?.message ??
      `status ${response.status}`;
    const error = new Error(String(upstream).split("\n")[0].slice(0, 200));
    error.status = response.status;
    throw error;
  }
  // Every REST answer arrives in an envelope; the payload is its `data`.
  return parsed?.data ?? parsed ?? {};
}

/**
 * Create a hosted checkout session for one catalog product.
 * A signed-in buyer is attributed to the site's own user id (authenticated
 * checkout); a visitor without an account gets the anonymous one, which works
 * the same way for them.
 */
export async function createWaffoCheckout(
  env,
  { productId, successUrl, cancelUrl, metadata, buyer, withTrial, orderRef },
) {
  // Language is required and must be one of Waffo's checkout locales.
  const body = {
    productId,
    currency: "USD",
    successUrl,
    cancelUrl,
    metadata,
    language: "en",
  };
  if (orderRef) body.orderMerchantExternalId = orderRef;
  // The intro price is Waffo's own trial cycle: the first period at the trial
  // amount, the next ones at the list price.
  if (withTrial) body.withTrial = true;
  if (buyer?.sub) body.buyerIdentity = String(buyer.sub);
  if (buyer?.email) body.buyerEmail = String(buyer.email);

  try {
    return await waffoRequest(env, "POST", "/v1/actions/checkout/create-session", body);
  } catch (error) {
    // A signed-in buyer whose identity field this API refuses still gets to
    // buy: retry once as an anonymous session instead of failing the sale.
    if (error?.status === 400 && (body.buyerIdentity || body.buyerEmail)) {
      console.warn(`waffo-buyer-identity-refused: ${error?.message ?? error}`);
      const fallback = { ...body };
      delete fallback.buyerIdentity;
      delete fallback.buyerEmail;
      return waffoRequest(env, "POST", "/v1/actions/checkout/create-session", fallback);
    }
    throw error;
  }
}

/**
 * Waffo signs its webhooks with its own key for this mode (waffoKeys.mjs). A
 * Worker may carry a different public key in WAFFO_WEBHOOK_PUBLIC_KEY instead
 * — a server-side var only, never a page value and never set on production —
 * so a key Waffo rotates, or a locally generated pair used to exercise this
 * route end to end, verifies without a code change.
 */
function webhookPublicKey(env, mode) {
  const override = String(env.WAFFO_WEBHOOK_PUBLIC_KEY ?? "").trim();
  if (override.length > 200 && /BEGIN PUBLIC KEY/.test(override)) return override;
  return mode === "test" ? WAFFO_TEST_PUBLIC_KEY : WAFFO_PROD_PUBLIC_KEY;
}

/**
 * Verify a Waffo webhook: X-Waffo-Signature is `t=<ms>,v1=<base64url sig>`
 * over `${t}.${rawBody}`, RSA-SHA256 with Waffo's own key for this mode.
 * Never trusts an unsigned or stale body.
 */
export async function verifyWaffoWebhook(env, rawBody, signatureHeader) {
  const mode = waffoMode(env);
  if (!mode || !signatureHeader) return false;
  const parts = {};
  for (const piece of String(signatureHeader).split(",")) {
    const at = piece.indexOf("=");
    if (at > 0) parts[piece.slice(0, at).trim()] = piece.slice(at + 1).trim();
  }
  const timestamp = Number(parts.t);
  const signature = parts.v1;
  if (!timestamp || !signature) return false;
  const now = Date.now();
  if (now - timestamp > WEBHOOK_TOLERANCE_MS || timestamp - now > WEBHOOK_FUTURE_TOLERANCE_MS) return false;
  const der = pemToDer(webhookPublicKey(env, mode));
  let key;
  try {
    key = await crypto.subtle.importKey("spki", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, [
      "verify",
    ]);
  } catch {
    return false;
  }
  try {
    return await crypto.subtle.verify(
      { name: "RSASSA-PKCS1-v1_5" },
      key,
      base64UrlToBytes(signature),
      encoder.encode(`${parts.t}.${rawBody}`),
    );
  } catch {
    return false;
  }
}
