#!/usr/bin/env node
// One-time Waffo setup for this site's selling floor, run against the owner's
// TEST keys (live products are made the same way when live keys exist).
// Creates: the store, one subscription product per buyable tier of the
// pricing contract (Fast monthly/yearly, Studio monthly/yearly, USD, saas,
// tagged shipsite_project_id + shipsite_tier_id so tools can find them), and
// the Fast first-month intro coupon (50% off, once, restricted to the Fast
// monthly product — the Worker only passes it to first-time buyers). Prints
// the WAFFO_* ids to put in wrangler.toml's [env.preview.vars].

import { WaffoPancake } from "@waffo/pancake-ts";

const merchantId = process.env.SHIPSITE_SECRET_PAYMENT_TEST_MERCHANT_ID;
const privateKey = process.env.SHIPSITE_SECRET_PAYMENT_TEST_PRIVATE_KEY;
const projectId = process.env.SHIPSITE_PROJECT_ID ?? "instrumental-maker";
const storeIdEnv = process.env.WAFFO_STORE_ID ?? "";

if (!merchantId || !privateKey) {
  console.error("Missing Waffo test keys (SHIPSITE_SECRET_PAYMENT_TEST_MERCHANT_ID / _PRIVATE_KEY).");
  process.exit(1);
}

const client = new WaffoPancake({ merchantId, privateKey, environment: "test" });

async function ensureStore() {
  if (storeIdEnv) return storeIdEnv;
  try {
    const listed = await client.stores.list();
    const stores = listed?.stores ?? (Array.isArray(listed) ? listed : []);
    const found = stores.find((s) => s?.name === "Instrumental Maker");
    if (found?.id) return found.id;
  } catch (error) {
    console.warn("stores.list unavailable; creating the store:", error?.message ?? error);
  }
  const created = await client.stores.create({ name: "Instrumental Maker" });
  return created?.store?.id ?? created?.id ?? null;
}

const TIERS = [
  { tier: "fast", name: "Instrumental Maker Fast (monthly)", period: "monthly", amount: "9.00" },
  { tier: "fast-annual", name: "Instrumental Maker Fast (yearly)", period: "yearly", amount: "90.00" },
  { tier: "studio", name: "Instrumental Maker Studio (monthly)", period: "monthly", amount: "19.00" },
  { tier: "studio-annual", name: "Instrumental Maker Studio (yearly)", period: "yearly", amount: "180.00" },
];

async function ensureProducts(storeId) {
  let existing = [];
  try {
    const listed = await client.subscriptionProducts.list({ storeId });
    existing = listed?.products ?? listed?.items ?? (Array.isArray(listed) ? listed : []);
  } catch (error) {
    console.warn("subscriptionProducts.list unavailable; creating products directly:", error?.message ?? error);
  }
  const ids = {};
  for (const want of TIERS) {
    const match = existing.find(
      (p) =>
        p?.metadata?.shipsite_tier_id === want.tier &&
        (p?.billingPeriod === want.period || p?.billing_period === want.period),
    );
    if (match?.id) {
      ids[want.tier] = match.id;
      console.log(`= ${want.tier}: reusing product ${match.id}`);
      continue;
    }
    const { product } = await client.subscriptionProducts.create({
      storeId,
      name: want.name,
      billingPeriod: want.period,
      prices: { USD: { amount: want.amount, taxCategory: "saas" } },
      metadata: {
        shipsite_project_id: projectId,
        shipsite_tier_id: want.tier,
        shipsite_billing_period: want.period,
      },
    });
    ids[want.tier] = product?.id ?? product?.productId ?? null;
    console.log(`+ ${want.tier}: created product ${ids[want.tier]}`);
  }
  return ids;
}

async function ensureIntroCoupon(storeId, fastProductId) {
  try {
    const listed = await client.coupons.list({ storeId });
    const coupons = listed?.coupons ?? (Array.isArray(listed) ? listed : []);
    const found = coupons.find((c) => c?.name === "Fast first-month intro" && c?.status !== "inactive");
    if (found?.id) return found.id;
  } catch (error) {
    console.warn("coupons.list unavailable; creating the coupon:", error?.message ?? error);
  }
  const { coupon } = await client.coupons.create({
    storeId,
    name: "Fast first-month intro",
    code: "FAST-FIRST-MONTH",
    discount: { type: "percentage", percentOff: 50 },
    duration: "once",
    productIds: fastProductId ? [fastProductId] : undefined,
  });
  return coupon?.id ?? null;
}

const storeId = await ensureStore();
if (!storeId) {
  console.error("Could not establish a Waffo store.");
  process.exit(1);
}
console.log("WAFFO_STORE_ID =", storeId);
const productIds = await ensureProducts(storeId);
const couponId = await ensureIntroCoupon(storeId, productIds.fast ?? null);
console.log("\n# wrangler.toml [env.preview.vars]");
console.log(`WAFFO_STORE_ID = "${storeId}"`);
for (const [tier, id] of Object.entries(productIds)) {
  console.log(`WAFFO_PRODUCT_${tier.replace(/-/g, "_").toUpperCase()} = "${id}"`);
}
console.log(`WAFFO_COUPON_FAST_INTRO = "${couponId ?? ""}"`);
if (!productIds.fast || !productIds["fast-annual"] || !productIds.studio || !productIds["studio-annual"] || !couponId) {
  console.error("\nSetup incomplete: a product or the coupon is missing.");
  process.exit(1);
}
