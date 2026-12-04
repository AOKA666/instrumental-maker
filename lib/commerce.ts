// The pricing contract's selling numbers, in one module (read_plan
// ("pricing.md")). Every paywall moment's card reads its entry offer from
// here, so the tool's cards, the pricing page and /api/pay/plan can never
// drift apart. QA compares these values with the pricing contract and the
// plan endpoint — change a number in the contract first, then here.

export const ENTRY_OFFER = {
  offerId: "fast-intro",
  planId: "fast",
  tier: "fast",
  ctaLabel: "Get Fast — $4.50 first month",
  terms: "then $9/month",
  // One small secondary comparison line, never a second button.
  compareLine: "Studio $19/mo · save $48/yr",
  checkoutPath: "/api/pay/checkout",
} as const;

// The free limit the tool's own device lane enforces (pricing contract:
// free takes files up to 10 minutes, Fast up to 20).
export const FREE_LIMIT = { free: 10, paid: 20, unit: "minutes" } as const;

// Measured paid-lane wait, in seconds, from real paid runs on this site.
// Payments are still in test mode, so no paid run has been measured yet:
// while this is null the wait moment renders no card at all — the wait
// comparison never shows an invented number.
export const MEASURED_PAID_WAIT_SECONDS: number | null = null;
