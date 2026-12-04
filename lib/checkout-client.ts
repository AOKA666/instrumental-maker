/**
 * Starts a paid plan's checkout from the browser.
 *
 * The site's own Worker answers POST /api/pay/checkout with the Waffo hosted
 * checkout URL for a plan id (fast_monthly, fast_annual, studio_monthly,
 * studio_annual); the caller then sends the browser there. No price is ever
 * written on the client: the Worker prices the plan from lib/contract and the
 * buyer pays what the pricing page shows.
 */

export type PlanId = "fast_monthly" | "fast_annual" | "studio_monthly" | "studio_annual";
export type TierId = "fast" | "studio";
export type Tier = TierId;
export type BillingPeriod = "monthly" | "annual";

export function planIdFor(tier: TierId, period: BillingPeriod): PlanId {
  return `${tier}_${period}` as PlanId;
}

export type CheckoutResult =
  | { ok: true; url: string }
  | { ok: false; message: string };

const DEFAULT_ERROR = "We couldn't open the checkout just now — please try again in a moment.";

export async function startCheckout(plan: PlanId): Promise<CheckoutResult> {
  try {
    const res = await fetch("/api/pay/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ plan }),
    });
    const body = (await res.json().catch(() => null)) as
      | { ok?: boolean; checkout_url?: string; error?: string; message?: string }
      | null;
    const url = body?.checkout_url;
    if (res.ok && body?.ok && typeof url === "string" && /^https:\/\//i.test(url)) {
      return { ok: true, url };
    }
    if (res.status === 503) {
      return { ok: false, message: "Paid plans aren't open yet — the free tool on this site still works." };
    }
    return { ok: false, message: DEFAULT_ERROR };
  } catch {
    return { ok: false, message: DEFAULT_ERROR };
  }
}

/** Sends the browser to the Waffo checkout page; resolves false when it could not. */
export async function goToCheckout(plan: PlanId): Promise<boolean> {
  const result = await startCheckout(plan);
  if (!result.ok) return false;
  window.location.assign(result.url);
  return true;
}
